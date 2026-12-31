import { books, claims, editions, storageSources, users } from '@digibook/db';
import { and, asc, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { audit } from '../audit';
import { b64, claimCodes, newBookKey } from '../crypto';
import { asSystem, asUser, type Tx } from '../db';
import type { Env } from '../env';
import { featureSettings, needFeature } from '../features';
import { fail, type AppEnv } from '../http';
import { limit } from '../limit';
import { CHUNK } from './books';
import { isStaff } from '../policy';
import { driverFor } from '../storage';

/**
 * Books from authors. /published is the author's side: one stored file for each book, and links that work once.
 * /claims is the reader's side: a link becomes a book in their library that stays theirs.
 */
type C = Context<AppEnv>;
const me = (c: C) => c.get('me')!.user;
const idOf = (c: C) => z.uuid().safeParse(c.req.param('id')).data ?? fail(404, 'not_found', 'Not found.');
async function json<T extends z.ZodType>(c: C, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) fail(400, 'invalid', 'Check the fields and try again.');
  return parsed.data;
}

/** What one author can keep on digibook's storage. The pool is small and shared. */
export const AUTHOR_BYTES = 200_000_000;
const MAX_LINKS = 5000;
const LINK_DAYS = 365;
const BATCH = 500;

/** Whether staff approved this person as an author. Staff are. */
export async function isAuthor(c: C): Promise<boolean> {
  if (isStaff(me(c).role)) return true;
  const [u] = await c.get('db').select({ author: users.author }).from(users).where(eq(users.id, me(c).id)).limit(1);
  return u?.author ?? false;
}
async function needAuthor(c: C) {
  await needFeature(c, 'authors');
  if (!(await isAuthor(c))) fail(403, 'not_author', 'Your account is not set up to publish books yet.');
}
const bytesOf = async (tx: Tx, except?: string) => {
  const [r] = await tx.select({ n: sql<number>`coalesce(sum(${editions.sizeBytes}), 0)::float8` }).from(editions).where(and(isNull(editions.takenDownAt), except ? ne(editions.id, except) : undefined));
  return r?.n ?? 0;
};

// ===== Uploading, called from routes/books.ts: the file goes up like any other book =====

/** Checks the author's room and gives the upload its edition (a new one, or the one whose file is replaced) and key. */
export async function startEdition(c: C, tx: Tx, bookId: string, input: { title: string; authors: string; language?: string; format: string; size: number }, replace: string | null) {
  const user = me(c);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`edition:${user.id}`}))`); // Two at once can't both fit the last of the room.
  const [source] = await tx.select().from(storageSources).where(isNull(storageSources.ownerId)).limit(1);
  if (!source) fail(503, 'storage_unavailable', 'Hosted storage is not set up.');
  if (replace) {
    const [old] = await tx.select({ format: editions.format, key: editions.objectKey }).from(editions).where(and(eq(editions.id, replace), eq(editions.authorId, user.id))).limit(1);
    if (!old?.key) fail(404, 'not_found', 'That book is not one of yours, or was taken down.');
    // Readers' places and highlights are kept in the terms of the format.
    if (old.format !== input.format) fail(400, 'format', `The new file has to be the same kind as the old one, ${old.format.toUpperCase()}.`);
  }
  if ((await bytesOf(tx, replace ?? undefined)) + input.size > AUTHOR_BYTES) fail(409, 'author_full', 'This goes over the 200 MB an author can store. Make the file smaller, or delete a book nobody has claimed.');
  const editionId = replace ?? crypto.randomUUID();
  const key = await newBookKey(c.env, editionId);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  if (!replace) {
    await tx.insert(editions).values({ id: editionId, authorId: user.id, title: input.title, authors: input.authors, language: input.language || null, format: input.format as 'epub', sourceId: source.id, sizeBytes: input.size, chunkSize: CHUNK, dekWrapped: key.wrapped, nonce, sealedAs: bookId });
  }
  return { source, editionId, key, nonce, objectKey: `editions/${editionId}/${bookId}` };
}

/** The upload is complete: it becomes the author's own copy, or everyone's new version. Gives back the file it replaced. */
export async function finishEdition(tx: Tx, book: typeof books.$inferSelect, cover: { cover: Uint8Array; coverType: string } | null): Promise<string | null> {
  const id = book.editionId!;
  await tx.execute(sql`select set_config('app.system', 'on', true)`); // The copies are other people's rows.
  const [old] = await tx.select({ objectKey: editions.objectKey, takenDownAt: editions.takenDownAt }).from(editions).where(eq(editions.id, id)).for('update').limit(1);
  if (!old || old.takenDownAt) fail(410, 'taken_down', 'This book was taken down.');
  const file = { objectKey: book.objectKey, sizeBytes: book.sizeBytes, chunkSize: book.chunkSize, dekWrapped: book.dekWrapped, nonce: book.nonce, sealedAs: book.id, fileHash: book.fileHash, ...cover };
  await tx.update(editions).set(file).where(eq(editions.id, id));
  if (old.objectKey) {
    await tx.delete(books).where(eq(books.id, book.id));
    await tx.update(books).set(file).where(and(eq(books.editionId, id), eq(books.status, 'ready')));
  } else {
    await tx.update(books).set({ ...cover, status: 'ready', uploadId: null, parts: [] }).where(eq(books.id, book.id));
  }
  return old.objectKey;
}

/** After an unfinished upload is thrown away: a book that never had a file goes too. Runs as its author, or as the system. */
export async function dropDraft(tx: Tx, book: { editionId: string | null }) {
  if (book.editionId) await tx.delete(editions).where(and(eq(editions.id, book.editionId), isNull(editions.objectKey), isNull(editions.takenDownAt)));
}

/** Before an account goes: its published books that no one else has. Their files are to be removed. */
export async function forgetEditions(tx: Tx, userId: string): Promise<string[]> {
  const gone = await tx
    .delete(editions)
    .where(and(eq(editions.authorId, userId), sql`not exists (select 1 from books b where b.edition_id = "editions"."id")`))
    .returning({ key: editions.objectKey });
  return gone.flatMap((g) => g.key ?? []);
}

/** Takes the file away for good. Readers keep the entry and their notes, and are told when they open it. */
export async function takeDown(env: Env, tx: Tx, id: string) {
  const [e] = await tx.select({ key: editions.objectKey, title: editions.title, authorId: editions.authorId, source: storageSources }).from(editions).innerJoin(storageSources, eq(storageSources.id, editions.sourceId)).where(eq(editions.id, id)).limit(1);
  if (!e?.key) fail(404, 'not_found', 'That book is gone already.');
  await (await driverFor(env, e.source)).remove(e.key);
  await tx.update(editions).set({ objectKey: null, open: false, takenDownAt: new Date() }).where(eq(editions.id, id));
  return e;
}

/** Stops the request when staff took this copy's book down. */
export async function stillUp(c: C, book: { editionId: string | null }) {
  if (!book.editionId) return;
  const [e] = await asSystem(c.get('db'), (tx) => tx.select({ down: editions.takenDownAt }).from(editions).where(eq(editions.id, book.editionId!)).limit(1));
  if (e?.down) fail(410, 'taken_down', 'This book was taken down and can no longer be opened. Your highlights are kept.');
}

// ===== The author's side =====

export const editionRoutes = new Hono<AppEnv>();
editionRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  c.header('Cache-Control', 'no-store');
  await needAuthor(c);
  await next();
});
const mine = (c: C, id: string) => and(eq(editions.id, id), eq(editions.authorId, me(c).id));

editionRoutes.get('/', async (c) => {
  const user = me(c);
  return c.json(
    await asUser(c.get('db'), user.id, async (tx) => ({
      books: await tx
        .select({
          id: editions.id,
          title: editions.title,
          authors: editions.authors,
          format: editions.format,
          sizeBytes: editions.sizeBytes,
          hasCover: sql<boolean>`${editions.cover} is not null`,
          open: editions.open,
          takenDown: sql<boolean>`${editions.takenDownAt} is not null`,
          made: sql<number>`(select count(*)::int from claims c where c.edition_id = "editions"."id")`,
          claimed: sql<number>`(select count(*)::int from claims c where c.edition_id = "editions"."id" and c.claimed_at is not null)`,
        })
        .from(editions)
        .where(sql`${editions.objectKey} is not null or ${editions.takenDownAt} is not null`)
        .orderBy(desc(editions.createdAt)),
      used: await bytesOf(tx),
      max: AUTHOR_BYTES,
    })),
  );
});

editionRoutes.get('/:id/cover', async (c) => {
  const [e] = await asUser(c.get('db'), me(c).id, (tx) => tx.select({ cover: editions.cover, type: editions.coverType }).from(editions).where(mine(c, idOf(c))).limit(1));
  if (!e?.cover || !e.type) fail(404, 'not_found', 'No cover.');
  return new Response(e.cover, { headers: { 'Content-Type': e.type, 'Cache-Control': 'private, max-age=300' } });
});

/** Links stop or start working. Readers who have the book keep it either way. */
editionRoutes.patch('/:id', async (c) => {
  const { open } = await json(c, z.object({ open: z.boolean() }).strict());
  const [row] = await asUser(c.get('db'), me(c).id, (tx) => tx.update(editions).set({ open }).where(and(mine(c, idOf(c)), isNull(editions.takenDownAt))).returning({ id: editions.id }));
  if (!row) fail(404, 'not_found', 'Not found.');
  return c.json({ ok: true });
});

editionRoutes.post('/:id/links', async (c) => {
  const id = idOf(c);
  const { count } = await json(c, z.object({ count: z.number().int().min(1).max(BATCH) }));
  const user = me(c);
  await limit(c.get('db'), `links:${user.id}`, 40, 3600_000);
  const ids = Array.from({ length: count }, () => crypto.randomUUID());
  const made = await claimCodes(c.env, ids);
  await asUser(c.get('db'), user.id, async (tx) => {
    const [e] = await tx.select({ key: editions.objectKey }).from(editions).where(mine(c, id)).for('update').limit(1);
    if (!e?.key) fail(404, 'not_found', 'Not found.');
    const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(claims).where(eq(claims.editionId, id));
    if (n!.n + count > MAX_LINKS) fail(409, 'too_many', `A book can have ${MAX_LINKS.toLocaleString('en')} links. ${(MAX_LINKS - n!.n).toLocaleString('en')} are left.`);
    const expiresAt = new Date(Date.now() + LINK_DAYS * 86400_000);
    await tx.insert(claims).values(made.map((m) => ({ id: m.id, editionId: id, codeHash: m.hash, expiresAt })));
  });
  await audit(c.get('db'), c.env, c.req.raw, user, 'edition.links', { targetType: 'edition', targetId: id, metadata: { count } });
  return c.json({ codes: made.map((m) => m.code) }, 201);
});

/** Links nobody has used, a page at a time. */
editionRoutes.get('/:id/links', async (c) => {
  const id = idOf(c);
  const after = z.uuid().safeParse(c.req.query('after')).data;
  const rows = await asUser(c.get('db'), me(c).id, (tx) =>
    tx
      .select({ id: claims.id })
      .from(claims)
      .innerJoin(editions, eq(editions.id, claims.editionId))
      .where(and(mine(c, id), isNull(claims.claimedAt), gt(claims.expiresAt, new Date()), after ? gt(claims.id, after) : undefined))
      .orderBy(asc(claims.id))
      .limit(BATCH),
  );
  return c.json({ codes: (await claimCodes(c.env, rows.map((r) => r.id))).map((m) => m.code), next: rows.length === BATCH ? rows.at(-1)!.id : null });
});

/** Only while no one else has it: what someone got stays theirs. */
editionRoutes.delete('/:id', async (c) => {
  const id = idOf(c);
  const user = me(c);
  await asSystem(c.get('db'), async (tx) => {
    const [e] = await tx.select({ key: editions.objectKey, source: storageSources }).from(editions).innerJoin(storageSources, eq(storageSources.id, editions.sourceId)).where(mine(c, id)).for('update', { of: editions }).limit(1);
    if (!e) fail(404, 'not_found', 'Not found.');
    const [others] = await tx.select({ n: sql<number>`count(*)::int` }).from(books).where(and(eq(books.editionId, id), ne(books.ownerId, user.id)));
    if (others!.n) fail(409, 'claimed', 'Readers have this book, and it stays theirs. You can stop new claims instead.');
    await tx.delete(books).where(eq(books.editionId, id)); // The author's own copy.
    await tx.delete(editions).where(eq(editions.id, id));
    if (e.key) await (await driverFor(c.env, e.source)).remove(e.key);
  });
  await audit(c.get('db'), c.env, c.req.raw, user, 'edition.delete', { targetType: 'edition', targetId: id });
  return c.json({ ok: true });
});

// ===== The reader's side =====

export const claimRoutes = new Hono<AppEnv>();
claimRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  c.header('Cache-Control', 'no-store');
  if (((await featureSettings(c)).authors ?? 'off') === 'off') fail(403, 'not_available', 'Books from authors are not available right now. Keep your link and try again later.');
  await limit(c.get('db'), `claim:${me(c).id}`, 30, 600_000);
  await next();
});
const codeSchema = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{22}$/) });

async function byCode(tx: Tx, code: string, userId: string) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code)));
  const [row] = await tx.select({ claim: claims, edition: editions }).from(claims).innerJoin(editions, eq(editions.id, claims.editionId)).where(eq(claims.codeHash, hash)).for('update', { of: claims }).limit(1);
  if (!row) fail(404, 'no_link', 'This link does not work. Check that you copied all of it.');
  const [copy] = await tx.select({ id: books.id }).from(books).where(and(eq(books.ownerId, userId), eq(books.editionId, row.edition.id), eq(books.status, 'ready'))).limit(1);
  const mine = row.claim.claimedBy === userId;
  // One's own link again gives the book back after it was deleted.
  if (!copy && !mine) {
    if (row.claim.claimedAt) fail(410, 'used', 'This link was used already. Each one works once.');
    if (row.claim.expiresAt < new Date()) fail(410, 'over', 'This link has run out. Ask the author for a new one.');
    if (!row.edition.open) fail(410, 'stopped', 'The author has stopped new claims for this book.');
  }
  if (!row.edition.objectKey) fail(410, 'taken_down', 'This book was taken down.');
  return { ...row, copy: copy?.id ?? null };
}

claimRoutes.post('/look', async (c) => {
  const { code } = await json(c, codeSchema);
  const { edition: e, copy } = await asSystem(c.get('db'), (tx) => byCode(tx, code, me(c).id));
  return c.json({ id: e.id, title: e.title, authors: e.authors, format: e.format, cover: e.cover && e.coverType ? `data:${e.coverType};base64,${chunkedB64(e.cover)}` : null, bookId: copy });
});
/** A cover is too long to spread into one call. */
const chunkedB64 = (b: Uint8Array) => {
  let out = '';
  for (let i = 0; i < b.length; i += 30_000) out += b64(b.subarray(i, i + 30_000)); // A multiple of three: the pieces join cleanly.
  return out;
};

claimRoutes.post('/', async (c) => {
  const { code } = await json(c, codeSchema);
  const user = me(c);
  const { id, editionId, fresh } = await asSystem(c.get('db'), async (tx) => {
    const { claim, edition: e, copy } = await byCode(tx, code, user.id);
    if (copy) return { id: copy, editionId: e.id, fresh: false }; // Has it: the link stays unused, for someone else.
    await tx.update(claims).set({ claimedAt: claim.claimedAt ?? new Date(), claimedBy: user.id }).where(eq(claims.id, claim.id));
    const id = crypto.randomUUID();
    await tx.insert(books).values({
      id,
      ownerId: user.id,
      sourceId: e.sourceId,
      editionId: e.id,
      objectKey: e.objectKey!,
      format: e.format,
      title: e.title,
      authors: e.authors,
      language: e.language,
      fileHash: e.fileHash,
      sizeBytes: e.sizeBytes,
      chunkSize: e.chunkSize,
      dekWrapped: e.dekWrapped,
      nonce: e.nonce,
      sealedAs: e.sealedAs,
      cover: e.cover,
      coverType: e.coverType,
      status: 'ready',
    });
    return { id, editionId: e.id, fresh: true };
  });
  if (fresh) await audit(c.get('db'), c.env, c.req.raw, user, 'edition.claim', { targetType: 'edition', targetId: editionId });
  return c.json({ id }, 201);
});
