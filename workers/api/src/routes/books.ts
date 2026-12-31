import { audiobooks, BOOK_FORMATS, books, readingProgress, storageSources, users } from '@digibook/db';
import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { audit } from '../audit';
import { b64, newBookKey, openBookKey, unb64 } from '../crypto';
import { asReader, asUser, type Tx } from '../db';
import { familyOpen, needFeature } from '../features';
import { fail, type AppEnv } from '../http';
import { hostedAccess } from '../plan';
import { moveInClubs } from './clubs';
import { dropDraft, finishEdition, isAuthor, startEdition, stillUp } from './editions';
import { takePlace } from './koreader';
import { driverFor, StorageError, type Part } from '../storage';

/** Plaintext bytes per encrypted chunk; one chunk is one multipart part. Above S3's 5 MiB minimum part size. */
export const CHUNK = 8 * 1024 * 1024;
export const MAX_BOOK_BYTES = 500_000_000;
export const MAX_AUDIO_BYTES = 2_000_000_000;
const isAudio = (f: string) => f === 'm4b' || f === 'mp3';
const TAG = 16;
const MAX_OPEN_UPLOADS = 10;

type C = Context<AppEnv>;
const me = (c: C) => c.get('me')!.user;
const actor = (c: C) => ({ id: me(c).id, role: me(c).role });

export const bookRoutes = new Hono<AppEnv>();

bookRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await next();
});

async function json<T extends z.ZodType>(c: C, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) fail(400, 'invalid', 'Check the fields and try again.');
  return parsed.data;
}

function storageFailed(err: unknown): never {
  if (err instanceof StorageError) fail(503, 'storage_unavailable', err.message);
  throw err;
}

const partsFor = (size: number) => Math.ceil(size / CHUNK);
const bookId = (c: C) => z.uuid().safeParse(c.req.param('id')).data ?? fail(404, 'not_found', 'That book is not in your library.');

async function loadBook(tx: Tx, id: string) {
  const [row] = await tx
    .select({ book: books, source: storageSources })
    .from(books)
    .innerJoin(storageSources, eq(storageSources.id, books.sourceId))
    .where(eq(books.id, id))
    .limit(1);
  if (!row) fail(404, 'not_found', 'That book is not in your library.');
  return row;
}

/**
 * A book to read: the reader's own, or one shared in the family while the family is open. The file and its key are the
 * owner's, so they are looked up as the owner, after the check.
 */
async function readable(c: C, id: string) {
  const user = me(c);
  const db = c.get('db');
  const [book] = await asReader(db, user.id, (tx) => tx.select({ ownerId: books.ownerId }).from(books).where(eq(books.id, id)).limit(1));
  if (!book) fail(404, 'not_found', 'That book is not in your library.');
  let sharedBy: string | null = null;
  if (book.ownerId !== user.id) {
    const [owner] = await db.select({ id: users.id, role: users.role, name: users.name, email: users.email }).from(users).where(eq(users.id, book.ownerId)).limit(1);
    if (!owner || !(await familyOpen(c, owner))) fail(403, 'family_paused', 'Family sharing is paused. Ask the person who shares this book with you.');
    sharedBy = owner.name || owner.email;
  }
  const row = await asUser(db, book.ownerId, (tx) => loadBook(tx, id));
  await stillUp(c, row.book);
  return { ...row, sharedBy };
}

// ===== Library =====

bookRoutes.get('/', async (c) => {
  const user = me(c);
  const rows = await asReader(c.get('db'), user.id, (tx) =>
    tx
      .select({
        id: books.id,
        ownerId: books.ownerId,
        format: books.format,
        title: books.title,
        authors: books.authors,
        series: books.series,
        seriesIndex: books.seriesIndex,
        readingStatus: books.readingStatus,
        sizeBytes: books.sizeBytes,
        hasCover: sql<boolean>`${books.cover} is not null`,
        createdAt: books.createdAt,
        source: sql<string>`case when ${books.editionId} is null then ${storageSources.name} else 'From the author' end`,
        progress: readingProgress.progress,
        locator: readingProgress.locator,
        device: readingProgress.device,
        readAt: readingProgress.updatedAt,
        duration: audiobooks.duration,
        ebookId: audiobooks.ebookId,
      })
      .from(books)
      .leftJoin(storageSources, eq(storageSources.id, books.sourceId)) // A family's own storage is not shown.
      .leftJoin(readingProgress, and(eq(readingProgress.bookId, books.id), eq(readingProgress.userId, user.id)))
      .leftJoin(audiobooks, eq(audiobooks.bookId, books.id))
      .where(eq(books.status, 'ready'))
      .orderBy(desc(books.createdAt)),
  );
  c.executionCtx.waitUntil(cleanStaleUploads(c, user.id).catch(() => {}));
  // Shared books, by who shares them, while that family is open. Status and storage are the owner's own business.
  const owners = [...new Set(rows.map((b) => b.ownerId).filter((id) => id !== user.id))];
  const family = new Map<string, string>();
  if (owners.length) {
    for (const o of await c.get('db').select({ id: users.id, role: users.role, name: users.name, email: users.email }).from(users).where(inArray(users.id, owners))) {
      if (await familyOpen(c, o)) family.set(o.id, o.name || o.email);
    }
  }
  return c.json({
    books: rows.flatMap(({ ownerId, ...b }) => (ownerId === user.id ? [b] : family.has(ownerId) ? [{ ...b, readingStatus: null, source: 'Family', sharedBy: family.get(ownerId)! }] : [])),
  });
});

/** Uploads abandoned for a day (closed tab, lost connection) are aborted so storage doesn't keep orphaned parts. */
async function cleanStaleUploads(c: C, userId: string) {
  await asUser(c.get('db'), userId, async (tx) => {
    const stale = await tx
      .select({ book: books, source: storageSources })
      .from(books)
      .innerJoin(storageSources, eq(storageSources.id, books.sourceId))
      .where(and(eq(books.status, 'uploading'), lt(books.createdAt, new Date(Date.now() - 86400_000))))
      .limit(5);
    for (const { book, source } of stale) {
      if (book.uploadId) await (await driverFor(c.env, source)).abort(book.objectKey, book.uploadId).catch(() => {});
      await tx.delete(books).where(eq(books.id, book.id));
      await dropDraft(tx, book);
    }
  });
}

bookRoutes.get('/:id/cover', async (c) => {
  const id = bookId(c);
  const [book] = await asReader(c.get('db'), me(c).id, (tx) => tx.select({ cover: books.cover, coverType: books.coverType }).from(books).where(eq(books.id, id)).limit(1));
  if (!book?.cover || !book.coverType) fail(404, 'not_found', 'No cover.');
  return new Response(book.cover, { headers: { 'Content-Type': book.coverType, 'Cache-Control': 'private, max-age=86400' } });
});

// ===== Upload: start, parts, finish =====

const seriesFields = {
  series: z.string().trim().max(200).nullable().transform((s) => s || null).optional(),
  seriesIndex: z.number().min(0).max(100_000).nullable().optional(),
};

/** KOReader's fingerprint of the file, made in the reader's browser: MD5 of a few small pieces. */
const fileHash = z.string().regex(/^[0-9a-f]{32}$/);

const audioSchema = z.object({
  duration: z.number().positive().max(1_000_000),
  chapters: z.array(z.object({ title: z.string().trim().min(1).max(200), start: z.number().min(0).max(1_000_000) })).min(1).max(1000),
  ebookId: z.uuid().nullable().default(null),
});

const startSchema = z.object({
  ...seriesFields,
  format: z.enum(BOOK_FORMATS),
  title: z.string().trim().min(1).max(500),
  authors: z.string().trim().max(500).default(''),
  language: z.string().trim().max(35).optional(),
  size: z.number().int().positive().max(MAX_AUDIO_BYTES),
  sourceId: z.uuid().optional(),
  /** An author publishes this. With an id: it replaces the file of that book. */
  publish: z.object({ id: z.uuid().nullable() }).optional(),
  fileHash: fileHash.optional(),
  audio: audioSchema.optional(),
}).refine((b) => (isAudio(b.format) ? b.audio !== undefined : b.audio === undefined && b.size <= MAX_BOOK_BYTES)).refine((b) => (b.publish ? !b.audio : b.sourceId !== undefined));

/** The ebook an audiobook goes with: one of the reader's own, and not an audiobook itself. */
async function ebookOf(tx: Tx, id: string | null) {
  if (!id) return null;
  const { book } = await loadBook(tx, id);
  return isAudio(book.format) ? fail(400, 'invalid', 'Pick the ebook this audiobook goes with.') : book.id;
}

bookRoutes.post('/', async (c) => {
  const input = await json(c, startSchema);
  const user = me(c);
  if (input.audio) await needFeature(c, 'audio');
  if (input.publish) {
    await needFeature(c, 'authors');
    if (!(await isAuthor(c))) fail(403, 'not_author', 'Your account is not set up to publish books yet.');
  }
  const result = await asUser(c.get('db'), user.id, async (tx) => {
    const id = crypto.randomUUID();
    const edition = input.publish ? await startEdition(c, tx, id, input, input.publish.id) : null;
    const source = edition?.source ?? (await tx.select().from(storageSources).where(eq(storageSources.id, input.sourceId!)).limit(1))[0];
    if (!source) fail(404, 'no_source', 'That storage source is not available. Pick another in Settings.');
    if (input.audio && source.kind === 'r2') fail(403, 'own_storage', 'Audiobooks are kept in your own storage. Add it in Settings, then pick it here.');
    if (source.kind === 'r2' && !edition) {
      const hosted = await hostedAccess(tx, user);
      if (!hosted.allowed) fail(403, 'hosted_not_allowed', 'Hosted storage is not available on your account yet. Add your own storage in Settings.');
      if (hosted.cap !== null && hosted.used + input.size > hosted.cap) {
        fail(409, 'hosted_full', 'This book would go over your hosted storage allowance. Delete a book or use your own storage.');
      }
    }
    const [open] = await tx.select({ n: sql<number>`count(*)::int` }).from(books).where(eq(books.status, 'uploading'));
    if ((open?.n ?? 0) >= MAX_OPEN_UPLOADS) fail(409, 'too_many_uploads', 'Finish or cancel the uploads in progress first.');

    const objectKey = edition?.objectKey ?? `books/${user.id}/${id}`;
    const driver = await driverFor(c.env, source).catch(storageFailed);
    const uploadId = await driver.create(objectKey).catch(storageFailed);
    const key = edition?.key ?? (await newBookKey(c.env, user.id));
    const nonce = edition?.nonce ?? crypto.getRandomValues(new Uint8Array(12));
    await tx.insert(books).values({
      id,
      ownerId: user.id,
      sourceId: source.id,
      editionId: edition?.editionId ?? null,
      objectKey,
      format: input.format,
      title: input.title,
      authors: input.authors,
      language: input.language || null,
      series: input.series ?? null,
      seriesIndex: input.series ? (input.seriesIndex ?? null) : null,
      fileHash: input.fileHash ?? null,
      sizeBytes: input.size,
      chunkSize: CHUNK,
      dekWrapped: key.wrapped,
      nonce,
      uploadId,
    });
    if (input.audio) {
      await tx.insert(audiobooks).values({ bookId: id, ownerId: user.id, duration: input.audio.duration, chapters: input.audio.chapters, ebookId: await ebookOf(tx, input.audio.ebookId) });
    }
    return { id, key: b64(key.raw), nonce: b64(nonce), chunkSize: CHUNK, parts: partsFor(input.size) };
  });
  return c.json(result, 201);
});

bookRoutes.put('/:id/parts/:n', async (c) => {
  const id = bookId(c);
  const n = Number(c.req.param('n'));
  const user = me(c);
  const declared = Number(c.req.header('Content-Length'));
  if (!Number.isInteger(n) || n < 1 || !(declared > 0) || declared > CHUNK + TAG) fail(400, 'invalid_part', 'That part of the upload is not valid.');
  const db = c.get('db');
  const { book, source } = await asUser(db, user.id, (tx) => loadBook(tx, id));
  if (book.status !== 'uploading' || !book.uploadId) fail(409, 'not_uploading', 'This upload has already finished.');
  const parts = partsFor(book.sizeBytes);
  const expected = (n < parts ? book.chunkSize : book.sizeBytes - (parts - 1) * book.chunkSize) + TAG;
  if (n > parts || declared !== expected) fail(400, 'invalid_part', 'That part of the upload is not valid.');
  const body = await c.req.arrayBuffer();
  if (body.byteLength !== expected) fail(400, 'invalid_part', 'That part of the upload is not valid.');
  // No transaction is held open while the part travels to storage.
  const etag = await (await driverFor(c.env, source)).putPart(book.objectKey, book.uploadId, n, body).catch(storageFailed);
  await asUser(db, user.id, (tx) =>
    tx
      .update(books)
      .set({ parts: sql`${books.parts} || ${JSON.stringify([{ n, etag }])}::jsonb` })
      .where(and(eq(books.id, id), eq(books.status, 'uploading'))),
  );
  return c.json({ ok: true });
});

const IMAGE_MAGIC: Record<string, (b: Uint8Array) => boolean> = {
  'image/webp': (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45,
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
};

bookRoutes.post('/:id/complete', async (c) => {
  const id = bookId(c);
  const input = await json(c, z.object({ cover: z.string().max(360_000).optional(), coverType: z.enum(['image/webp', 'image/jpeg', 'image/png']).optional() }));
  let cover: Uint8Array | null = null;
  if (input.cover && input.coverType) {
    cover = unb64(input.cover);
    if (cover.length > 262_144 || !IMAGE_MAGIC[input.coverType]!(cover)) cover = null;
  }
  const user = me(c);
  const book = await asUser(c.get('db'), user.id, async (tx) => {
    const { book, source } = await loadBook(tx, id);
    if (book.status !== 'uploading' || !book.uploadId) fail(409, 'not_uploading', 'This upload has already finished.');
    const latest = new Map<number, string>();
    for (const p of book.parts) latest.set(p.n, p.etag);
    const total = partsFor(book.sizeBytes);
    const parts: Part[] = [];
    for (let n = 1; n <= total; n++) {
      const etag = latest.get(n);
      if (!etag) fail(409, 'incomplete', 'Part of this book has not arrived yet. Try the upload again.');
      parts.push({ n, etag });
    }
    await (await driverFor(c.env, source)).complete(book.objectKey, book.uploadId, parts).catch(storageFailed);
    if (book.editionId) return { ...book, replaced: await finishEdition(tx, book, cover ? { cover, coverType: input.coverType! } : null), source };
    await tx
      .update(books)
      .set({ status: 'ready', uploadId: null, parts: [], cover, coverType: cover ? input.coverType! : null })
      .where(eq(books.id, id));
    await takePlace(tx, user.id, book); // Already begun on a KOReader.
    return { ...book, replaced: null, source };
  });
  // Nobody is pointed at the old version any more.
  if (book.replaced) await (await driverFor(c.env, book.source)).remove(book.replaced).catch(() => {});
  await audit(c.get('db'), c.env, c.req.raw, actor(c), book.editionId ? 'edition.upload' : 'book.upload', {
    targetType: book.editionId ? 'edition' : 'book',
    targetId: book.editionId ?? id,
    metadata: { format: book.format, bytes: book.sizeBytes },
  });
  return c.json({ ok: true, editionId: book.editionId });
});

// ===== Reading =====

/** The book key for this reader's browser, which decrypts the file it then downloads. Never cached. */
bookRoutes.get('/:id/key', async (c) => {
  const id = bookId(c);
  const user = me(c);
  const { book, source, sharedBy } = await readable(c, id);
  const { progress, audio } = await asReader(c.get('db'), user.id, async (tx) => {
    const [progress] = await tx.select().from(readingProgress).where(and(eq(readingProgress.bookId, id), eq(readingProgress.userId, user.id))).limit(1);
    const [audio] = isAudio(book.format) ? await tx.select({ duration: audiobooks.duration, chapters: audiobooks.chapters, ebookId: audiobooks.ebookId }).from(audiobooks).where(eq(audiobooks.bookId, id)).limit(1) : [];
    // The ebook of a shared audiobook, only when that is shared too.
    if (sharedBy && audio?.ebookId && !(await tx.select({ id: books.id }).from(books).where(eq(books.id, audio.ebookId)).limit(1)).length) audio.ebookId = null;
    return { progress, audio };
  });
  if (book.status !== 'ready') fail(409, 'not_ready', 'This book is still uploading.');
  const key = await openBookKey(c.env, book.editionId ?? book.ownerId, book.dekWrapped);
  c.header('Cache-Control', 'no-store');
  return c.json({
    key: b64(key),
    nonce: b64(book.nonce),
    chunkSize: book.chunkSize,
    sealedAs: book.sealedAs ?? book.id,
    size: book.sizeBytes,
    format: book.format,
    title: book.title,
    authors: book.authors,
    series: book.series,
    seriesIndex: book.seriesIndex,
    readingStatus: sharedBy ? null : book.readingStatus,
    language: book.language,
    hasCover: book.cover !== null,
    hashed: sharedBy !== null || book.fileHash !== null,
    source: sharedBy ? 'Family' : book.editionId ? 'From the author' : source.name,
    createdAt: book.createdAt,
    locator: progress?.locator ?? null,
    progress: progress?.progress ?? null,
    audio: audio ?? null,
    sharedBy,
  });
});

bookRoutes.get('/:id/file', async (c) => {
  const id = bookId(c);
  const { book, source } = await readable(c, id);
  if (book.status !== 'ready') fail(409, 'not_ready', 'This book is still uploading.');
  // ?chunk=3: one encrypted piece, for an audiobook that plays while it loads.
  let range: { offset: number; length: number } | undefined;
  const chunk = c.req.query('chunk');
  if (chunk !== undefined) {
    const n = Number(chunk);
    const total = Math.ceil(book.sizeBytes / book.chunkSize);
    if (!/^\d{1,6}$/.test(chunk) || n >= total) fail(400, 'invalid', 'There is no such part of this book.');
    range = { offset: n * (book.chunkSize + TAG), length: Math.min(book.chunkSize, book.sizeBytes - n * book.chunkSize) + TAG };
  }
  const obj = await (await driverFor(c.env, source)).get(book.objectKey, range).catch(storageFailed);
  if (!obj) fail(404, 'file_missing', 'The file for this book is missing from its storage source.');
  const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' };
  if (obj.size) headers['Content-Length'] = String(obj.size);
  return new Response(obj.body, { headers });
});

bookRoutes.put('/:id/progress', async (c) => {
  const id = bookId(c);
  const input = await json(c, z.object({ locator: z.string().min(1).max(2000), progress: z.number().min(0).max(1), xpointer: z.string().max(1000).optional(), device: z.string().trim().max(80).optional(), age: z.number().min(0).max(366 * 86400_000).optional() }));
  const user = me(c);
  await asReader(c.get('db'), user.id, async (tx) => {
    const [book] = await tx.select({ id: books.id }).from(books).where(eq(books.id, id)).limit(1);
    if (!book) fail(404, 'not_found', 'That book is not in your library.');
    const values = { locator: input.locator, progress: input.progress, xpointer: input.xpointer ?? null, device: input.device || null, updatedAt: new Date(Date.now() - (input.age ?? 0)) };
    await tx
      .insert(readingProgress)
      .values({ userId: user.id, bookId: id, ...values })
      .onConflictDoUpdate({ target: [readingProgress.userId, readingProgress.bookId], set: values, setWhere: input.age === undefined ? undefined : lt(readingProgress.updatedAt, values.updatedAt) });
    await moveInClubs(tx, user.id, id, input.progress);
    // On the owner's row, which a family member can't change: theirs follows from the position alone.
    // Reading a book kept for later starts it, and reaching the end finishes it: the status follows from the position again.
    if (input.progress >= 0.995) await tx.update(books).set({ finishedAt: sql`coalesce(${books.finishedAt}, now())` }).where(eq(books.id, id));
    if (input.progress > 0) {
      await tx
        .update(books)
        .set({ readingStatus: null })
        .where(and(eq(books.id, id), or(eq(books.readingStatus, 'to_read'), and(eq(books.readingStatus, 'reading'), sql`${input.progress} >= 0.995`))));
    }
  });
  return c.json({ ok: true });
});

/** For books added before fingerprints were kept: sent once, when the book is next opened. */
bookRoutes.put('/:id/hash', async (c) => {
  const id = bookId(c);
  const input = await json(c, z.object({ fileHash }).strict());
  const user = me(c);
  await asUser(c.get('db'), user.id, async (tx) => {
    const { book } = await loadBook(tx, id);
    await tx.update(books).set({ fileHash: input.fileHash }).where(eq(books.id, id));
    await takePlace(tx, user.id, { ...book, fileHash: input.fileHash });
  });
  return c.json({ ok: true });
});

// ===== Details =====

bookRoutes.patch('/:id', async (c) => {
  const id = bookId(c);
  const input = await json(c, z.object({ title: z.string().trim().min(1).max(500).optional(), authors: z.string().trim().max(500).optional(), ...seriesFields, readingStatus: z.enum(['to_read', 'reading', 'finished']).nullable().optional(), ebookId: z.uuid().nullable().optional() }).strict());
  if (input.series === null) input.seriesIndex = null;
  await asUser(c.get('db'), me(c).id, async (tx) => {
    await loadBook(tx, id);
    const { ebookId, ...fields } = input;
    const { readingStatus: s } = fields;
    if (ebookId !== undefined) await tx.update(audiobooks).set({ ebookId: await ebookOf(tx, ebookId) }).where(eq(audiobooks.bookId, id));
    if (Object.keys(fields).length) await tx.update(books).set({ ...fields, ...(s === 'finished' ? { finishedAt: sql`coalesce(${books.finishedAt}, now())` } : s ? { finishedAt: null } : {}) }).where(eq(books.id, id));
  });
  return c.json({ ok: true });
});

bookRoutes.delete('/:id', async (c) => {
  const id = bookId(c);
  const book = await asUser(c.get('db'), me(c).id, async (tx) => {
    const { book, source } = await loadBook(tx, id);
    const driver = await driverFor(c.env, source).catch(storageFailed);
    if (book.uploadId) await driver.abort(book.objectKey, book.uploadId).catch(storageFailed);
    else if (!book.editionId) await driver.remove(book.objectKey).catch(storageFailed); // An author's file is not only this reader's.
    await tx.delete(books).where(eq(books.id, id));
    if (book.uploadId) await dropDraft(tx, book);
    return book;
  });
  if (book.status === 'ready') {
    await audit(c.get('db'), c.env, c.req.raw, actor(c), 'book.delete', { targetType: 'book', targetId: id, metadata: { format: book.format, bytes: book.sizeBytes } });
  }
  return c.json({ ok: true });
});
