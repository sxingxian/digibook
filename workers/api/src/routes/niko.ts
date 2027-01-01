import { annotations, books, readingProgress } from '@digibook/db';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { asReader } from '../db';
import type { Env } from '../env';
import { fail, type AppEnv } from '../http';

/**
 * Superior Niko's question about someone's reading, for a reader who linked it (packages/db/migrations/0006). Look
 * only: the titles they have opened and how far they are, and, for a link made with a code that said so (`everything`),
 * their highlights and notes. Superior Niko keeps those apart from its AI unless the reader says otherwise there. Never
 * the rest of a book's text, or where the files are kept.
 */
type C = Context<AppEnv>;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O, 1/I/L
const HOURLY = 120;
const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

/** Keyed, so the short codes in a leaked database can't be found by trying them all. */
async function codeHash(env: Env, code: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.BETTER_AUTH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(`niko-code:${code}`)));
}
function makeCode(): string {
  let out = '';
  // 248 = 8 × 31, so every character is equally likely.
  while (out.length < 8) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 248 && out.length < 8) out += ALPHABET[b % 31];
  return out;
}

const appOnly = async (c: C, next: () => Promise<void>) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await next();
};

/** From the reader's own account (/me/niko): is it linked, make a code, end the link. */
export const meNikoRoutes = new Hono<AppEnv>();
meNikoRoutes.use('*', appOnly);
meNikoRoutes.get('/', async (c) => {
  const [row] = await c.get('db').execute(sql`select 1 as x from niko_links where user_id = ${c.get('me')!.user.id} and token_hash is not null`);
  return c.json({ linked: Boolean(row) });
});
meNikoRoutes.post('/', async (c) => {
  const code = makeCode();
  await c.get('db').execute(sql`
    insert into niko_links (user_id, code_hash, code_expires_at) values (${c.get('me')!.user.id}, ${await codeHash(c.env, code)}, now() + interval '10 minutes')
    on conflict (user_id) do update set code_hash = excluded.code_hash, code_expires_at = excluded.code_expires_at`);
  return c.json({ code }, 201); // shown once
});
meNikoRoutes.delete('/', async (c) => {
  await c.get('db').execute(sql`delete from niko_links where user_id = ${c.get('me')!.user.id}`);
  return c.json({ ok: true });
});

/** Superior Niko's server (/niko), with its own token: not a session, and no other route takes it. */
export const nikoRoutes = new Hono<AppEnv>();
nikoRoutes.use('*', appOnly);
nikoRoutes.post('/exchange', async (c) => {
  const body = z.object({ code: z.string().max(40) }).safeParse(await c.req.json().catch(() => null));
  const code = body.success ? body.data.code.toUpperCase().replace(/[^0-9A-Z]/g, '') : '';
  const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  // One statement, so a code can't be used twice. Tries aren't counted: a limit for all would let anyone block everyone,
  // and guessing one of 31^8 codes within its ten minutes is hopeless.
  const [row] = await c.get('db').execute(sql`
    update niko_links set code_hash = null, code_expires_at = null, token_hash = ${await sha256(token)}, linked_at = now(), hour = null, asked = 0, everything = true
    where code_hash = ${await codeHash(c.env, code)} and code_expires_at > now() returning user_id`);
  if (!row) fail(400, 'wrong_code', 'That code is not right, or it has run out.');
  return c.json({ token }, 201);
});
nikoRoutes.post('/ask', async (c) => {
  const { userId, everything } = await holder(c);
  const body = z.object({ ask: z.enum(['reading', 'notes']), name: z.string().max(80).default('') }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) fail(400, 'invalid', 'No such question.');
  if (body.data.ask === 'notes') return c.json(everything ? await notes(c, userId, body.data.name) : OLDER);
  return c.json(await reading(c, userId, body.data.name));
});
nikoRoutes.delete('/', async (c) => {
  await c.get('db').execute(sql`delete from niko_links where user_id = ${(await holder(c)).userId}`);
  return c.json({ ok: true });
});

async function holder(c: C): Promise<{ userId: string; everything: boolean }> {
  const token = /^Bearer ([\w-]{43})$/.exec(c.req.header('Authorization') ?? '')?.[1] ?? fail(401, 'ended', 'This link has ended.');
  const [row] = await c.get('db').execute<{ user_id: string; asked: number; everything: boolean }>(sql`
    update niko_links n set asked = case when n.hour = date_trunc('hour', now()) then n.asked + 1 else 1 end, hour = date_trunc('hour', now())
    from users u where n.token_hash = ${await sha256(token)} and u.id = n.user_id and not u.banned returning n.user_id, n.asked, n.everything`);
  if (!row) fail(401, 'ended', 'This link has ended.');
  if (row.asked > HOURLY) fail(429, 'too_many', 'Too many questions this hour.');
  return { userId: row.user_id, everything: row.everything === true };
}

// ===== The answers =====

const OLDER = { say: 'This link only covers what you’re reading. To let me see your highlights and notes too, end it on digibook’s page here, then link again with a new code from digibook.', rows: [] };

const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const FINISHED = 0.995; // as the Library page has it

async function reading(c: C, userId: string, name: string): Promise<{ say: string; rows: [string, string][]; /** What Superior Niko may offer next, by a name it knows. */ next?: 'library' }> {
  // shortcut: looks at the 200 books opened last; search by title in SQL when someone has opened more.
  const opened = await asReader(c.get('db'), userId, (tx) =>
    tx
      .select({ title: books.title, authors: books.authors, progress: readingProgress.progress })
      .from(readingProgress)
      .innerJoin(books, eq(books.id, readingProgress.bookId))
      .where(and(eq(readingProgress.userId, userId), eq(books.status, 'ready'), gt(readingProgress.progress, 0)))
      .orderBy(desc(readingProgress.updatedAt))
      .limit(200),
  );
  const far = (p: number) => (p >= FINISHED ? 'finished' : `${Math.min(99, Math.round(p * 100))}%`);
  const by = (b: { title: string; authors: string }) => (b.authors ? `${b.title} by ${b.authors}` : b.title);
  const want = plain(name);
  if (want) {
    const b = opened.find((x) => plain(x.title) === want) ?? opened.find((x) => plain(x.title).includes(want));
    if (!b) return { say: `You haven’t opened a book called “${name.trim()}” in digibook.`, rows: [] };
    return { say: b.progress >= FINISHED ? `You’ve finished ${by(b)}.` : `You’re ${far(b.progress)} through ${by(b)}.`, rows: [] };
  }
  const now = opened.filter((b) => b.progress < FINISHED);
  if (!now[0]) return { say: 'You’re not in the middle of a book in digibook.', rows: [], next: 'library' };
  return {
    say: `You’re reading ${by(now[0])}, and you’re ${far(now[0].progress)} through.${now.length > 1 ? ` You have ${now.length} books on the go.` : ''}`,
    rows: now.length > 1 ? now.slice(0, 10).map((b) => [b.title, far(b.progress)]) : [],
  };
}

const short = (s: string) => (s.length > 200 ? `${s.slice(0, 200).trimEnd()}…` : s);
/** The highlights and notes made last, in one book or all of them. */
async function notes(c: C, userId: string, name: string): Promise<{ say: string; rows: [string, string][] }> {
  const want = plain(name);
  const made = await asReader(c.get('db'), userId, (tx) =>
    tx
      .select({ title: books.title, quote: annotations.quote, note: annotations.note, n: sql<number>`count(*) over ()::int` })
      .from(annotations)
      .innerJoin(books, eq(books.id, annotations.bookId))
      .where(and(eq(annotations.userId, userId), eq(annotations.kind, 'highlight'), want ? sql`position(${want} in lower(${books.title})) > 0` : undefined))
      .orderBy(desc(annotations.createdAt))
      .limit(12),
  );
  const last = made[0];
  if (!last) return { say: want ? `You have no highlights in a book called “${name.trim()}”.` : 'You haven’t highlighted anything in digibook yet.', rows: [] };
  const said = (x: typeof last) => [x.quote && `“${short(x.quote)}”`, x.note && `your note: ${short(x.note)}`].filter(Boolean).join('; ') || 'a highlight';
  return {
    say: `Your last highlight is in ${last.title}: ${said(last)}.${last.n > 1 ? ` There are ${last.n} in all.` : ''}`,
    rows: made.length > 1 ? made.map((x) => [x.title, said(x)]) : [],
  };
}
