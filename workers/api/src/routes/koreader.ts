import { createHash } from 'node:crypto';
import { books, koreaderLinks, koreaderProgress, readingProgress } from '@digibook/db';
import { and, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { hashIp } from '../audit';
import { asUser, type Tx } from '../db';
import type { Env } from '../env';
import { fail, type AppEnv } from '../http';
import { limit } from '../limit';
import { moveInClubs } from './clubs';

/**
 * KOReader's progress sync (/koreader), as its built-in plugin speaks it. A reader sets it up in Settings and gets a name
 * and password for it alone: it can read and move the place in a book, and nothing else.
 */
type C = Context<AppEnv>;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** KOReader sends the MD5 of the password. What is kept is keyed, so a leaked table lets no one in. */
async function keyHash(env: Env, username: string, md5: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.BETTER_AUTH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`koreader:${username}:${md5}`)));
}

// Typed on an e-reader's keyboard: small letters and digits that don't look alike.
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
function letters(n: number) {
  let out = '';
  // 248 = 8 × 31, so every character is equally likely.
  while (out.length < n) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && out.length < n) out += ALPHABET[b % 31];
  return out;
}

/** Makes a new name and password. An older pair stops working. */
export async function linkKoreader(c: C) {
  const username = `reader-${letters(6)}`;
  const password = letters(12); // 59 bits
  const hash = await keyHash(c.env, username, createHash('md5').update(password).digest('hex'));
  const values = { username, keyHash: hash, device: null, seenAt: null, createdAt: new Date() };
  await c.get('db').insert(koreaderLinks).values({ userId: c.get('me')!.user.id, ...values }).onConflictDoUpdate({ target: koreaderLinks.userId, set: values });
  return { server: `${c.env.APP_URL}/api/koreader`, username, password };
}

const place = (b: { format: string }, p: { locator: string; xpointer: string | null }) => (b.format === 'pdf' || b.format === 'cbz' ? /^\d+/.exec(p.locator)?.[0] : b.format === 'epub' ? p.xpointer : null) || null;

/** Moves the reader's place to where KOReader is, unless they have read on here since. */
export async function takePlace(tx: Tx, userId: string, book: { id: string; format: string; fileHash: string | null }) {
  if (!book.fileHash) return;
  const [ko] = await tx.select().from(koreaderProgress).where(eq(koreaderProgress.document, book.fileHash)).limit(1);
  if (!ko) return;
  const paged = book.format === 'pdf' || book.format === 'cbz';
  if (paged && !/^\d{1,6}$/.test(ko.progress)) return;
  const values = { locator: paged ? ko.progress : `kor:${ko.progress}`, progress: ko.percentage, xpointer: book.format === 'epub' ? ko.progress : null, device: ko.device || 'KOReader', updatedAt: ko.updatedAt };
  const moved = await tx
    .insert(readingProgress)
    .values({ userId, bookId: book.id, ...values })
    .onConflictDoUpdate({ target: [readingProgress.userId, readingProgress.bookId], set: values, setWhere: sql`${readingProgress.updatedAt} < ${ko.updatedAt.toISOString()}::timestamptz` })
    .returning({ id: readingProgress.bookId });
  if (!moved.length) return;
  await moveInClubs(tx, userId, book.id, ko.percentage);
  if (ko.percentage >= 0.995) await tx.update(books).set({ finishedAt: sql`coalesce(${books.finishedAt}, now())` }).where(eq(books.id, book.id));
  await tx.update(books).set({ readingStatus: null }).where(and(eq(books.id, book.id), eq(books.readingStatus, 'to_read')));
}

export const koreaderRoutes = new Hono<AppEnv>();
koreaderRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await next();
});

/** Who is asking, by the plugin's two headers. */
async function holder(c: C): Promise<string> {
  const username = c.req.header('x-auth-user') ?? '';
  const md5 = (c.req.header('x-auth-key') ?? '').toLowerCase();
  const db = c.get('db');
  if (/^reader-[a-z0-9]{6}$/.test(username) && /^[0-9a-f]{32}$/.test(md5)) {
    const rows = await db.execute<{ user_id: string }>(sql`
      select l.user_id from koreader_links l join users u on u.id = l.user_id
      where l.username = ${username} and l.key_hash = ${await keyHash(c.env, username, md5)} and not coalesce(u.banned, false)`);
    if (rows[0]) return rows[0].user_id;
  }
  await limit(db, `koreader-wrong:${await hashIp(c.env, c.req.header('CF-Connecting-IP') ?? 'none')}`, 30, 600_000);
  return fail(401, 'unauthorized', 'Unauthorized');
}

koreaderRoutes.post('/users/create', () => fail(403, 'registration_closed', 'Set up KOReader in digibook’s settings, then sign in with that name and password.'));
koreaderRoutes.get('/users/auth', async (c) => {
  await holder(c);
  return c.json({ authorized: 'OK' });
});

const DOC = /^[0-9a-f]{32}$/;
koreaderRoutes.put('/syncs/progress', async (c) => {
  const userId = await holder(c);
  const input = z
    .object({ document: z.string().regex(DOC), progress: z.union([z.string(), z.number()]).transform(String).pipe(z.string().min(1).max(1000)), percentage: z.number().min(0).max(1), device: z.string().max(80).catch(''), device_id: z.string().max(80).catch('') })
    .safeParse(await c.req.json().catch(() => null));
  if (!input.success) fail(400, 'invalid', 'Invalid request');
  await limit(c.get('db'), `koreader:${userId}`, 1200, 3600_000);
  const { document, device_id: deviceId, ...rest } = input.data;
  const now = new Date();
  await asUser(c.get('db'), userId, async (tx) => {
    const values = { ...rest, deviceId, updatedAt: now };
    await tx.insert(koreaderProgress).values({ userId, document, ...values }).onConflictDoUpdate({ target: [koreaderProgress.userId, koreaderProgress.document], set: values });
    // Books digibook doesn't have still keep their place between two KOReaders, but not without end.
    await tx.execute(sql`delete from koreader_progress where document in (select document from koreader_progress order by updated_at desc offset 2000)`);
    for (const b of await tx.select({ id: books.id, format: books.format, fileHash: books.fileHash }).from(books).where(and(eq(books.fileHash, document), eq(books.status, 'ready')))) await takePlace(tx, userId, b);
  });
  await c.get('db').update(koreaderLinks).set({ seenAt: now, device: rest.device || null }).where(eq(koreaderLinks.userId, userId));
  return c.json({ document, timestamp: Math.floor(now.getTime() / 1000) });
});

koreaderRoutes.get('/syncs/progress/:document', async (c) => {
  const userId = await holder(c);
  const document = c.req.param('document');
  if (!DOC.test(document)) return c.json({});
  await limit(c.get('db'), `koreader:${userId}`, 1200, 3600_000);
  const { ko, here } = await asUser(c.get('db'), userId, async (tx) => {
    const [ko] = await tx.select().from(koreaderProgress).where(eq(koreaderProgress.document, document)).limit(1);
    const [here] = await tx
      .select({ format: books.format, locator: readingProgress.locator, xpointer: readingProgress.xpointer, progress: readingProgress.progress, device: readingProgress.device, at: readingProgress.updatedAt })
      .from(books)
      .innerJoin(readingProgress, eq(readingProgress.bookId, books.id))
      .where(and(eq(books.fileHash, document), eq(books.status, 'ready')))
      .orderBy(sql`${readingProgress.updatedAt} desc`)
      .limit(1);
    return { ko, here };
  });
  const at = here && (!ko || here.at > ko.updatedAt) ? place(here, here) : null;
  const answer = at
    ? { progress: at, percentage: here!.progress, device: here!.device ?? 'digibook', device_id: 'digibook', when: here!.at }
    : ko
      ? { progress: ko.progress, percentage: ko.percentage, device: ko.device, device_id: ko.deviceId, when: ko.updatedAt }
      : null;
  if (!answer) return c.json({});
  const { when, ...rest } = answer;
  return c.json({ document, ...rest, timestamp: Math.floor(when.getTime() / 1000) });
});
