import { catalogues } from '@digibook/db';
import { asc, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { openSecret, sealSecret } from '../crypto';
import { asUser } from '../db';
import { fail, type AppEnv } from '../http';
import { limit } from '../limit';
import { getPublic, OutboundError, publicUrl, readUpTo } from '../outbound';
import { MAX_BOOK_BYTES } from './books';

/**
 * OPDS catalogues (/catalogues): Calibre, Kavita, Project Gutenberg and the like. The app may only talk to digibook
 * (its content policy), so pages, covers and files come through here. The app reads the answers; nothing is kept.
 */
type C = Context<AppEnv>;
const MAX = 10;
const FEED = 3_000_000;
const COVER = 2_000_000;
const me = (c: C) => c.get('me')!.user;

export const catalogueRoutes = new Hono<AppEnv>();
catalogueRoutes.use('*', async (c, next) => {
  if (c.get('surface') !== 'app') fail(404, 'not_found', 'Not found.');
  await next();
});

const basic = (user: string, pass: string) => `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${pass}`)))}`;
const looksLikeFeed = (text: string) => /<feed[\s>]/.test(text.slice(0, 5000)) || (/^\s*\{/.test(text) && /"(publications|navigation|groups)"/.test(text));

async function ask(url: URL, auth: { origin: string; header: string } | null, accept: string) {
  try {
    const got = await getPublic(url, { accept, auth });
    if (got.res.ok) return got;
    void got.res.body?.cancel();
    const { status } = got.res;
    if (status === 401) fail(400, 'catalogue_login', /digest/i.test(got.res.headers.get('WWW-Authenticate') ?? '') ? 'This server asks for a kind of sign-in we don’t support. In Calibre, set the authentication mode to "basic".' : 'The catalogue didn’t accept that name and password.');
    fail(400, 'catalogue_refused', status === 404 ? 'There is nothing at that address.' : `The catalogue answered with an error (${status}).`);
  } catch (err) {
    if (err instanceof OutboundError) fail(400, 'catalogue_unreachable', err.message);
    throw err;
  }
}

async function feed(url: URL, auth: { origin: string; header: string } | null) {
  const got = await ask(url, auth, 'application/atom+xml, application/opds+json, application/opensearchdescription+xml, application/xml;q=0.9, */*;q=0.5');
  const bytes = await readUpTo(got.res, FEED);
  if (!bytes) fail(400, 'too_large', 'That page of the catalogue is too large.');
  return { url: got.url.href, body: new TextDecoder().decode(bytes) };
}

catalogueRoutes.get('/', async (c) => {
  const rows = await asUser(c.get('db'), me(c).id, (tx) => tx.select({ id: catalogues.id, name: catalogues.name, url: catalogues.url }).from(catalogues).orderBy(asc(catalogues.createdAt)));
  return c.json({ catalogues: rows });
});

catalogueRoutes.post('/', async (c) => {
  const input = z
    .object({ name: z.string().trim().min(1).max(80), url: z.string().trim().min(4).max(500), username: z.string().trim().max(200).default(''), password: z.string().max(200).default('') })
    .safeParse(await c.req.json().catch(() => null));
  if (!input.success) fail(400, 'invalid', 'Check the fields and try again.');
  const { name, username, password } = input.data;
  const url = publicUrl(/^[a-z]+:\/\//i.test(input.data.url) ? input.data.url : `https://${input.data.url}`);
  if (!url) fail(400, 'invalid_address', 'Use a public https:// address. A server at home needs a tunnel or a domain with https.');
  const user = me(c);
  const db = c.get('db');
  await limit(db, `catalogue-add:${user.id}`, 20, 3600_000);
  const got = await feed(url, username ? { origin: url.origin, header: basic(username, password) } : null);
  if (!looksLikeFeed(got.body)) fail(400, 'not_opds', 'That address answers, but not with an OPDS catalogue. In Calibre it ends in /opds.');
  const id = crypto.randomUUID();
  await asUser(db, user.id, async (tx) => {
    const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(catalogues);
    if (n!.n >= MAX) fail(409, 'too_many', `You can add up to ${MAX} catalogues.`);
    await tx.insert(catalogues).values({ id, userId: user.id, name, url: url.href, username: username || null, secretEnc: username ? await sealSecret(c.env, `catalogue:${id}`, password) : null });
  });
  return c.json({ id }, 201);
});

catalogueRoutes.delete('/:id', async (c) => {
  const id = z.uuid().safeParse(c.req.param('id')).data ?? fail(404, 'not_found', 'Not found.');
  await asUser(c.get('db'), me(c).id, (tx) => tx.delete(catalogues).where(eq(catalogues.id, id)));
  return c.json({ ok: true });
});

/** The catalogue and the address asked for. Without one, its first page. */
async function target(c: C) {
  const id = z.uuid().safeParse(c.req.param('id')).data ?? fail(404, 'not_found', 'Not found.');
  const user = me(c);
  const [cat] = await asUser(c.get('db'), user.id, (tx) => tx.select().from(catalogues).where(eq(catalogues.id, id)).limit(1));
  if (!cat) fail(404, 'not_found', 'That catalogue is not connected.');
  await limit(c.get('db'), `catalogue:${user.id}`, 2000, 3600_000);
  const url = publicUrl(c.req.query('href') || cat.url, cat.url) ?? fail(400, 'invalid_address', 'That link in the catalogue can’t be used.');
  const auth = cat.username && cat.secretEnc ? { origin: new URL(cat.url).origin, header: basic(cat.username, await openSecret(c.env, `catalogue:${id}`, cat.secretEnc)) } : null;
  return { cat, url, auth };
}

catalogueRoutes.get('/:id/page', async (c) => {
  const { cat, url, auth } = await target(c);
  c.header('Cache-Control', 'no-store');
  return c.json({ name: cat.name, ...(await feed(url, auth)) });
});

const PICTURES: [string, (b: Uint8Array) => boolean][] = [
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8],
  ['image/png', (b) => b[0] === 0x89 && b[1] === 0x50],
  ['image/gif', (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46],
  ['image/webp', (b) => b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45],
];
catalogueRoutes.get('/:id/cover', async (c) => {
  const { url, auth } = await target(c);
  const bytes = await readUpTo((await ask(url, auth, 'image/*')).res, COVER);
  // By what it is, not by what it says it is: never SVG or a page.
  const type = bytes && PICTURES.find(([, is]) => is(bytes))?.[0];
  if (!bytes || !type) fail(404, 'not_found', 'No cover.');
  return new Response(bytes, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' } });
});

/** A book file, straight through. The app checks it like any other file, then encrypts and stores it. */
catalogueRoutes.get('/:id/file', async (c) => {
  const { url, auth } = await target(c);
  const { res } = await ask(url, auth, '*/*');
  const size = Number(res.headers.get('Content-Length')) || 0;
  if (size > MAX_BOOK_BYTES || /text\/html/i.test(res.headers.get('Content-Type') ?? '')) {
    void res.body?.cancel();
    fail(400, 'not_a_book', size > MAX_BOOK_BYTES ? 'This book is too large for digibook.' : 'The catalogue sent a web page instead of the book. It may need a purchase or a loan first.');
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment', 'Cache-Control': 'no-store' };
  if (size && !res.headers.get('Content-Encoding')) headers['Content-Length'] = String(size);
  return new Response(res.body, { headers });
});
