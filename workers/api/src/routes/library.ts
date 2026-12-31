import { annotations, books, collectionBooks, collections } from '@digibook/db';
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { asReader } from '../db';
import { needFeature } from '../features';
import { fail, type AppEnv } from '../http';

/** Bookmarks, highlights and notes (/notes), and tags (/collections, their name in the database). Every query runs under row-level security. A book shared in the family takes the reader's own notes and tags like any other. */
type C = Context<AppEnv>;
const me = (c: C) => c.get('me')!.user;

async function json<T extends z.ZodType>(c: C, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) fail(400, 'invalid', 'Check the fields and try again.');
  return parsed.data;
}
const idParam = (c: C, name = 'id') => z.uuid().safeParse(c.req.param(name)).data ?? fail(404, 'not_found', 'Not found.');

const appOnly = async (c: C, next: () => Promise<void>) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await next();
};

// ===== Notes =====

export const noteRoutes = new Hono<AppEnv>();
noteRoutes.use('*', appOnly);

const MAX_NOTES_PER_BOOK = 5000;
const COLORS = ['yellow', 'green', 'blue', 'pink'] as const;
const noteFields = {
  locator: z.string().min(1).max(2000),
  color: z.enum(COLORS).nullable().optional(),
  quote: z.string().max(4000).default(''),
  note: z.string().max(4000).default(''),
  label: z.string().max(300).default(''),
  progress: z.number().min(0).max(1).nullable().optional(),
};

const noteColumns = {
  id: annotations.id,
  bookId: annotations.bookId,
  kind: annotations.kind,
  locator: annotations.locator,
  color: annotations.color,
  quote: annotations.quote,
  note: annotations.note,
  label: annotations.label,
  progress: annotations.progress,
  createdAt: annotations.createdAt,
};

noteRoutes.get('/', async (c) => {
  const book = z.uuid().safeParse(c.req.query('book')).data ?? fail(400, 'invalid', 'Which book?');
  const rows = await asReader(c.get('db'), me(c).id, (tx) =>
    tx.select(noteColumns).from(annotations).where(eq(annotations.bookId, book)).orderBy(asc(annotations.progress), asc(annotations.createdAt)),
  );
  return c.json({ notes: rows });
});

const PAGE = 50;
/** Highlights of every book, newest first, a page at a time. `q` looks in the text, the note and the book's title. */
noteRoutes.get('/all', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 200);
  const book = z.uuid().safeParse(c.req.query('book')).data;
  const [at, id] = (c.req.query('after') ?? '').split('|');
  const after = z.iso.datetime().safeParse(at).data && z.uuid().safeParse(id).data ? { at: at!, id: id! } : null;
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  // The exact time as text: a JavaScript date would lose the microseconds and skip rows.
  const stamp = sql<string>`to_char(${annotations.createdAt} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  const result = await asReader(c.get('db'), me(c).id, async (tx) => {
    const rows = await tx
      .select({ ...noteColumns, title: books.title, stamp })
      .from(annotations)
      .innerJoin(books, eq(books.id, annotations.bookId))
      .where(
        and(
          eq(annotations.kind, 'highlight'),
          book ? eq(annotations.bookId, book) : undefined,
          q ? or(ilike(annotations.quote, like), ilike(annotations.note, like), ilike(books.title, like)) : undefined,
          after ? sql`(${annotations.createdAt}, ${annotations.id}) < (${after.at}::timestamptz, ${after.id}::uuid)` : undefined,
        ),
      )
      .orderBy(desc(annotations.createdAt), desc(annotations.id))
      .limit(PAGE + 1);
    // How many each book has, for the list beside them. Only with the first page.
    const counts = after ? undefined : await tx.select({ bookId: annotations.bookId, n: sql<number>`count(*)::int` }).from(annotations).where(eq(annotations.kind, 'highlight')).groupBy(annotations.bookId);
    return { rows, counts };
  });
  const page = result.rows.slice(0, PAGE);
  const last = page.at(-1);
  return c.json({ notes: page.map(({ stamp: _, ...n }) => n), next: result.rows.length > PAGE && last ? `${last.stamp}|${last.id}` : null, counts: result.counts });
});

noteRoutes.post('/', async (c) => {
  const input = await json(c, z.object({ id: z.uuid().optional(), bookId: z.uuid(), kind: z.enum(['bookmark', 'highlight']), ...noteFields }));
  const user = me(c);
  const row = await asReader(c.get('db'), user.id, async (tx) => {
    const [book] = await tx.select({ id: books.id }).from(books).where(and(eq(books.id, input.bookId), eq(books.status, 'ready'))).limit(1);
    if (!book) fail(404, 'not_found', 'That book is not in your library.');
    const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(annotations).where(eq(annotations.bookId, input.bookId));
    if ((count?.n ?? 0) >= MAX_NOTES_PER_BOOK) fail(409, 'too_many', 'This book has too many highlights and bookmarks.');
    const [created] = await tx
      .insert(annotations)
      .values({ ...input, userId: user.id, color: input.kind === 'highlight' ? (input.color ?? 'yellow') : null, progress: input.progress ?? null })
      .onConflictDoNothing({ target: annotations.id })
      .returning(noteColumns);
    if (created) return created;
    // The app makes the id, and sends again when an answer got lost: the note is already here. Another reader's is not visible.
    const [mine] = await tx.select(noteColumns).from(annotations).where(eq(annotations.id, input.id!)).limit(1);
    return mine ?? fail(409, 'taken', 'Not saved. Try again.');
  });
  return c.json({ note: row }, 201);
});

/**
 * Highlights from somewhere else (a Kindle), already placed in the book by the app. The app makes each id from the
 * highlight itself, so bringing the same file again adds nothing twice.
 */
noteRoutes.post('/import', async (c) => {
  await needFeature(c, 'kindle');
  const input = await json(c, z.object({ bookId: z.uuid(), notes: z.array(z.object({ id: z.uuid(), createdAt: z.iso.datetime(), ...noteFields })).min(1).max(200) }));
  const user = me(c);
  const added = await asReader(c.get('db'), user.id, async (tx) => {
    const [book] = await tx.select({ id: books.id }).from(books).where(and(eq(books.id, input.bookId), eq(books.status, 'ready'))).limit(1);
    if (!book) fail(404, 'not_found', 'That book is not in your library.');
    const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(annotations).where(eq(annotations.bookId, input.bookId));
    if ((count?.n ?? 0) + input.notes.length > MAX_NOTES_PER_BOOK) fail(409, 'too_many', 'This book has too many highlights and bookmarks.');
    const now = Date.now();
    const rows = await tx
      .insert(annotations)
      .values(input.notes.map((n) => ({ ...n, userId: user.id, bookId: input.bookId, kind: 'highlight' as const, color: n.color ?? 'yellow', progress: n.progress ?? null, createdAt: new Date(Math.min(now, Date.parse(n.createdAt))) })))
      .onConflictDoNothing({ target: annotations.id })
      .returning({ id: annotations.id });
    return rows.length;
  });
  return c.json({ added }, 201);
});

noteRoutes.patch('/:id', async (c) => {
  const id = idParam(c);
  const input = await json(c, z.object({ color: z.enum(COLORS).optional(), note: z.string().max(4000).optional() }).strict());
  const [row] = await asReader(c.get('db'), me(c).id, (tx) => tx.update(annotations).set(input).where(eq(annotations.id, id)).returning({ id: annotations.id }));
  if (!row) fail(404, 'not_found', 'Not found.');
  return c.json({ ok: true });
});

noteRoutes.delete('/:id', async (c) => {
  const id = idParam(c);
  const [row] = await asReader(c.get('db'), me(c).id, (tx) => tx.delete(annotations).where(eq(annotations.id, id)).returning({ id: annotations.id }));
  if (!row) fail(404, 'not_found', 'Not found.');
  return c.json({ ok: true });
});

/** Every highlight and note, as Markdown (one section per book) or JSON. */
noteRoutes.get('/export', async (c) => {
  const format = c.req.query('format') === 'json' ? 'json' : 'md';
  const only = z.uuid().safeParse(c.req.query('book')).data;
  const rows = await asReader(c.get('db'), me(c).id, (tx) =>
    tx
      .select({ ...noteColumns, title: books.title, authors: books.authors })
      .from(annotations)
      .innerJoin(books, eq(books.id, annotations.bookId))
      .where(only ? eq(annotations.bookId, only) : undefined)
      .orderBy(asc(books.title), asc(annotations.progress), asc(annotations.createdAt)),
  );
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'json') {
    return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), notes: rows }, null, 2), {
      headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="digibook-highlights-${stamp}.json"`, 'Cache-Control': 'no-store' },
    });
  }
  return new Response(notesMarkdown(rows), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="digibook-highlights-${stamp}.md"`, 'Cache-Control': 'no-store' },
  });
});

/** Markdown export: a heading per book, a quote per highlight, the reader's note under it. */
export function notesMarkdown(rows: { title: string; authors: string; kind: string; quote: string; note: string; label: string; createdAt: Date }[]): string {
  const out: string[] = ['# Highlights and notes from digibook', ''];
  let current = '';
  for (const r of rows) {
    if (r.title !== current) {
      current = r.title;
      out.push(`## ${r.title}${r.authors ? ` by ${r.authors}` : ''}`, '');
    }
    const where = r.label ? ` (${r.label})` : '';
    if (r.kind === 'bookmark') out.push(`- Bookmark${where}`);
    else out.push(...r.quote.split('\n').map((l) => `> ${l}`), ...(where ? [`> ${where.trim()}`] : []));
    if (r.note) out.push('', r.note);
    out.push('');
  }
  if (rows.length === 0) out.push('No highlights yet.');
  return out.join('\n');
}

// ===== Collections =====

export const collectionRoutes = new Hono<AppEnv>();
collectionRoutes.use('*', appOnly);

const MAX_COLLECTIONS = 200;
const nameSchema = z.object({ name: z.string().trim().min(1).max(80) });

collectionRoutes.get('/', async (c) => {
  const result = await asReader(c.get('db'), me(c).id, async (tx) => {
    const list = await tx.select({ id: collections.id, name: collections.name }).from(collections).orderBy(asc(sql`lower(${collections.name})`));
    const links = await tx.select({ collectionId: collectionBooks.collectionId, bookId: collectionBooks.bookId }).from(collectionBooks);
    return list.map((col) => ({ ...col, bookIds: links.filter((l) => l.collectionId === col.id).map((l) => l.bookId) }));
  });
  return c.json({ collections: result });
});

const uniqueName = (err: unknown): never => {
  const e = err as { code?: string; cause?: { code?: string } };
  if (e?.code === '23505' || e?.cause?.code === '23505') fail(409, 'exists', 'You already have a tag with that name.');
  throw err;
};

collectionRoutes.post('/', async (c) => {
  const { name } = await json(c, nameSchema);
  const user = me(c);
  const row = await asReader(c.get('db'), user.id, async (tx) => {
    const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(collections);
    if ((count?.n ?? 0) >= MAX_COLLECTIONS) fail(409, 'too_many', `You can have up to ${MAX_COLLECTIONS} tags.`);
    const [created] = await tx.insert(collections).values({ ownerId: user.id, name }).returning({ id: collections.id, name: collections.name });
    return created!;
  }).catch(uniqueName);
  return c.json({ collection: { ...row, bookIds: [] } }, 201);
});

collectionRoutes.patch('/:id', async (c) => {
  const id = idParam(c);
  const { name } = await json(c, nameSchema);
  const [row] = await asReader(c.get('db'), me(c).id, (tx) => tx.update(collections).set({ name }).where(eq(collections.id, id)).returning({ id: collections.id })).catch(uniqueName);
  if (!row) fail(404, 'not_found', 'Not found.');
  return c.json({ ok: true });
});

collectionRoutes.delete('/:id', async (c) => {
  const id = idParam(c);
  const [row] = await asReader(c.get('db'), me(c).id, (tx) => tx.delete(collections).where(eq(collections.id, id)).returning({ id: collections.id }));
  if (!row) fail(404, 'not_found', 'Not found.');
  return c.json({ ok: true });
});

collectionRoutes.put('/:id/books/:bookId', async (c) => {
  const id = idParam(c);
  const bookId = idParam(c, 'bookId');
  const user = me(c);
  await asReader(c.get('db'), user.id, async (tx) => {
    const [col] = await tx.select({ id: collections.id }).from(collections).where(eq(collections.id, id)).limit(1);
    const [book] = await tx.select({ id: books.id }).from(books).where(eq(books.id, bookId)).limit(1);
    if (!col || !book) fail(404, 'not_found', 'Not found.');
    await tx.insert(collectionBooks).values({ collectionId: id, bookId, ownerId: user.id }).onConflictDoNothing();
  });
  return c.json({ ok: true });
});

collectionRoutes.delete('/:id/books/:bookId', async (c) => {
  const id = idParam(c);
  const bookId = idParam(c, 'bookId');
  await asReader(c.get('db'), me(c).id, (tx) => tx.delete(collectionBooks).where(and(eq(collectionBooks.collectionId, id), eq(collectionBooks.bookId, bookId))));
  return c.json({ ok: true });
});
