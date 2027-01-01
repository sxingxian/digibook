import { books, readingDays } from '@digibook/db';
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { asReader, asUser } from '../db';
import { fail, type AppEnv } from '../http';

/** Time spent reading (/reading-time). The app counts it and sends a few seconds at a time; only days and totals are kept. */
export const timeRoutes = new Hono<AppEnv>();
timeRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await next();
});

const DAY = 86400_000;
/** How much of the past is shown, and accepted from a device that was offline. */
const DAYS = 400;
const entry = z.object({
  bookId: z.uuid(),
  // The reader's own date, which can be a day ahead of UTC or behind it.
  day: z.iso.date().refine((d) => Math.abs(Date.parse(d) - Date.now()) < DAYS * DAY && Date.parse(d) < Date.now() + 2 * DAY),
  seconds: z.number().int().min(1).max(86400),
});

timeRoutes.post('/', async (c) => {
  const input = z.object({ entries: z.array(entry).min(1).max(100) }).safeParse(await c.req.json().catch(() => null));
  if (!input.success) fail(400, 'invalid', 'Check the fields and try again.');
  const userId = c.get('me')!.user.id;
  await asReader(c.get('db'), userId, async (tx) => {
    const ids = [...new Set(input.data.entries.map((e) => e.bookId))];
    const mine = new Set((await tx.select({ id: books.id }).from(books).where(inArray(books.id, ids))).map((b) => b.id));
    for (const e of input.data.entries) {
      if (!mine.has(e.bookId)) continue; // Deleted since.
      await tx
        .insert(readingDays)
        .values({ userId, ...e })
        .onConflictDoUpdate({ target: [readingDays.userId, readingDays.day, readingDays.bookId], set: { seconds: sql`least(86400, ${readingDays.seconds} + ${e.seconds})` } });
    }
  });
  return c.json({ ok: true });
});

/** One book's total, or every day of the last year or so with this year's finished books. */
timeRoutes.get('/', async (c) => {
  const book = z.uuid().safeParse(c.req.query('book')).data;
  const userId = c.get('me')!.user.id;
  c.header('Cache-Control', 'no-store');
  if (book) {
    const [row] = await asUser(c.get('db'), userId, (tx) => tx.select({ seconds: sql<number>`coalesce(sum(${readingDays.seconds}), 0)::int`, days: sql<number>`count(*)::int` }).from(readingDays).where(eq(readingDays.bookId, book)));
    return c.json(row!);
  }
  const from = new Date(Date.now() - DAYS * DAY).toISOString().slice(0, 10);
  const year = z.coerce.number().int().min(2000).max(3000).safeParse(c.req.query('year')).data ?? new Date().getUTCFullYear();
  return c.json(
    await asUser(c.get('db'), userId, async (tx) => {
      const days = await tx.select({ day: readingDays.day, seconds: sql<number>`sum(${readingDays.seconds})::int` }).from(readingDays).where(gte(readingDays.day, from)).groupBy(readingDays.day).orderBy(readingDays.day);
      const [done] = await tx.select({ n: sql<number>`count(*)::int` }).from(books).where(and(gte(books.finishedAt, new Date(Date.UTC(year, 0, 1))), lt(books.finishedAt, new Date(Date.UTC(year + 1, 0, 1)))));
      return { days, finished: done!.n };
    }),
  );
});

timeRoutes.delete('/', async (c) => {
  const userId = c.get('me')!.user.id;
  await asUser(c.get('db'), userId, (tx) => tx.delete(readingDays).where(eq(readingDays.userId, userId)));
  return c.json({ ok: true });
});
