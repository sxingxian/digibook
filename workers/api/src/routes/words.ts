import { books, savedWords } from '@digibook/db';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createEmptyCard, fsrs, Rating, type Card } from 'ts-fsrs';
import { z } from 'zod';
import { asReader } from '../db';
import { needFeature } from '../features';
import { fail, type AppEnv } from '../http';

/** Saved words (/words) and their daily review. FSRS decides when each one comes back, in whole days. */
export const wordRoutes = new Hono<AppEnv>();
wordRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await needFeature(c, 'words');
  await next();
});

const MAX_WORDS = 5000;
const DAY = 86400_000;
const scheduler = fsrs({ enable_short_term: false, enable_fuzz: true });
const columns = { id: savedWords.id, word: savedWords.word, meaning: savedWords.meaning, sentence: savedWords.sentence, language: savedWords.language, bookId: savedWords.bookId, title: books.title, due: savedWords.due, createdAt: savedWords.createdAt };

wordRoutes.get('/', async (c) => {
  c.header('Cache-Control', 'no-store');
  const rows = await asReader(c.get('db'), c.get('me')!.user.id, (tx) => tx.select(columns).from(savedWords).leftJoin(books, eq(books.id, savedWords.bookId)).orderBy(asc(savedWords.due), desc(savedWords.createdAt)).limit(MAX_WORDS));
  return c.json({ words: rows });
});

/** Saving a word that is there already changes nothing: its place in the review is worth more than a second sentence. */
wordRoutes.post('/', async (c) => {
  const text = (max: number) => z.string().trim().max(max);
  const input = z
    .object({ bookId: z.uuid(), word: text(120).min(1), meaning: text(600).default(''), sentence: text(700).default(''), language: z.string().max(35).nullable().default(null) })
    .safeParse(await c.req.json().catch(() => null));
  if (!input.success) fail(400, 'invalid', 'Pick a single word or a short phrase to save.');
  const userId = c.get('me')!.user.id;
  await asReader(c.get('db'), userId, async (tx) => {
    const [book] = await tx.select({ id: books.id }).from(books).where(and(eq(books.id, input.data.bookId), eq(books.status, 'ready'))).limit(1);
    if (!book) fail(404, 'not_found', 'That book is not in your library.');
    const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(savedWords);
    if ((count?.n ?? 0) >= MAX_WORDS) fail(409, 'too_many', `You can keep ${MAX_WORDS} words. Delete some you know well first.`);
    await tx.insert(savedWords).values({ userId, ...input.data }).onConflictDoNothing();
  });
  return c.json({ ok: true }, 201);
});

const idOf = (v: string | undefined) => z.uuid().safeParse(v).data ?? fail(404, 'not_found', 'Not found.');

wordRoutes.post('/:id/review', async (c) => {
  const id = idOf(c.req.param('id'));
  const input = z.object({ knew: z.boolean() }).safeParse(await c.req.json().catch(() => null));
  if (!input.success) fail(400, 'invalid', 'Check the fields and try again.');
  const now = new Date();
  const due = await asReader(c.get('db'), c.get('me')!.user.id, async (tx) => {
    const [row] = await tx.select({ due: savedWords.due, card: savedWords.card }).from(savedWords).where(eq(savedWords.id, id)).for('update').limit(1);
    if (!row) fail(404, 'not_found', 'This word is no longer saved.');
    // Answered on another device already. A word due later today counts as due, wherever the reader's midnight is.
    if (row!.due.getTime() > now.getTime() + DAY) return row!.due;
    const { card } = scheduler.next((row!.card as Card | null) ?? createEmptyCard(now), now, input.data.knew ? Rating.Good : Rating.Again);
    await tx.update(savedWords).set({ due: card.due, card }).where(eq(savedWords.id, id));
    return card.due;
  });
  return c.json({ due });
});

wordRoutes.delete('/:id', async (c) => {
  const id = idOf(c.req.param('id'));
  await asReader(c.get('db'), c.get('me')!.user.id, (tx) => tx.delete(savedWords).where(eq(savedWords.id, id)));
  return c.json({ ok: true });
});
