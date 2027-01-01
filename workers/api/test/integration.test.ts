// End-to-end checks of sign-up, sign-in and the admin gates against a real PostgreSQL.
// Runs when TEST_DATABASE_URL is set (pnpm db:test sets it after migrating a throwaway database).
import { createHash } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import { daily } from '../src/jobs';
import type { Env } from '../src/env';
import { memoryBucket } from './memory-bucket';

const url = process.env.TEST_DATABASE_URL;
const APP = 'https://digibookapp.test';
const ADMIN = 'https://digibook.test/admin';

const env: Env = {
  HYPERDRIVE: { connectionString: url ?? '' } as Hyperdrive,
  BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-123',
  IP_HASH_SALT: 'salt',
  RESEND_API_KEY: 're_test',
  EMAIL_FROM: 'digibook <noreply@test>',
  APP_URL: APP,
  ADMIN_URL: ADMIN,
  OWNER_EMAIL: 'owner@example.com',
  FILE_KEY_SECRET: 'test-file-key-secret',
  BOOKS: memoryBucket(),
};

const pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

let mail: { to: string; subject: string; html: string }[] = [];
const stripeCalls: string[] = [];
interface Out {
  url: string;
  method: string;
  headers: Headers;
  body: any;
}
const outside: Out[] = [];
let answer: (o: Out) => Response = () => new Response('{}');
const wikiCalls: [string, Headers][] = [];
const href = (i: RequestInfo) => (typeof i === 'string' ? i : i.url);
let ipCounter = 0;
const realFetch = globalThis.fetch;

function call(surface: 'app' | 'admin' | 'landing', path: string, init: RequestInit & { cookie?: string; access?: string; ip?: string } = {}) {
  const origin = new URL(surface === 'admin' ? ADMIN : APP).origin;
  const headers = new Headers(init.headers);
  headers.set('X-Digibook-Surface', surface);
  headers.set('Origin', origin);
  headers.set('CF-Connecting-IP', init.ip ?? '203.0.113.7');
  if (init.cookie) headers.set('Cookie', init.cookie);
  if (init.access) headers.set('X-Digibook-Access-Email', init.access);
  if (init.body) headers.set('Content-Type', 'application/json');
  return app.fetch(new Request(origin + path, { ...init, headers }), env, ctx);
}

const authPath = (surface: 'app' | 'admin', p: string) => `${surface === 'admin' ? '/admin' : ''}/api/auth${p}`;

/** Asks for a sign-in code and returns it, or null when no email went out. */
async function requestCode(surface: 'app' | 'admin', email: string, access?: string, ip = `198.51.100.${++ipCounter}`) {
  mail = [];
  const res = await call(surface, authPath(surface, '/email-otp/send-verification-otp'), { method: 'POST', body: JSON.stringify({ email, type: 'sign-in' }), access, ip });
  return { status: res.status, code: /^(\d{6}) is your digibook/.exec(mail[0]?.subject ?? '')?.[1] ?? null };
}

async function enterCode(surface: 'app' | 'admin', email: string, otp: string, access?: string, ip = `198.51.100.${++ipCounter}`) {
  return call(surface, authPath(surface, '/sign-in/email-otp'), { method: 'POST', body: JSON.stringify({ email, otp }), access, ip });
}

/** Asks for a code, enters it, and returns the session cookie. */
async function signIn(surface: 'app' | 'admin', email: string, access?: string): Promise<{ status: number; cookie: string; setCookie?: string; error?: string }> {
  // Each test signs in many times; the per-address code limit has its own test.
  await sqlClient!`delete from rate_limits where key like 'otp:%'`;
  const sent = await requestCode(surface, email, access);
  if (sent.status !== 200 || !sent.code) return { status: sent.status, cookie: '' };
  const res = await enterCode(surface, email, sent.code, access);
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const error = res.ok ? undefined : ((await res.json()) as { message?: string }).message;
  return { status: res.status, cookie, setCookie: res.headers.getSetCookie().join('\n'), error };
}

let sqlClient: ReturnType<typeof postgres> | null = null;

describe.skipIf(!url)('API against PostgreSQL', () => {
  const sql = postgres(url ?? 'postgres://x', { max: 1, onnotice: () => {} });
  sqlClient = sql;

  beforeAll(() => {
    vi.stubGlobal('fetch', async (input: RequestInfo, init?: RequestInit) => {
      const u = typeof input === 'string' ? input : input.url;
      if (u.startsWith('https://api.stripe.com/')) {
        stripeCalls.push(`${init?.method} ${u.slice(26)}`);
        return Response.json({ id: 'x' });
      }
      if (u.startsWith('https://api.resend.com/')) {
        const b = JSON.parse(String(init?.body));
        mail.push({ to: b.to[0], subject: b.subject, html: b.html });
        return new Response('{}');
      }
      if (href(input).includes('wiktionary.org')) {
        wikiCalls.push([href(input), new Headers(init?.headers)]);
        return href(input).endsWith('/darkling') ? Response.json({ en: [{ partOfSpeech: 'Adjective', language: 'English', definitions: [{ definition: '<b>Growing</b> dark' }] }] }) : new Response('{}', { status: 404 });
      }
      if (/^https:\/\/(ai\.midnightpoetry\.studio|api\.openai\.com|api\.anthropic\.com|southeastasia\.tts\.speech\.microsoft\.com|readwise\.io|api\.cognitive\.microsofttranslator\.com|api\.notion\.com|books\.example\.org|cdn\.example\.net)\//.test(href(input))) {
        outside.push({ url: href(input), method: init?.method ?? 'GET', headers: new Headers(init?.headers), body: init?.body ? (String(init.body).startsWith('<') ? init.body : JSON.parse(String(init.body))) : null });
        return answer(outside.at(-1)!);
      }
      return realFetch(input, init);
    });
  });
  afterAll(async () => {
    await Promise.allSettled(pending);
    await sql.end();
    vi.unstubAllGlobals();
  });

  it('refuses requests without a surface', async () => {
    const res = await app.fetch(new Request(APP + '/api/plans'), env, ctx);
    expect(res.status).toBe(404);
  });

  it('keeps each site on its own prefix', async () => {
    expect((await call('admin', '/api/plans')).status).toBe(404);
    expect((await call('app', '/admin/api/plans')).status).toBe(404);
    expect((await call('landing', '/admin/api/plans')).status).toBe(404);
  });

  it('serves public plans', async () => {
    const res = await call('landing', '/api/plans');
    const body = (await res.json()) as { plans: { code: string }[] };
    expect(body.plans.map((p) => p.code)).toEqual(['free', 'plus', 'plus']);
  });

  it('keeps invite-only sign-up closed to strangers', async () => {
    const r = await signIn('app', 'stranger@example.com');
    expect(r.cookie).not.toContain('session_token');
    expect(r.status).toBe(403);
    expect(r.error).toContain('invite only');
    const { n } = (await sql<{ n: number }[]>`select count(*)::int as n from users where email = 'stranger@example.com'`)[0]!;
    expect(n).toBe(0);
  });

  let owner = '';
  it('lets the owner email sign up and makes it the owner', async () => {
    const r = await signIn('app', 'owner@example.com');
    expect(r.cookie).toContain('digibook.session_token');
    owner = r.cookie;
    const me = await call('app', '/api/me', { cookie: owner });
    expect(((await me.json()) as { user: { role: string } }).user.role).toBe('owner');
    const prefs = (readingPrefs: unknown) => call('app', '/api/me', { method: 'PATCH', cookie: owner, body: JSON.stringify({ readingPrefs }) });
    expect((await prefs({ theme: 'cover', coverColor: false })).status).toBe(200);
    expect((await prefs({ theme: 'plaid' })).status).toBe(400);
    const [ev] = await sql`select action from audit_events where action = 'auth.sign_in'`;
    expect(ev).toBeTruthy();
  });

  it('lets a reader link Superior Niko, which hears what they are reading and, with a new code, their highlights', async () => {
    const mine = (method: string) => call('app', '/api/me/niko', { method, cookie: owner, ...(method === 'POST' ? { body: '{}' } : {}) });
    const server = (path: string, token: string | null, body?: unknown, method = 'POST') =>
      call('app', `/api/niko${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, ...(body ? { body: JSON.stringify(body) } : {}) });
    const ask = async (token: string, name?: string) => (await server('/ask', token, { ask: 'reading', name, tz: -480 })).json();
    expect((await call('app', '/api/me/niko', { method: 'POST', body: '{}' })).status).toBe(401);

    const { code } = (await (await mine('POST')).json()) as { code: string };
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    const typed = { code: `${code.slice(0, 4)}-${code.slice(4)}`.toLowerCase() };
    const { token } = (await (await server('/exchange', null, typed)).json()) as { token: string };
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(JSON.stringify(await sql`select * from niko_links`)).not.toMatch(new RegExp(`${code}|${token}`));
    expect((await server('/exchange', null, typed)).status).toBe(400); // once
    const second = (await (await mine('POST')).json()) as { code: string };
    await sql`update niko_links set code_expires_at = now() - interval '1 second'`;
    expect((await server('/exchange', null, second)).status).toBe(400); // ten minutes
    expect(await (await mine('GET')).json()).toEqual({ linked: true });

    expect(await ask(token)).toEqual({ say: 'You’re not in the middle of a book in digibook.', rows: [], next: 'library' });
    const [me] = await sql<{ id: string }[]>`select id from users where email = 'owner@example.com'`;
    await sql.begin(async (tx) => {
      await tx`select set_config('app.user_id', ${me!.id}, true)`;
      for (const [title, authors, progress, ago] of [['Dune', 'Frank Herbert', 0.42, 1], ['Emma', '', 0.1, 2], ['Kim', 'Rudyard Kipling', 1, 3], ['Unopened', '', null, 4]] as const) {
        const [b] = await tx<{ id: string }[]>`insert into books (owner_id, source_id, object_key, format, title, authors, size_bytes, chunk_size, dek_wrapped, nonce, status)
          select ${me!.id}, id, 'secret/key', 'epub', ${title}, ${authors}, 1, 8388608, '\\x00', '\\x000000000000000000000000', 'ready' from storage_sources where owner_id is null returning id`;
        if (progress !== null) await tx`insert into reading_progress (user_id, book_id, locator, progress, updated_at) values (${me!.id}, ${b!.id}, 'secret-place', ${progress}, now() - make_interval(hours => ${ago}))`;
      }
    });
    const all = { say: 'You’re reading Dune by Frank Herbert, and you’re 42% through. You have 2 books on the go.', rows: [['Dune', '42%'], ['Emma', '10%']] };
    expect(await ask(token)).toEqual(all);
    expect(await ask(token, ' emma ')).toEqual({ say: 'You’re 10% through Emma.', rows: [] });
    expect(await ask(token, 'Kim')).toEqual({ say: 'You’ve finished Kim by Rudyard Kipling.', rows: [] });
    expect(await ask(token, 'Ulysses')).toEqual({ say: 'You haven’t opened a book called “Ulysses” in digibook.', rows: [] });

    const asks = async (name?: string) => (await server('/ask', token, { ask: 'notes', name })).json();
    expect(await asks()).toEqual({ say: 'You haven’t highlighted anything in digibook yet.', rows: [] });
    await sql.begin(async (tx) => {
      await tx`select set_config('app.user_id', ${me!.id}, true)`;
      for (const [title, quote, note, ago] of [['Dune', 'Fear is the mind-killer', 'Say this before the exam', 1], ['Emma', 'Handsome, clever', '', 2]] as const)
        await tx`insert into annotations (user_id, book_id, kind, locator, quote, note, created_at) select ${me!.id}, id, 'highlight', 'secret-place', ${quote}, ${note}, now() - make_interval(hours => ${ago}) from books where title = ${title}`;
    });
    expect(await asks()).toMatchObject({ say: 'Your last highlight is in Dune: “Fear is the mind-killer”; your note: Say this before the exam. There are 2 in all.', rows: [['Dune', expect.any(String)], ['Emma', '“Handsome, clever”']] });
    expect(await asks('EMMA')).toEqual({ say: 'Your last highlight is in Emma: “Handsome, clever”.', rows: [] });
    expect(JSON.stringify([await asks(), await ask(token)])).not.toContain('secret');
    await sql`update niko_links set everything = false`; // as links from before are
    expect(await asks()).toMatchObject({ say: expect.stringContaining('new code'), rows: [] });
    expect(await ask(token)).toEqual(all);

    const status = async (t: string | null) => (await server('/ask', t, { ask: 'reading' })).status;
    expect([await status(null), await status('x'.repeat(43)), await status('short')]).toEqual([401, 401, 401]);
    expect((await server('/ask', token, { ask: 'delete' })).status).toBe(400);
    expect((await call('app', '/api/books', { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401); // it opens nothing else
    expect((await call('landing', '/api/niko/ask', { method: 'POST', body: '{"ask":"reading"}', headers: { Authorization: `Bearer ${token}` } })).status).toBe(404);
    await sql`update niko_links set asked = 120, hour = date_trunc('hour', now())`;
    expect(await status(token)).toBe(429);
    await sql`update niko_links set hour = now() - interval '1 hour'`;
    await sql`update users set banned = true where id = ${me!.id}`;
    expect(await status(token)).toBe(401);
    await sql`update users set banned = false where id = ${me!.id}`;
    expect(await status(token)).toBe(200);
    expect((await server('', token, undefined, 'DELETE')).status).toBe(200);
    expect(await status(token)).toBe(401);

    await sql.begin(async (tx) => {
      await tx`select set_config('app.user_id', ${me!.id}, true)`;
      await tx`delete from books`;
    });
  });

  it('does not accept an app session on the admin site', async () => {
    const res = await call('admin', '/admin/api/admin/overview', { cookie: owner.replace('digibook.', 'digibook-admin.'), access: 'owner@example.com' });
    expect(res.status).toBe(401);
  });

  it('refuses an admin sign-in without the matching Access identity', async () => {
    expect((await signIn('admin', 'owner@example.com')).cookie).not.toContain('session_token');
    expect((await signIn('admin', 'owner@example.com', 'someone@else.com')).cookie).not.toContain('session_token');
  });

  let admin = '';
  it('signs the owner in to the admin site and runs admin calls', async () => {
    const r = await signIn('admin', 'owner@example.com', 'owner@example.com');
    expect(r.cookie).toContain('digibook-admin.session_token');
    expect(r.setCookie).toMatch(/digibook-admin\.session_token=[^;]+;.*Path=\/admin(;|$)/i);
    admin = r.cookie;
    const ov = await call('admin', '/admin/api/admin/overview', { cookie: admin, access: 'owner@example.com' });
    expect(ov.status, await ov.clone().text()).toBe(200);
    // Same cookie, different Access identity: refused.
    const wrong = await call('admin', '/admin/api/admin/overview', { cookie: admin, access: 'x@example.com' });
    expect(wrong.status).toBe(403);
  });

  it('invites a reader, who can then sign up once', async () => {
    mail = [];
    const inv = await call('admin', '/admin/api/admin/invites', { method: 'POST', body: JSON.stringify({ email: 'Pal@Example.com' }), cookie: admin, access: 'owner@example.com' });
    expect(inv.status).toBe(200);
    expect(mail[0]?.to).toBe('pal@example.com');
    const r = await signIn('app', 'pal@example.com');
    expect(r.cookie).toContain('digibook.session_token');
    const [row] = await sql`select used_at from invites where email = 'pal@example.com'`;
    expect(row!.used_at).not.toBeNull();
  });

  it('suspends a reader and ends their sessions', async () => {
    const { id } = (await sql<{ id: string }[]>`select id from users where email = 'pal@example.com'`)[0]!;
    const res = await call('admin', `/admin/api/admin/users/${id}/suspend`, { method: 'POST', body: JSON.stringify({ reason: 'Testing' }), cookie: admin, access: 'owner@example.com' });
    expect(res.status).toBe(200);
    const { n } = (await sql<{ n: number }[]>`select count(*)::int as n from sessions where user_id = ${id}`)[0]!;
    expect(n).toBe(0);
    expect((await signIn('app', 'pal@example.com')).cookie).not.toContain('session_token');
  });

  it('changes the sign-up mode and records it', async () => {
    const res = await call('admin', '/admin/api/admin/settings', { method: 'PUT', body: JSON.stringify({ signupMode: 'open', allowedDomains: 'example.com' }), cookie: admin, access: 'owner@example.com' });
    expect(res.status).toBe(200);
    expect((await signIn('app', 'new@example.com')).cookie).toContain('session_token');
    expect((await signIn('app', 'new@other.org')).cookie).not.toContain('session_token');
    const log = await call('admin', '/admin/api/admin/audit?kind=admin', { cookie: admin, access: 'owner@example.com' });
    const actions = ((await log.json()) as { events: { action: string }[] }).events.map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['settings.signup', 'user.suspend', 'invite.create']));
  });

  it('edits the pricing page words, checks them, logs them and serves only those', async () => {
    const put = (copy: unknown) => call('admin', '/admin/api/admin/plans/copy', { method: 'PUT', body: JSON.stringify({ copy }), cookie: admin, access: 'owner@example.com' });
    const pub = async () => ((await (await call('landing', '/api/plans')).json()) as { copy: { heading: string; free: Record<string, unknown> } }).copy;
    expect((await pub()).heading).toBe('Free with your storage. Plus with ours.');
    const base = (await pub()) as unknown as Record<string, unknown>;
    expect((await put({ ...base, heading: '<b>hi</b>' })).status).toBe(400);
    expect((await call('landing', '/api/admin/plans/copy', { method: 'PUT', body: JSON.stringify({ copy: base }) })).status).toBe(404);
    expect((await put({ ...base, heading: '  Read anywhere.  ', extra: 'x' })).status).toBe(200);
    const now = await pub();
    expect(now.heading).toBe('Read anywhere.');
    expect('extra' in now).toBe(false);
    const log = await call('admin', '/admin/api/admin/audit?kind=admin', { cookie: admin, access: 'owner@example.com' });
    expect(((await log.json()) as { events: { action: string }[] }).events.map((e) => e.action)).toContain('pricing.copy');
    expect((await put(null)).status).toBe(200);
    expect((await pub()).heading).toBe('Free with your storage. Plus with ours.');
  });

  it('limits sign-in codes per address and per network', async () => {
    await sql`delete from rate_limits where key like 'otp:%'`;
    const perAddress = [];
    for (let i = 0; i < 4; i++) perAddress.push((await requestCode('app', 'limit@example.com')).status);
    expect(perAddress).toEqual([200, 200, 200, 429]);
    const perNetwork = [];
    for (let i = 0; i < 6; i++) perNetwork.push((await requestCode('app', `net${i}@example.com`, undefined, '192.0.2.99')).status);
    expect(perNetwork.slice(0, 5).every((c) => c === 200)).toBe(true);
    expect(perNetwork.at(-1)).toBe(429);
  });

  it('locks a code after 3 wrong tries and stores it hashed', async () => {
    await sql`delete from rate_limits where key like 'otp:%'`;
    const { code } = await requestCode('app', 'new@example.com');
    expect(code).toMatch(/^\d{6}$/);
    const [row] = await sql<{ value: string }[]>`select value from verifications where identifier like '%new@example.com'`;
    expect(row!.value).not.toContain(code!);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 3; i++) expect((await enterCode('app', 'new@example.com', wrong)).status).toBe(400);
    const res = await enterCode('app', 'new@example.com', code!);
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie().join()).not.toContain('session_token');
  });

  it('uses a code once', async () => {
    await sql`delete from rate_limits where key like 'otp:%'`;
    const { code } = await requestCode('app', 'new@example.com');
    expect((await enterCode('app', 'new@example.com', code!)).status).toBe(200);
    expect((await enterCode('app', 'new@example.com', code!)).status).toBe(400);
  });

  it('only sends sign-in codes and keeps the other code routes off', async () => {
    const r = await call('app', authPath('app', '/email-otp/send-verification-otp'), { method: 'POST', body: JSON.stringify({ email: 'new@example.com', type: 'forget-password' }) });
    expect(r.status).toBe(400);
    const reset = await call('app', authPath('app', '/email-otp/reset-password'), { method: 'POST', body: JSON.stringify({ email: 'new@example.com', otp: '123456', password: 'x'.repeat(12) }) });
    expect(reset.status).toBe(404);
    expect((await call('app', authPath('app', '/sign-in/magic-link'), { method: 'POST', body: JSON.stringify({ email: 'new@example.com' }) })).status).toBe(404);
  });

  it('gives the same reply for unknown admin addresses and sends nothing', async () => {
    const r = await requestCode('admin', 'nobody@example.com', 'nobody@example.com');
    expect(r.status).toBe(200);
    expect(r.code).toBeNull();
  });

  it('does not let a reader into admin calls', async () => {
    const r = await signIn('admin', 'new@example.com', 'new@example.com');
    expect(r.cookie).not.toContain('session_token');
  });

  // ===== Books =====

  const json = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) });
  async function hostedId(cookie: string) {
    const res = await call('app', '/api/storage', { cookie });
    const { sources } = (await res.json()) as { sources: { id: string; kind: string; usable: boolean }[] };
    return sources.find((s) => s.kind === 'r2')!;
  }

  let bookId = '';
  it('uploads a book to hosted storage in encrypted parts', async () => {
    const hosted = await hostedId(owner);
    expect(hosted.usable).toBe(true);
    const size = 9 * 1024 * 1024; // two parts: 8 MiB and 1 MiB
    const start = await call('app', '/api/books', { ...json({ format: 'epub', title: 'Salt and Static', authors: 'A. Writer', size, sourceId: hosted.id }), cookie: owner });
    expect(start.status, await start.clone().text()).toBe(201);
    const s = (await start.json()) as { id: string; key: string; nonce: string; chunkSize: number; parts: number };
    expect(s.parts).toBe(2);
    bookId = s.id;
    // A part of the wrong size is refused.
    const bad = await call('app', `/api/books/${s.id}/parts/2`, { method: 'PUT', body: new Uint8Array(10), cookie: owner, headers: { 'Content-Length': '10' } });
    expect(bad.status).toBe(400);
    const p1 = new Uint8Array(s.chunkSize + 16).fill(1);
    const p2 = new Uint8Array(size - s.chunkSize + 16).fill(2);
    for (const [n, body] of [[1, p1], [2, p2]] as const) {
      const r = await call('app', `/api/books/${s.id}/parts/${n}`, { method: 'PUT', body, cookie: owner, headers: { 'Content-Length': String(body.length) } });
      expect(r.status, await r.clone().text()).toBe(200);
    }
    const done = await call('app', `/api/books/${s.id}/complete`, { ...json({}), cookie: owner });
    expect(done.status, await done.clone().text()).toBe(200);
    const stored = [...(env.BOOKS as unknown as { objects: Map<string, Uint8Array> }).objects];
    expect(stored).toHaveLength(1);
    expect(stored[0]![0]).toMatch(new RegExp(`^books/[0-9a-f-]{36}/${s.id}$`));
    expect(stored[0]![1].length).toBe(p1.length + p2.length);
    // The API role sees no book rows outside a reader's own transaction.
    expect(await sql`select id from books`).toHaveLength(0);

    const list = (await (await call('app', '/api/books', { cookie: owner })).json()) as { books: { id: string; title: string }[] };
    expect(list.books.map((b) => b.title)).toContain('Salt and Static');
    const key = (await (await call('app', `/api/books/${s.id}/key`, { cookie: owner })).json()) as { key: string };
    expect(key.key).toBe(s.key);
    const file = await call('app', `/api/books/${s.id}/file`, { cookie: owner });
    expect((await file.arrayBuffer()).byteLength).toBe(p1.length + p2.length);
  });

  it('saves reading progress', async () => {
    const r = await call('app', `/api/books/${bookId}/progress`, { method: 'PUT', body: JSON.stringify({ locator: 'epubcfi(/6/4!/4/2)', progress: 0.25, device: 'Test' }), cookie: owner });
    expect(r.status).toBe(200);
    const list = (await (await call('app', '/api/books', { cookie: owner })).json()) as { books: { id: string; progress: number }[] };
    expect(list.books.find((b) => b.id === bookId)?.progress).toBeCloseTo(0.25);
  });

  it('keeps a series, a place in it and a status, which reading moves on', async () => {
    const patch = (body: object, cookie = owner) => call('app', `/api/books/${bookId}`, { method: 'PATCH', body: JSON.stringify(body), cookie });
    type Row = { id: string; series: string | null; seriesIndex: number | null; readingStatus: string | null };
    const now = async () => ((await (await call('app', '/api/books', { cookie: owner })).json()) as { books: Row[] }).books.find((b) => b.id === bookId)!;
    const read = (progress: number) => call('app', `/api/books/${bookId}/progress`, { method: 'PUT', body: JSON.stringify({ locator: 'x', progress }), cookie: owner });
    expect((await patch({ series: ' Salt ', seriesIndex: 2.5, readingStatus: 'to_read' })).status).toBe(200);
    expect(await now()).toMatchObject({ series: 'Salt', seriesIndex: 2.5, readingStatus: 'to_read' });
    await read(0.1);
    expect((await now()).readingStatus).toBeNull();
    await patch({ readingStatus: 'finished' });
    await read(0.9); // An index or notes left unread don't undo it.
    expect((await now()).readingStatus).toBe('finished');
    await patch({ series: '', readingStatus: null });
    expect(await now()).toMatchObject({ series: null, seriesIndex: null, readingStatus: null });
    expect((await patch({ readingStatus: 'burnt' })).status).toBe(400);
    await read(0.25);
    const hosted = await hostedId(owner);
    expect((await call('app', '/api/books', { ...json({ format: 'exe', title: 'X', size: 100, sourceId: hosted.id }), cookie: owner })).status).toBe(400);
  });

  it('adds up time spent reading, per day, and forgets it when asked', async () => {
    const send = (entries: object[], cookie = owner) => call('app', '/api/reading-time', { ...json({ entries }), cookie });
    const get = async (q = '', cookie = owner) => (await (await call('app', `/api/reading-time${q}`, { cookie })).json()) as { days: { day: string; seconds: number }[] & number; seconds: number; finished: number };
    const today = new Date().toISOString().slice(0, 10);
    expect((await send([{ bookId, day: today, seconds: 60 }])).status).toBe(200);
    await send([{ bookId, day: today, seconds: 30 }, { bookId: crypto.randomUUID(), day: today, seconds: 500 }]);
    expect((await get()).days).toEqual([{ day: today, seconds: 90 }]);
    expect(await get(`?book=${bookId}`)).toEqual({ seconds: 90, days: 1 });
    expect((await send([{ bookId, day: '2001-01-01', seconds: 60 }])).status).toBe(400);
    expect((await send([{ bookId, day: today, seconds: 90_000 }])).status).toBe(400);
    const { cookie } = await signIn('app', 'reader@example.com');
    if (cookie) {
      await send([{ bookId, day: today, seconds: 60 }], cookie); // Not their book.
      expect((await get('', cookie)).days).toEqual([]);
    }
    await call('app', `/api/books/${bookId}`, { method: 'PATCH', body: JSON.stringify({ readingStatus: 'reading' }), cookie: owner }); // An earlier test finished it.
    expect((await get()).finished).toBe(0);
    await call('app', `/api/books/${bookId}`, { method: 'PATCH', body: JSON.stringify({ readingStatus: 'finished' }), cookie: owner });
    expect((await get()).finished).toBe(1);
    await call('app', `/api/books/${bookId}`, { method: 'PATCH', body: JSON.stringify({ readingStatus: 'reading' }), cookie: owner });
    expect((await get()).finished).toBe(0);
    await call('app', `/api/books/${bookId}`, { method: 'PATCH', body: JSON.stringify({ readingStatus: null }), cookie: owner });
    await call('app', '/api/reading-time', { method: 'DELETE', cookie: owner });
    expect((await get()).days).toEqual([]);
  });

  it('lists the highlights of every book, page by page, and searches them', async () => {
    type All = { notes: { quote: string; title: string }[]; next: string | null; counts?: { n: number }[] };
    const all = async (q = '', cookie = owner) => (await (await call('app', `/api/notes/all${q}`, { cookie })).json()) as All;
    const before = (await all()).notes.length;
    const ids: string[] = [];
    for (let i = 0; i < 55; i++) {
      const id = crypto.randomUUID();
      ids.push(id);
      await call('app', '/api/notes', { ...json({ id, bookId, kind: 'highlight', locator: `x${i}`, quote: i === 7 ? '100% sure_thing' : `Line ${i}` }), cookie: owner });
    }
    const one = await all();
    expect(one.notes).toHaveLength(50);
    expect(one.notes[0]!.quote).toBe('Line 54');
    const two = await all(`?after=${encodeURIComponent(one.next!)}`);
    expect(two.notes).toHaveLength(5 + before);
    expect(two.next).toBeNull();
    expect((await all('?q=100%25')).notes.map((n) => n.quote)).toEqual(['100% sure_thing']); // % and _ are only letters here
    expect((await all('?q=e_thing')).notes).toHaveLength(1);
    const { cookie } = await signIn('app', 'reader@example.com');
    if (cookie) expect((await all('', cookie)).notes).toEqual([]);
    for (const id of ids) await call('app', `/api/notes/${id}`, { method: 'DELETE', cookie: owner });
  });

  it('keeps the newer reading position when an older one arrives late', async () => {
    const put = (body: object) => call('app', `/api/books/${bookId}/progress`, { method: 'PUT', body: JSON.stringify(body), cookie: owner });
    const now = async () => ((await (await call('app', '/api/books', { cookie: owner })).json()) as { books: { id: string; progress: number }[] }).books.find((b) => b.id === bookId)?.progress;
    expect((await put({ locator: 'old', progress: 0.1, age: 3600_000 })).status).toBe(200);
    expect(await now()).toBeCloseTo(0.25);
    expect((await put({ locator: 'new', progress: 0.5, age: 0 })).status).toBe(200);
    expect(await now()).toBeCloseTo(0.5);
  });

  it('saves a highlight once when it is sent twice', async () => {
    const id = crypto.randomUUID();
    const add = (cookie: string) => call('app', '/api/notes', { ...json({ id, bookId, kind: 'bookmark', locator: '9' }), cookie });
    for (let i = 0; i < 2; i++) expect(((await (await add(owner)).json()) as { note: { id: string } }).note.id).toBe(id);
    const list = (await (await call('app', `/api/notes?book=${bookId}`, { cookie: owner })).json()) as { notes: { id: string }[] };
    expect(list.notes.filter((n) => n.id === id)).toHaveLength(1);
    expect((await call('app', `/api/notes/${id}`, { method: 'DELETE', cookie: owner })).status).toBe(200);
  });

  it("keeps one reader out of another reader's books and hosted storage", async () => {
    const r = await signIn('app', 'new@example.com');
    expect(r.cookie).toContain('session_token');
    for (const path of [`/api/books/${bookId}/key`, `/api/books/${bookId}/file`, `/api/books/${bookId}/cover`]) {
      expect((await call('app', path, { cookie: r.cookie })).status).toBe(404);
    }
    const list = (await (await call('app', '/api/books', { cookie: r.cookie })).json()) as { books: unknown[] };
    expect(list.books).toHaveLength(0);
    expect((await call('app', `/api/books/${bookId}`, { method: 'DELETE', cookie: r.cookie })).status).toBe(404);
    // Sign-up mode is open, but hosted storage is still staff only.
    const hosted = await hostedId(r.cookie);
    expect(hosted.usable).toBe(false);
    const start = await call('app', '/api/books', { ...json({ format: 'pdf', title: 'X', size: 100, sourceId: hosted.id }), cookie: r.cookie });
    expect(start.status).toBe(403);
    // Book routes are not open on the admin site.
    expect((await call('admin', '/admin/api/books', { cookie: admin, access: 'owner@example.com' })).status).toBe(404);
  });

  it('refuses storage endpoints that are not public https hosts', async () => {
    for (const endpoint of ['http://s3.example.com', 'https://127.0.0.1', 'https://localhost', 'https://digibook.midnightpoetry.studio', 'https://s3.example.com/path']) {
      const r = await call('app', '/api/storage', { ...json({ name: 'NAS', endpoint, bucket: 'books', accessKeyId: 'key', secretAccessKey: 'secretsecret' }), cookie: owner });
      expect(r.status, endpoint).toBe(400);
    }
  });

  let reader = '';
  it('keeps bookmarks, highlights and collections per reader, and exports them', async () => {
    const add = await call('app', '/api/notes', { ...json({ bookId, kind: 'highlight', locator: 'epubcfi(/6/4!/4/2,/1:0,/1:9)', quote: 'Salt and', note: 'Opening line', label: 'Chapter 1', progress: 0.1 }), cookie: owner });
    expect(add.status, await add.clone().text()).toBe(201);
    const note = ((await add.json()) as { note: { id: string; color: string } }).note;
    expect(note.color).toBe('yellow');
    expect((await call('app', '/api/notes', { ...json({ bookId, kind: 'bookmark', locator: '3', label: 'Page 3' }), cookie: owner })).status).toBe(201);
    const list = (await (await call('app', `/api/notes?book=${bookId}`, { cookie: owner })).json()) as { notes: unknown[] };
    expect(list.notes).toHaveLength(2);
    const md = await (await call('app', '/api/notes/export', { cookie: owner })).text();
    expect(md).toContain('## Salt and Static by A. Writer');
    expect(md).toContain('> Salt and');

    const col = await call('app', '/api/collections', { ...json({ name: 'Sea stories' }), cookie: owner });
    const colId = ((await col.json()) as { collection: { id: string } }).collection.id;
    expect((await call('app', '/api/collections', { ...json({ name: 'sea STORIES' }), cookie: owner })).status).toBe(409);
    expect((await call('app', `/api/collections/${colId}/books/${bookId}`, { method: 'PUT', cookie: owner })).status).toBe(200);
    const cols = (await (await call('app', '/api/collections', { cookie: owner })).json()) as { collections: { bookIds: string[] }[] };
    expect(cols.collections[0]!.bookIds).toEqual([bookId]);

    // Another reader sees none of it and can't change it.
    reader = (await signIn('app', 'new@example.com')).cookie;
    expect(((await (await call('app', `/api/notes?book=${bookId}`, { cookie: reader })).json()) as { notes: unknown[] }).notes).toHaveLength(0);
    expect((await call('app', `/api/notes/${note.id}`, { method: 'DELETE', cookie: reader })).status).toBe(404);
    expect((await call('app', '/api/notes', { ...json({ bookId, kind: 'bookmark', locator: '1' }), cookie: reader })).status).toBe(404);
    expect((await call('app', `/api/collections/${colId}`, { method: 'DELETE', cookie: reader })).status).toBe(404);
    const theirs = (await (await call('app', '/api/collections', { cookie: reader })).json()) as { collections: unknown[] };
    expect(theirs.collections).toHaveLength(0);
  });

  async function signed(body: string, secret: string, t = Math.floor(Date.now() / 1000)) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    return `t=${t},v1=${sig}`;
  }

  it('turns on Plus from a signed Stripe webhook, once per event', async () => {
    env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    const [plus] = await sql<{ id: string }[]>`select id from plans where code = 'plus' and interval = 'month'`;
    const [u] = await sql<{ id: string }[]>`select id from users where email = 'new@example.com'`;
    const event = (id: string, status: string) =>
      JSON.stringify({
        id,
        type: 'customer.subscription.updated',
        data: { object: { id: 'sub_1', customer: 'cus_1', status, cancel_at: null, metadata: { user_id: u!.id }, items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 86400 * 30, price: { id: 'price_1', metadata: { plan_id: plus!.id } } }] } } },
      });
    const forged = event('evt_0', 'active');
    expect((await call('app', '/api/billing/webhook', { method: 'POST', body: forged, headers: { 'Stripe-Signature': await signed(forged, 'wrong') } })).status).toBe(400);
    const old = await signed(forged, 'whsec_test', Math.floor(Date.now() / 1000) - 3600);
    expect((await call('app', '/api/billing/webhook', { method: 'POST', body: forged, headers: { 'Stripe-Signature': old } })).status).toBe(400);
    const body = event('evt_1', 'active');
    for (let i = 0; i < 2; i++) {
      const r = await call('app', '/api/billing/webhook', { method: 'POST', body, headers: { 'Stripe-Signature': await signed(body, 'whsec_test') } });
      expect(r.status, await r.clone().text()).toBe(200);
    }
    const me = (await (await call('app', '/api/me', { cookie: reader })).json()) as { plan: { plus: boolean; planName: string } };
    expect(me.plan.plus).toBe(true);
    expect(me.plan.planName).toBe('Plus monthly');
    const [n] = await sql`select count(*)::int as n from audit_events where action = 'billing.subscription'`;
    expect(n!.n).toBe(1);
    // Hosted storage set to "Plus": now usable by this reader.
    expect((await hostedId(reader)).usable).toBe(false);
    await sql`update app_settings set hosted_storage = 'plus'`;
    expect((await hostedId(reader)).usable).toBe(true);
  });

  it('reads aloud with cloud voices only for Plus, within the monthly cap', async () => {
    let service = '';
    const speak = (cookie: string, text: string) => call('app', '/api/tts', { ...json({ text, voice: 'en-US-JennyNeural', service }), cookie });
    expect((await speak(reader, 'Hello.')).status).toBe(404); // switched off
    answer = (o) => (o.url.endsWith('/voices/list') ? Response.json([{ ShortName: 'en-US-JennyNeural', LocalName: 'Jenny', Locale: 'en-US', VoiceType: 'Neural' }]) : new Response(new Uint8Array([0xff, 0xf3, 1, 2]), { headers: { 'Content-Type': 'audio/mpeg' } }));
    const staff = (path: string, method: string, body: object) => call('admin', `/admin/api/admin/ai${path}`, { method, body: JSON.stringify(body), cookie: admin, access: 'owner@example.com' });
    const added = await staff('/services', 'POST', { kind: 'azure-speech', name: 'Microsoft', region: 'southeastasia', key: 'azure-test' });
    expect(added.status, await added.clone().text()).toBe(201);
    const { id } = (await added.json()) as { id: string };
    const { jobs } = (await (await call('admin', '/admin/api/admin/ai', { cookie: admin, access: 'owner@example.com' })).json()) as { jobs: object };
    expect((await staff('/jobs', 'PUT', { ...jobs, aiService: id })).status).toBe(400); // It has voices only.
    expect((await staff('/jobs', 'PUT', { ...jobs, voiceService: id })).status).toBe(200);
    expect((await speak(reader, 'Hello.')).status).toBe(409); // Not the one they agreed to.
    service = ((await (await call('app', '/api/tts', { cookie: reader })).json()) as { service: { tag: string } }).service.tag;
    expect(((await (await call('app', '/api/tts/voices?lang=en-GB', { cookie: reader })).json()) as { voices: object[] }).voices).toEqual([{ id: 'en-US-JennyNeural', name: 'Jenny (en-US)' }]);
    const stranger = (await signIn('app', 'third@example.com')).cookie;
    expect((await speak(stranger, 'Hello.')).status).toBe(403);
    const ok = await speak(reader, 'Hello there.');
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect(ok.headers.get('Content-Type')).toBe('audio/mpeg');
    const state = (await (await call('app', '/api/tts', { cookie: reader })).json()) as { used: number; cap: number; allowed: boolean };
    expect(state).toMatchObject({ used: 12, allowed: true });
    await sql`update plans set tts_chars_month = 20`;
    expect((await speak(reader, 'This sentence is too long.')).status).toBe(409);
    await sql`update plans set tts_chars_month = 500000`;
    answer = () => new Response(null, { status: 500 });
    expect((await speak(reader, 'Hello there.')).status).toBe(503);
    expect(await (await call('app', '/api/tts', { cookie: reader })).json()).toMatchObject({ used: 12 }); // Given back.
    await sql`update app_settings set voice_per_month = 15`;
    const over = await speak(reader, 'Hello.');
    expect(over.status, await over.clone().text()).toBe(429);
    expect(await (await call('app', '/api/tts', { cookie: reader })).json()).toMatchObject({ used: 12 });
    answer = () => new Response('{}');
  });

  it('lists files for staff without titles, and runs the daily job', async () => {
    const res = await call('admin', '/admin/api/admin/files', { cookie: admin, access: 'owner@example.com' });
    expect(res.status, await res.clone().text()).toBe(200);
    const text = await res.text();
    expect(text).toContain('owner@example.com');
    expect(text).not.toContain('Salt and Static');
    await daily(env);
    const [ev] = await sql`select metadata from audit_events where action = 'job.daily'`;
    expect(ev).toBeTruthy();
    // No cron: earlier requests claimed the run through maybeDaily, after their responses.
    await Promise.all(pending);
    const [s] = await sql`select daily_job_at from app_settings where id = 1`;
    expect(s?.daily_job_at).toBeTruthy();
  });

  describe('connections', () => {
    const put = (path: string, body: object, cookie = owner) => call('app', path, { method: 'PUT', body: JSON.stringify(body), cookie });
    const post = (path: string, body: object = {}, cookie = owner) => call('app', path, { ...json(body), cookie });
    /** Straight to the database, as the owner: these tables show each reader only their own rows. */
    const db = async (q: string) =>
      sql.begin(async (t) => {
        await t`select set_config('app.user_id', (select id::text from users where email = 'owner@example.com'), true)`;
        return t.unsafe(q);
      });
    const mark = async (quote: string) => {
      const id = crypto.randomUUID();
      expect((await post('/api/notes', { id, bookId, kind: 'highlight', locator: `spot-${quote}`, quote, note: 'why', color: 'green' })).status).toBe(201);
      return id;
    };

    it('sends highlights to Readwise once, and again only when they change', async () => {
      const id = await mark('Send me');
      answer = () => new Response('', { status: 401 });
      expect((await put('/api/connections/readwise', { token: 'wrong-key-123' })).status).toBe(400);
      answer = () => new Response('{}');
      expect((await put('/api/connections/readwise', { token: 'secret-readwise-key' })).status).toBe(201);
      expect(((await (await call('app', '/api/me', { cookie: owner })).json()) as { user: { sends: boolean } }).user.sends).toBe(true);
      const kept = await db("select secret_enc from connections");
      expect(Buffer.from(kept[0]!.secret_enc).toString('latin1')).not.toContain('secret-readwise-key');
      outside.length = 0;
      const first = (await (await post('/api/connections/readwise/send')).json()) as { sent: number; left: number };
      expect(first).toEqual({ sent: outside[0]!.body.highlights.length, left: 0 });
      const mine = outside[0]!.body.highlights.find((h: { text: string }) => h.text === 'Send me');
      expect(mine).toMatchObject({ note: 'why', category: 'books' });
      expect(mine.highlight_url).toContain(id);
      expect(outside[0]!.headers.get('Authorization')).toBe('Token secret-readwise-key');
      expect(await (await post('/api/connections/readwise/send')).json()).toEqual({ sent: 0, left: 0 });
      expect(outside).toHaveLength(1);
      await call('app', `/api/notes/${id}`, { method: 'PATCH', body: JSON.stringify({ note: 'because' }), cookie: owner });
      await post('/api/connections/auto'); // Sent just now: waits its ten minutes.
      expect(outside).toHaveLength(1);
      await db("update connections set sent_at = now() - interval '11 minutes'");
      await post('/api/connections/auto');
      expect(outside[1]!.body.highlights).toEqual([expect.objectContaining({ text: 'Send me', note: 'because' })]);
      // A key that stops working is said in Settings, and the automatic sending stops.
      await mark('Later');
      answer = () => new Response('', { status: 401 });
      expect((await post('/api/connections/readwise/send')).status).toBe(503);
      await db("update connections set sent_at = null");
      await post('/api/connections/auto');
      expect(outside).toHaveLength(3);
      const all = (await (await call('app', '/api/connections', { cookie: owner })).json()) as { readwise: { status: string } };
      expect(all.readwise.status).toBe('failing');
      expect(JSON.stringify(all)).not.toContain('secret-readwise-key');
      await call('app', '/api/connections/readwise', { method: 'DELETE', cookie: owner });
      expect((await db("select 1 from connection_items")).length).toBe(0);
    });

    it('keeps one Notion page per book, and makes it again when it was deleted there', async () => {
      const page = 'a'.repeat(32);
      let n = 0;
      let gone = false;
      answer = (o) => {
        if (o.method === 'GET') return Response.json({ properties: { title: { type: 'title', title: [{ plain_text: 'Reading' }] } } });
        if (o.url.endsWith('/v1/pages')) return Response.json({ id: `page-${++n}` });
        if (gone) return Response.json({}, { status: 404 });
        return Response.json({ results: (o.body.children ?? []).map(() => ({ id: `block-${++n}` })) });
      };
      expect((await put('/api/connections/notion', { token: 'ntn_secret_secret', page: 'https://example.com/none' })).status).toBe(400);
      expect(await (await put('/api/connections/notion', { token: 'ntn_secret_secret', page: `https://www.notion.so/me/Reading-${page}?pvs=4` })).json()).toEqual({ ok: true, targetName: 'Reading' });
      outside.length = 0;
      const { left } = (await (await post('/api/connections/notion/send')).json()) as { left: number };
      expect(left).toBe(0);
      expect(outside.map((o) => o.method)).toEqual(['POST', 'PATCH']);
      expect(outside[0]!.body.parent.page_id).toBe(page);
      expect(outside[1]!.url).toBe('https://api.notion.com/v1/blocks/page-1/children');
      expect(outside[1]!.body.children[0].quote.color).toMatch(/_background$/);
      const [one] = await db("select id from annotations where quote = 'Later'");
      await call('app', `/api/notes/${one!.id}`, { method: 'PATCH', body: JSON.stringify({ note: 'edited' }), cookie: owner });
      await post('/api/connections/notion/send');
      expect(outside[2]!.url).toMatch(/\/blocks\/block-\d+$/); // Changed in place.
      gone = true;
      await mark('After the page went');
      expect(((await (await post('/api/connections/notion/send')).json()) as { left: number }).left).toBeGreaterThan(1);
      gone = false;
      expect(((await (await post('/api/connections/notion/send')).json()) as { left: number }).left).toBe(0);
      await call('app', '/api/connections/notion', { method: 'DELETE', cookie: owner });
      await db("delete from annotations where quote in ('Send me', 'Later', 'After the page went')");
    });

    it('opens a catalogue at public https addresses only, and gives its password to no one else', async () => {
      const feed = '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Home</title></feed>';
      answer = (o) => (o.headers.get('Authorization') ? new Response(feed) : new Response('', { status: 401 }));
      for (const url of ['http://books.example.org/opds', 'https://192.168.1.4/opds', 'https://localhost/opds', 'https://nas.local/opds', 'https://[::1]/', 'https://digibookapp.midnightpoetry.studio/api/books', 'https://u:p@books.example.org/'])
        expect((await post('/api/catalogues', { name: 'x', url })).status, url).toBe(400);
      expect((await post('/api/catalogues', { name: 'Home', url: 'https://books.example.org/opds' })).status).toBe(400);
      const made = await post('/api/catalogues', { name: 'Home', url: 'books.example.org/opds', username: 'me', password: 'pa55word!' });
      expect(made.status, await made.clone().text()).toBe(201);
      const { id } = (await made.json()) as { id: string };
      const first = (await (await call('app', `/api/catalogues/${id}/page`, { cookie: owner })).json()) as { name: string; url: string; body: string };
      expect(first).toEqual({ name: 'Home', url: 'https://books.example.org/opds', body: feed });
      const get = (what: string, href: string, cookie = owner) => call('app', `/api/catalogues/${id}/${what}?href=${encodeURIComponent(href)}`, { cookie });
      // A redirect to another site goes there without the password, and never into a private address.
      outside.length = 0;
      answer = (o) => (o.url.includes('books.example.org') ? new Response(null, { status: 302, headers: { Location: 'https://cdn.example.net/f.epub' } }) : new Response('PK', { headers: { 'Content-Type': 'application/epub+zip' } }));
      const file = await get('file', '/get/1');
      expect(await file.text()).toBe('PK');
      expect(file.headers.get('Content-Type')).toBe('application/octet-stream');
      expect(outside.map((o) => Boolean(o.headers.get('Authorization')))).toEqual([true, false]);
      answer = () => new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/latest' } });
      expect((await get('file', '/get/1')).status).toBe(400);
      expect(outside.at(-1)!.url).not.toContain('169.254');
      expect((await get('page', 'https://10.0.0.1/')).status).toBe(400);
      answer = () => new Response('<svg onload="x"/>', { headers: { 'Content-Type': 'image/png' } });
      expect((await get('cover', '/c.png')).status).toBe(404);
      answer = () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } });
      expect((await get('file', '/buy')).status).toBe(400);
      const { cookie } = await signIn('app', 'new@example.com');
      if (cookie) expect((await get('page', '', cookie)).status).toBe(404);
      await call('app', `/api/catalogues/${id}`, { method: 'DELETE', cookie: owner });
    });

    it('keeps the place in step with KOReader', async () => {
      const made = (await (await post('/api/connections/koreader')).json()) as { username: string; password: string; server: string };
      expect(made.server).toBe(`${APP}/api/koreader`);
      const md5 = (s: string) => createHash('md5').update(s).digest('hex');
      const ko = (path: string, init: RequestInit = {}, key = md5(made.password)) => call('app', `/api/koreader${path}`, { ...init, headers: { 'x-auth-user': made.username, 'x-auth-key': key } });
      expect((await ko('/users/auth')).status).toBe(200);
      expect((await ko('/users/auth', {}, md5('nope'))).status).toBe(401);
      expect((await call('app', '/api/books', { headers: { 'x-auth-user': made.username, 'x-auth-key': md5(made.password) } })).status).toBe(401); // Opens nothing else.
      const doc = 'c'.repeat(32);
      const at = '/body/DocFragment[3]/body/p[4].0';
      // Known to KOReader before digibook knows the file.
      expect((await ko('/syncs/progress', { method: 'PUT', body: JSON.stringify({ document: doc, progress: at, percentage: 0.4, device: 'Kobo', device_id: 'K1' }) })).status).toBe(200);
      const book = async () => ((await (await call('app', `/api/books/${bookId}/key`, { cookie: owner })).json()) as { locator: string; progress: number; hashed: boolean });
      await db("update reading_progress set updated_at = now() - interval '1 hour'");
      expect((await put(`/api/books/${bookId}/hash`, { fileHash: doc })).status).toBe(200);
      expect(await book()).toMatchObject({ locator: `kor:${at}`, hashed: true });
      expect((await book()).progress).toBeCloseTo(0.4);
      // Reading on here gives KOReader the new place, and one without its kind of address is not passed on.
      await put(`/api/books/${bookId}/progress`, { locator: 'epubcfi(/6/8)', progress: 0.5, xpointer: '/body/DocFragment[4]/body/p.0', device: 'iPad' });
      expect(await (await ko(`/syncs/progress/${doc}`)).json()).toMatchObject({ document: doc, progress: '/body/DocFragment[4]/body/p.0', percentage: 0.5, device: 'iPad' });
      await put(`/api/books/${bookId}/progress`, { locator: 'epubcfi(/6/10)', progress: 0.6 });
      expect(await (await ko(`/syncs/progress/${doc}`)).json()).toMatchObject({ progress: at, device: 'Kobo' });
      expect(await (await ko(`/syncs/progress/${'d'.repeat(32)}`)).json()).toEqual({});
      await call('app', '/api/connections/koreader', { method: 'DELETE', cookie: owner });
      expect((await ko('/users/auth')).status).toBe(401);
    });
  });

  it('looks up a word without saying who asked, a limited number of times an hour', async () => {
    expect((await call('app', '/api/lookup?kind=word&q=darkling')).status).toBe(401);
    const r = await call('app', `/api/lookup?kind=word&lang=en-GB&q=${encodeURIComponent('“Darkling,')}`, { cookie: reader });
    expect(r.status, await r.clone().text()).toBe(200);
    expect(((await r.json()) as { entries: { meanings: string[] }[] }).entries[0]!.meanings).toEqual(['Growing dark']);
    expect(wikiCalls).toHaveLength(1);
    const [url, headers] = wikiCalls[0]!;
    expect(url).toBe('https://en.wiktionary.org/api/rest_v1/page/definition/darkling');
    expect([...headers.keys()].sort()).toEqual(['accept', 'user-agent']);
    expect((await call('app', `/api/lookup?kind=word&q=${'x'.repeat(200)}`, { cookie: reader })).status).toBe(400);
    await sql`update rate_limits set count = 120 where key like 'lookup:%'`;
    expect((await call('app', '/api/lookup?kind=word&q=darkling', { cookie: reader })).status).toBe(429);
  });

  it('brings highlights from a Kindle once, for readers it is switched on for', async () => {
    const set = (features: object) => call('admin', '/admin/api/admin/settings/features', { method: 'PUT', body: JSON.stringify(features), cookie: admin, access: 'owner@example.com' });
    const note = { id: crypto.randomUUID(), kind: 'highlight', locator: 'epubcfi(/6/2!/4/2,/1:0,/1:5)', quote: 'From a Kindle', note: 'Mine', color: 'blue', label: 'One', progress: 0.1, createdAt: '2019-03-01T10:00:00.000Z' };
    const add = (cookie: string, notes: object[] = [note]) => call('app', '/api/notes/import', { ...json({ bookId, notes }), cookie });
    const has = async (cookie: string) => ((await (await call('app', '/api/me', { cookie })).json()) as { user: { features: string[] } }).user.features;

    expect(await has(owner)).toEqual([]);
    expect((await add(owner)).status).toBe(403);
    expect((await call('app', '/api/admin/settings/features', { method: 'PUT', body: '{}', cookie: owner })).status).toBe(403);
    expect((await set({ kindle: 'nobody' })).status).toBe(400);
    expect((await set({ other: 'everyone' })).status).toBe(400);
    expect((await set({ kindle: 'everyone' })).status).toBe(200);
    expect(await has(owner)).toEqual(['kindle']);

    expect(await (await add(owner)).json()).toEqual({ added: 1 });
    expect(await (await add(owner)).json()).toEqual({ added: 0 });
    expect((await add(reader, [{ ...note, id: crypto.randomUUID() }])).status).toBe(404); // Someone else's book.
    expect((await add(owner, [])).status).toBe(400);
    const { notes } = (await (await call('app', `/api/notes?book=${bookId}`, { cookie: owner })).json()) as { notes: { id: string; createdAt: string; color: string }[] };
    expect(notes.find((n) => n.id === note.id)).toMatchObject({ color: 'blue', createdAt: note.createdAt });
    expect((await call('app', `/api/notes/${note.id}`, { method: 'DELETE', cookie: owner })).status).toBe(200);
  });

  it('keeps words and brings each one back when it is due', async () => {
    const word = { bookId, word: ' Hillock ', meaning: 'a small hill', sentence: 'He sat on a hillock.', language: 'en' };
    const add = (cookie: string, w: object = word) => call('app', '/api/words', { ...json(w), cookie });
    const list = async (cookie: string) => ((await (await call('app', '/api/words', { cookie })).json()) as { words: { id: string; word: string; title: string; due: string }[] }).words;
    const answer = async (id: string, knew: boolean, cookie = owner) => call('app', `/api/words/${id}/review`, { ...json({ knew }), cookie });
    expect((await add(owner)).status).toBe(403);
    await call('admin', '/admin/api/admin/settings/features', { method: 'PUT', body: JSON.stringify({ words: 'everyone' }), cookie: admin, access: 'owner@example.com' });

    expect((await add(owner)).status).toBe(201);
    expect((await add(owner, { ...word, word: 'hillock', meaning: 'other' })).status).toBe(201); // Kept once.
    expect((await add(reader)).status).toBe(404); // Someone else's book.
    expect((await add(owner, { ...word, word: 'x'.repeat(121) })).status).toBe(400);
    const [w, ...more] = await list(owner);
    expect(more).toEqual([]);
    expect(w).toMatchObject({ word: 'Hillock', meaning: 'a small hill' });
    expect(await list(reader)).toEqual([]);

    expect((await answer(w!.id, true, reader)).status).toBe(404);
    const { due } = (await (await answer(w!.id, true)).json()) as { due: string };
    expect(Date.parse(due) - Date.now()).toBeGreaterThan(86400_000);
    expect(((await (await answer(w!.id, false)).json()) as { due: string }).due).toBe(due); // Not due: a second device changes nothing.
    const mine = <T>(run: (tx: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => {
        await tx`select set_config('app.user_id', (select id::text from users where email = 'owner@example.com'), true)`;
        return run(tx);
      });
    await mine((tx) => tx`update saved_words set due = now() - interval '1 day'`);
    expect((await answer(w!.id, false)).status).toBe(200);
    const [row] = (await mine((tx) => tx`select card from saved_words`)) as { card: object }[];
    expect(row!.card).toMatchObject({ reps: 2, lapses: 1 });

    expect(((await (await call('app', '/api/me/export', { cookie: owner })).json()) as { words: object[] }).words).toHaveLength(1);
    await call('app', `/api/words/${w!.id}`, { method: 'DELETE', cookie: reader });
    expect(await list(owner)).toHaveLength(1);
    await call('app', `/api/words/${w!.id}`, { method: 'DELETE', cookie: owner });
    expect(await list(owner)).toEqual([]);
  });

  it('keeps audiobooks on the reader\'s own storage and serves them piece by piece', async () => {
    const { chunkSize: CS } = (await (await call('app', `/api/books/${bookId}/key`, { cookie: owner })).json()) as { chunkSize: number };
    const size = CS + 1000;
    const start = (cookie: string, sourceId: string, more: object = {}) =>
      call('app', '/api/books', { ...json({ format: 'm4b', title: 'Heard', size, sourceId, audio: { duration: 3600.5, chapters: [{ title: 'One', start: 0 }, { title: 'Two', start: 1800 }], ebookId: bookId }, ...more }), cookie });
    const hosted = (await hostedId(owner)).id;
    expect((await start(owner, hosted)).status).toBe(403);
    await call('admin', '/admin/api/admin/settings/features', { method: 'PUT', body: JSON.stringify({ audio: 'everyone' }), cookie: admin, access: 'owner@example.com' });
    expect(await (await start(owner, hosted)).json()).toMatchObject({ error: 'own_storage' });

    // A small S3 to stand in for the reader's own.
    const files = new Map<string, Uint8Array>();
    const parts: Uint8Array[] = [];
    const ranges: (string | null)[] = [];
    const before = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo, init?: RequestInit) => {
      const r = new Request(input, init);
      const u = new URL(r.url);
      if (u.hostname !== 'nas.example.com') return before(input, init);
      if (r.method === 'POST' && u.searchParams.has('uploads')) return (parts.length = 0), new Response('<UploadId>u1</UploadId>');
      if (r.method === 'PUT') return (parts[Number(u.searchParams.get('partNumber')) - 1] = new Uint8Array(await r.arrayBuffer())), new Response('', { headers: { ETag: '"e"' } });
      if (r.method === 'POST') return files.set(u.pathname, new Uint8Array(await new Blob(parts as Uint8Array<ArrayBuffer>[]).arrayBuffer())), new Response('<ok/>');
      if (r.method === 'DELETE') return files.delete(u.pathname), new Response(null, { status: 204 });
      ranges.push(r.headers.get('Range'));
      const m = /bytes=(\d+)-(\d+)/.exec(r.headers.get('Range') ?? '');
      const all = files.get(u.pathname)!;
      return new Response((m ? all.slice(Number(m[1]), Number(m[2]) + 1) : all) as Uint8Array<ArrayBuffer>, { status: m ? 206 : 200 });
    }) as typeof fetch;
    try {
      const add = await call('app', '/api/storage', { ...json({ name: 'NAS', endpoint: 'https://nas.example.com', bucket: 'books', accessKeyId: 'key', secretAccessKey: 'secretsecret' }), cookie: owner });
      expect(add.status, await add.clone().text()).toBe(201);
      const nas = ((await add.json()) as { id: string }).id;
      expect((await start(owner, nas, { audio: undefined })).status).toBe(400); // Sound without its length and chapters.
      expect((await start(owner, nas, { format: 'epub' })).status).toBe(400);
      expect((await start(owner, nas, { audio: { duration: 1, chapters: [{ title: 'x', start: 0 }], ebookId: crypto.randomUUID() } })).status).toBe(404);
      const up = await start(owner, nas);
      expect(up.status, await up.clone().text()).toBe(201);
      const { id } = (await up.json()) as { id: string };
      const sealed = [new Uint8Array(CS + 16).fill(1), new Uint8Array(1016).fill(2)];
      for (const [i, body] of sealed.entries()) expect((await call('app', `/api/books/${id}/parts/${i + 1}`, { method: 'PUT', body, cookie: owner, headers: { 'Content-Length': String(body.length) } })).status).toBe(200);
      expect((await call('app', `/api/books/${id}/complete`, { ...json({}), cookie: owner })).status).toBe(200);

      ranges.length = 0;
      const last = await call('app', `/api/books/${id}/file?chunk=1`, { cookie: owner });
      expect(new Uint8Array(await last.arrayBuffer())).toEqual(sealed[1]);
      expect(ranges).toEqual([`bytes=${CS + 16}-${CS + 16 + 1015}`]);
      for (const bad of ['2', '-1', 'x', '1.5', '']) expect((await call('app', `/api/books/${id}/file?chunk=${bad}`, { cookie: owner })).status, bad).toBe(400);
      expect((await call('app', `/api/books/${id}/file?chunk=0`, { cookie: reader })).status).toBe(404);
      expect((await call('app', `/api/books/${id}/file?chunk=0`)).status).toBe(401);

      const info = async () => ((await (await call('app', `/api/books/${id}/key`, { cookie: owner })).json()) as { audio: { duration: number; chapters: object[]; ebookId: string | null } }).audio;
      expect(await info()).toEqual({ duration: 3600.5, chapters: [{ title: 'One', start: 0 }, { title: 'Two', start: 1800 }], ebookId: bookId });
      const link = (ebookId: string | null, cookie = owner) => call('app', `/api/books/${id}`, { method: 'PATCH', body: JSON.stringify({ ebookId }), cookie });
      expect((await link(id)).status).toBe(400); // Not to itself.
      expect((await link(null, reader)).status).toBe(404);
      expect((await link(null)).status).toBe(200);
      expect((await info()).ebookId).toBeNull();
      expect((await call('app', `/api/books/${id}`, { method: 'DELETE', cookie: owner })).status).toBe(200);
      expect(files.size).toBe(0);
      await call('app', `/api/storage/${nas}`, { method: 'DELETE', cookie: owner });
    } finally {
      globalThis.fetch = before;
    }
  });

  it('shares books in a family, for reading only', async () => {
    const setting = (body: object) => call('admin', '/admin/api/admin/settings/features', { method: 'PUT', body: JSON.stringify(body), cookie: admin, access: 'owner@example.com' });
    const invite = (email: string, cookie = owner) => call('app', '/api/family/members', { ...json({ email }), cookie });
    const family = async (cookie: string) => (await (await call('app', '/api/family', { cookie })).json()) as { members: { id: string; joined: boolean; books: number }[]; member: { id: string; open: boolean } | null; invitations: { id: string; organiser: string }[] };
    const shelf = async (cookie: string) => ((await (await call('app', '/api/books', { cookie })).json()) as { books: { id: string; sharedBy?: string; source: string; ownerId?: string }[] }).books;
    const status = async (path: string, init: Parameters<typeof call>[2]) => (await call('app', path, init)).status;
    const readerEmail = ((await (await call('app', '/api/me', { cookie: reader })).json()) as { user: { email: string } }).user.email;
    expect((await invite(readerEmail)).status).toBe(403); // Off.
    await setting({ family: 'everyone' });

    mail = [];
    const first = await invite(readerEmail.toUpperCase());
    expect(first.status, await first.clone().text()).toBe(201);
    const { id: member } = (await first.json()) as { id: string };
    expect(mail[0]).toMatchObject({ to: readerEmail });
    expect((await invite(readerEmail)).status).toBe(409);
    expect((await invite('owner@example.com')).status).toBe(400);
    // Someone else's invitation can't be taken, not even by its id.
    expect((await invite('someone-else@example.com')).status).toBe(201);
    const other = (await family(owner)).members.find((m) => m.id !== member)!.id;
    expect(await status(`/api/family/members/${other}/accept`, { ...json({}), cookie: reader })).toBe(404);
    expect(await status(`/api/family/members/${other}`, { method: 'DELETE', cookie: reader })).toBe(404);
    // Where sign-up needs an invitation, this is one, and it goes when it is taken back.
    const open = async () => (await sql`select 1 from invites where email = 'someone-else@example.com' and used_at is null`).length;
    const before = await open();
    expect(await status(`/api/family/members/${other}`, { method: 'DELETE', cookie: owner })).toBe(200);
    expect(await open()).toBe(0);
    expect(before).toBeLessThanOrEqual(1);

    // Shared before they join: closed until they do.
    const share = (on: boolean, cookie = owner, m = member) => status(`/api/family/books/${bookId}/${m}`, { method: 'PUT', body: JSON.stringify({ on }), cookie });
    expect(await share(true)).toBe(200);
    expect(await share(true, reader)).toBe(404); // A member can't share the organiser's book.
    expect((await shelf(reader)).some((b) => b.id === bookId)).toBe(false);
    expect(await status(`/api/books/${bookId}/key`, { cookie: reader })).toBe(404);
    expect((await family(reader)).invitations.map((i) => i.id)).toEqual([member]);
    expect(await status(`/api/family/members/${member}/accept`, { ...json({}), cookie: reader })).toBe(200);
    expect(await status(`/api/family/members/${member}/accept`, { ...json({}), cookie: reader })).toBe(409);
    expect(await family(reader)).toMatchObject({ member: { id: member, open: true }, invitations: [] });

    // Read it: the same key, the file, and a place and notes of one's own.
    const shared = (await shelf(reader)).find((b) => b.id === bookId)!;
    expect(shared).toMatchObject({ source: 'Family' });
    expect(shared.sharedBy).toBeTruthy();
    expect(shared.ownerId).toBeUndefined();
    const key = async (cookie: string) => (await (await call('app', `/api/books/${bookId}/key`, { cookie })).json()) as { key: string; locator: string | null; readingStatus: string | null };
    expect((await key(reader)).key).toBe((await key(owner)).key);
    expect(await status(`/api/books/${bookId}/file?chunk=0`, { cookie: reader })).toBe(200);
    const place = (await key(owner)).locator;
    expect(await status(`/api/books/${bookId}/progress`, { method: 'PUT', body: JSON.stringify({ locator: 'theirs', progress: 1 }), cookie: reader })).toBe(200);
    expect((await key(reader)).locator).toBe('theirs');
    expect((await key(owner)).locator).toBe(place);
    const note = await call('app', '/api/notes', { ...json({ bookId, kind: 'highlight', locator: 'x', quote: 'Read in the family' }), cookie: reader });
    expect(note.status).toBe(201);
    expect(await (await call('app', `/api/notes?book=${bookId}`, { cookie: owner })).text()).not.toContain('Read in the family');
    expect(await (await call('app', '/api/notes/all', { cookie: reader })).text()).toContain('Read in the family');

    // Nothing about it can be changed or removed by them.
    const [was] = await sql.begin(async (tx) => (await tx`select set_config('app.system', 'on', true)`, tx`select title, finished_at, updated_at from books where id = ${bookId}`));
    expect(await status(`/api/books/${bookId}`, { method: 'PATCH', body: JSON.stringify({ title: 'Mine now' }), cookie: reader })).toBe(404);
    expect(await status(`/api/books/${bookId}`, { method: 'DELETE', cookie: reader })).toBe(404);
    expect(await status(`/api/books/${bookId}/hash`, { method: 'PUT', body: JSON.stringify({ fileHash: 'a'.repeat(32) }), cookie: reader })).toBe(404);
    const [is] = await sql.begin(async (tx) => (await tx`select set_config('app.system', 'on', true)`, tx`select title, finished_at, updated_at from books where id = ${bookId}`));
    expect(is).toEqual(was);

    // Switched off (or Plus over): closed. Back on: open again.
    await setting({ family: 'off' });
    expect(await status(`/api/books/${bookId}/key`, { cookie: reader })).toBe(403);
    expect(await status(`/api/books/${bookId}/file`, { cookie: reader })).toBe(403);
    expect((await shelf(reader)).some((b) => b.id === bookId)).toBe(false);
    await setting({ family: 'everyone' });
    expect(await status(`/api/books/${bookId}/key`, { cookie: reader })).toBe(200);

    // Not shared any more, shared again, then out of the family.
    expect(await share(false)).toBe(200);
    expect(await status(`/api/books/${bookId}/key`, { cookie: reader })).toBe(404);
    expect(await share(true)).toBe(200);
    expect((await family(owner)).members[0]).toMatchObject({ joined: true, books: 1 });
    expect(await status(`/api/family/members/${member}`, { method: 'DELETE', cookie: reader })).toBe(200);
    expect(await status(`/api/books/${bookId}/key`, { cookie: reader })).toBe(404);
    expect(await status(`/api/books/${bookId}/file`, { cookie: reader })).toBe(404);

    // Six places, however fast they are asked for.
    const many = await Promise.all(Array.from({ length: 7 }, (_, i) => invite(`m${i}@example.com`)));
    expect(many.filter((r) => r.status === 201)).toHaveLength(5);
    expect((await family(owner)).members).toHaveLength(5);
    for (const m of (await family(owner)).members) await status(`/api/family/members/${m.id}`, { method: 'DELETE', cookie: owner });
    await setting({ family: 'off' });
  });

  it('runs a book club that hides what is ahead', async () => {
    const setting = (body: object) => call('admin', '/admin/api/admin/settings/features', { method: 'PUT', body: JSON.stringify(body), cookie: admin, access: 'owner@example.com' });
    const go = (path: string, cookie: string, body?: object, method = body ? 'POST' : 'GET') => call('app', `/api/clubs${path}`, { method, body: body && JSON.stringify(body), cookie });
    type Club = { notes: { id: string; quote: string; note: string; by: string; progress: number }[]; ahead: number; next: number | null; members: { id: string; name: string; progress: number; you: boolean }[]; organiser: boolean; bookId: string | null };
    const see = async (id: string, cookie: string) => (await (await go(`/${id}`, cookie)).json()) as Club;
    const read = (progress: number, cookie = owner) => call('app', `/api/books/${bookId}/progress`, { method: 'PUT', body: JSON.stringify({ locator: 'x', progress }), cookie });
    expect((await go('', owner, { bookId })).status).toBe(403); // Off.
    await setting({ clubs: 'plus' });
    await read(0.5);

    const started = await go('', owner, { bookId, name: 'Olive' });
    expect(started.status, await started.clone().text()).toBe(201);
    const { id, code } = (await started.json()) as { id: string; code: string };
    expect(code).toMatch(/^[\w-]{22}$/);
    expect(JSON.stringify(await sql.begin(async (tx) => (await tx`select set_config('app.system', 'on', true)`, tx`select * from clubs`)))).not.toContain(code);

    // Nobody sees it without the link.
    expect((await go(`/${id}`, reader)).status).toBe(404);
    expect((await go(`/${id}/notes`, reader, { id: crypto.randomUUID(), note: 'hi' })).status).toBe(404);
    expect((await go('/look', reader, { code: 'A'.repeat(22) })).status).toBe(404);
    const look = await (await go('/look', reader, { code })).text();
    expect(look).not.toContain('@');
    expect(JSON.parse(look)).toMatchObject({ id, joined: false });
    expect((await go('/join', reader, { code, bookId })).status).toBe(404); // Not a book of theirs.
    expect((await go('/join', reader, { code, bookId: null, name: 'Rae' })).status).toBe(201);
    expect((await go('/join', reader, { code, bookId: null })).status).toBe(201); // Twice is once.
    expect((await see(id, reader)).members).toHaveLength(2);
    expect(JSON.stringify(await see(id, reader))).not.toContain('@example.com');

    // Notes ahead are counted, never sent.
    const note = async (cookie: string, n: object) => {
      const nid = crypto.randomUUID();
      const r = await go(`/${id}/notes`, cookie, { id: nid, ...n });
      return { id: nid, status: r.status };
    };
    const early = await note(owner, { note: 'An early thought', progress: 0 });
    const late = await note(owner, { quote: 'The butler did it', note: 'I knew', progress: 0.4 });
    expect([early.status, late.status]).toEqual([201, 201]);
    const before = await see(id, reader);
    expect(before.notes.map((n) => n.id)).toEqual([early.id]);
    expect(before).toMatchObject({ ahead: 1 });
    expect(before.next).toBeCloseTo(0.4);
    expect(JSON.stringify(before)).not.toContain('butler');
    expect((await note(reader, { note: 'What?', parentId: late.id })).status).toBe(404);
    expect((await note(reader, { note: 'Agreed', parentId: early.id })).status).toBe(201);
    expect((await see(id, owner)).notes.map((n) => n.note)).toContain('Agreed');
    // As they read on, it opens. Going back hides nothing.
    const far = (p: number) => sql.begin(async (tx) => (await tx`select set_config('app.system', 'on', true)`, tx`update club_members set progress = ${p} where club_id = ${id} and progress = 0`));
    await far(0.41);
    expect((await see(id, reader)).notes.map((n) => n.id)).toContain(late.id);
    await read(0.1);
    expect((await see(id, owner)).members.find((m) => m.you)!.progress).toBeCloseTo(0.5);

    // How much of the book can go in, together.
    const long = await Promise.all(Array.from({ length: 15 }, () => note(reader, { quote: 'q'.repeat(400), progress: 0.2 })));
    expect(long.filter((n) => n.status === 201)).toHaveLength(12);
    expect((await note(reader, { quote: 'q'.repeat(401), progress: 0.2 })).status).toBe(400);
    expect((await note(reader, { note: 'Without a quote', progress: 0.2 })).status).toBe(201);

    // Reported: gone for the reader, seen by staff, taken down for all.
    expect((await go(`/${id}/notes/${late.id}/report`, reader, {})).status).toBe(200);
    expect((await see(id, reader)).notes.map((n) => n.id)).not.toContain(late.id);
    expect((await see(id, owner)).notes.map((n) => n.id)).toContain(late.id);
    const staff = (path: string, init: object = {}) => call('admin', `/admin/api/admin${path}`, { cookie: admin, access: 'owner@example.com', ...init });
    expect(((await (await staff('/reports')).json()) as { reports: { id: string; reports: number }[] }).reports).toMatchObject([{ id: late.id, reports: 1 }]);
    expect((await staff(`/reports/${late.id}`, { method: 'POST', body: JSON.stringify({ remove: true }) })).status).toBe(200);
    expect((await see(id, owner)).notes.map((n) => n.id)).not.toContain(late.id);

    // Only one's own note, and only the starter can end it, invite or take someone out.
    expect((await go(`/${id}/notes/${early.id}`, reader, undefined, 'DELETE')).status).toBe(404);
    expect((await go(`/${id}`, reader, undefined, 'DELETE')).status).toBe(404);
    expect((await go(`/${id}/link`, reader, {})).status).toBe(404);
    const { members } = await see(id, owner);
    const [olive, rae] = [members.find((m) => m.you)!.id, members.find((m) => !m.you)!.id];
    expect((await go(`/${id}/members/${olive}`, reader, undefined, 'DELETE')).status).toBe(409);
    expect((await go(`/${id}/members/${rae}`, owner, undefined, 'DELETE')).status).toBe(200);
    expect((await go(`/${id}`, reader)).status).toBe(404);
    expect((await see(id, owner)).notes.every((n) => n.by === olive)).toBe(true);
    expect((await go('/join', reader, { code, bookId: null })).status).toBe(404); // The old link is closed.
    const fresh = ((await (await go(`/${id}/link`, owner, {})).json()) as { code: string }).code;
    expect((await go('/join', reader, { code: fresh, bookId: null })).status).toBe(201);
    await sql.begin(async (tx) => (await tx`select set_config('app.system', 'on', true)`, tx`update clubs set code_expires_at = now() - interval '1 minute'`));
    expect((await go('/look', reader, { code: fresh })).status).toBe(404);
    expect((await go(`/${id}/members/${rae}`, reader, undefined, 'DELETE')).status).toBe(200); // Leaves by themselves.
    expect((await go(`/${id}`, owner, undefined, 'DELETE')).status).toBe(200);
    await setting({ clubs: 'off' });
  });

  it('gives a reader an author\'s book once per link, and keeps it theirs', async () => {
    const store = (env.BOOKS as unknown as { objects: Map<string, Uint8Array> }).objects;
    const staff = (path: string, body: object, method = 'POST') => call('admin', `/admin/api/admin${path}`, { method, body: JSON.stringify(body), cookie: admin, access: 'owner@example.com' });
    const go = (path: string, cookie: string, body?: object, method = body ? 'POST' : 'GET') => call('app', `/api${path}`, { method, body: body && JSON.stringify(body), cookie });
    const before = store.size;
    const publish = async (cookie: string, id: string | null, over: object = {}, fill = 1) => {
      const start = await go('/books', cookie, { format: 'epub', title: 'Leagues', authors: 'J. Verne', size: 1000, publish: { id }, ...over });
      if (start.status !== 201) return { status: start.status, id: '', key: '' };
      const s = (await start.json()) as { id: string; key: string };
      const body = new Uint8Array(1016).fill(fill);
      expect((await call('app', `/api/books/${s.id}/parts/1`, { method: 'PUT', body, cookie, headers: { 'Content-Length': '1016' } })).status).toBe(200);
      const done = await go(`/books/${s.id}/complete`, cookie, {});
      expect(done.status, await done.clone().text()).toBe(200);
      return { status: 201, key: s.key, upload: s.id, id: ((await done.json()) as { editionId: string }).editionId };
    };
    type Row = { id: string; title: string; made: number; claimed: number; open: boolean; sizeBytes: number };
    const list = async () => (await (await go('/published', reader)).json()) as { books: Row[]; used: number };
    const [r] = await sql`select id from users where email = 'new@example.com'`;

    // Only when switched on, and only for someone staff approved.
    expect((await publish(reader, null)).status).toBe(403);
    await staff('/settings/features', { authors: 'everyone' }, 'PUT');
    expect((await publish(reader, null)).status).toBe(403);
    expect((await go('/published', reader)).status).toBe(403);
    expect((await staff(`/users/${r!.id}/author`, { on: true })).status).toBe(200);
    expect((await publish(reader, null, { size: 200_000_001 })).status).toBe(409);
    // A cancelled upload leaves nothing.
    const draft = (await (await go('/books', reader, { format: 'epub', title: 'Draft', size: 1000, publish: { id: null } })).json()) as { id: string };
    expect((await go(`/books/${draft.id}`, reader, undefined, 'DELETE')).status).toBe(200);
    expect(await list()).toMatchObject({ books: [], used: 0 });

    const first = await publish(reader, null);
    expect(await list()).toMatchObject({ books: [{ id: first.id, title: 'Leagues', made: 0 }], used: 1000 });
    const { codes } = (await (await go(`/published/${first.id}/links`, reader, { count: 3 })).json()) as { codes: string[] };
    expect(new Set(codes).size).toBe(3);
    expect(JSON.stringify(await sql.begin(async (tx) => (await tx`select set_config('app.system', 'on', true)`, tx`select * from claims`)))).not.toContain(codes[0]);
    // Another author has no business with it.
    for (const [path, body, method] of [[`/published/${first.id}/links`, { count: 1 }, 'POST'], [`/published/${first.id}`, { open: false }, 'PATCH'], [`/published/${first.id}`, undefined, 'DELETE']] as const) expect((await go(path, owner, body, method)).status).toBe(404);
    expect(((await (await go(`/published/${first.id}/links`, owner)).json()) as { codes: string[] }).codes).toEqual([]);
    expect((await publish(owner, first.id)).status).toBe(404);

    // One link, one reader.
    expect((await go('/claims', owner, { code: 'A'.repeat(22) })).status).toBe(404);
    expect(await (await go('/claims/look', owner, { code: codes[0]! })).json()).toMatchObject({ title: 'Leagues', authors: 'J. Verne', bookId: null });
    const took = await go('/claims', owner, { code: codes[0]! });
    expect(took.status, await took.clone().text()).toBe(201);
    const copy = ((await took.json()) as { id: string }).id;
    expect((await go('/claims', reader, { code: codes[0]! })).status).toBe(201); // The author has it already; nothing is used.
    expect(((await (await go('/claims', owner, { code: codes[1]! })).json()) as { id: string }).id).toBe(copy);
    expect((await list()).books[0]).toMatchObject({ made: 3, claimed: 1 });
    const unused = ((await (await go(`/published/${first.id}/links`, reader)).json()) as { codes: string[] }).codes;
    expect(unused.toSorted()).toEqual(codes.slice(1).toSorted());
    // The same file and key as the author put up, taking none of the reader's space.
    const open = async (id: string, cookie: string) => (await (await go(`/books/${id}/key`, cookie)).json()) as { key: string; sealedAs: string; source: string };
    expect(await open(copy, owner)).toMatchObject({ key: first.key, sealedAs: first.upload, source: 'From the author' });
    expect(new Uint8Array(await (await go(`/books/${copy}/file`, owner)).arrayBuffer())[0]).toBe(1);
    expect(store.size).toBe(before + 1);

    // A new version reaches every copy, and the old file goes.
    expect((await publish(reader, first.id, { format: 'pdf' })).status).toBe(400);
    const second = await publish(reader, first.id, { size: 1000 }, 7);
    expect(second.id).toBe(first.id);
    expect(await open(copy, owner)).toMatchObject({ key: second.key, sealedAs: second.upload });
    expect(second.key).not.toBe(first.key);
    expect(new Uint8Array(await (await go(`/books/${copy}/file`, owner)).arrayBuffer())[0]).toBe(7);
    expect(store.size).toBe(before + 1);

    // Stopped: new claims wait, what someone has is theirs, also after they deleted it by mistake.
    expect((await go(`/published/${first.id}`, reader, { open: false }, 'PATCH')).status).toBe(200);
    expect((await go(`/books/${copy}`, owner, undefined, 'DELETE')).status).toBe(200);
    expect(store.size).toBe(before + 1); // Their copy went, the file did not.
    expect((await go('/claims', owner, { code: codes[2]! })).status).toBe(410);
    const again = ((await (await go('/claims', owner, { code: codes[0]! })).json()) as { id: string }).id;
    expect((await go(`/published/${first.id}`, reader, undefined, 'DELETE')).status).toBe(409);
    expect((await call('admin', `/admin/api/admin/files/${again}`, { method: 'DELETE', body: JSON.stringify({ reason: 'test' }), cookie: admin, access: 'owner@example.com' })).status).toBe(404);

    // Taken down: the file is gone, the entry says so.
    expect((await staff(`/published/${first.id}/take-down`, { reason: 'Not theirs' })).status).toBe(200);
    expect(store.size).toBe(before);
    const gone = await go(`/books/${again}/key`, owner);
    expect(gone.status).toBe(410);
    expect((await go('/claims', owner, { code: codes[2]! })).status).toBe(410);
    expect((await go(`/books/${again}`, owner, undefined, 'DELETE')).status).toBe(200);
    // One nobody claimed: it goes with the author's account, in the last tests here.
    await publish(reader, null, { title: 'Unclaimed' });
    expect(store.size).toBe(before + 1);
    await sql`update app_settings set features = '{}'`;
  });

  describe('translation and AI help', () => {
    const post = (path: string, body: object, cookie: string) => call('app', path, { ...json(body), cookie });
    const staff = (path: string, method = 'GET', body?: object) => call('admin', `/admin/api/admin/ai${path}`, { method, body: body && JSON.stringify(body), cookie: admin, access: 'owner@example.com' });
    const jobs = async (change: object) => staff('/jobs', 'PUT', { ...((await (await staff('')).json()) as { jobs: object }).jobs, ...change });
    const add = async (body: object) => {
      const res = await staff('/services', 'POST', body);
      return { status: res.status, body: (await res.json()) as { id: string; message: string } };
    };
    const WORKERS = { tag: 'workers-ai', name: 'Cloudflare', own: false, room: 56_000 };
    let azure = '';
    const tools = async (cookie: string) => ((await (await call('app', '/api/me', { cookie })).json()) as { user: { tools: { ai: { tag: string }; translate: { tag: string } } } }).user.tools;
    const asks: { model: string; input: { messages: { role: string; content: string }[] } }[] = [];
    let think: () => unknown = () => ({ choices: [{ message: { content: '**Ahab** wants the whale.' } }] });
    let stranger = '';

    it('stays off until an admin switches it on, with a key', async () => {
      stranger = (await signIn('app', 'fourth@example.com')).cookie;
      env.AI = { run: async (model: string, input: never) => (asks.push({ model, input }), think()) } as unknown as Ai;
      expect(await tools(owner)).toEqual({ translate: false, ai: false });
      expect((await post('/api/translate', { text: 'Hello', to: 'fr' }, owner)).status).toBe(403);
      expect((await post('/api/ai', { bookId, kind: 'recap', text: 'Once.' }, owner)).status).toBe(403);
      const ms = { kind: 'azure-translator', name: 'Microsoft', region: 'southeastasia', key: 'azure-translate-test' };
      expect((await add({ ...ms, key: '' })).status).toBe(400);
      expect((await add({ ...ms, region: 'evil.example/x' })).status).toBe(400);
      answer = () => new Response('{"error":"secret detail"}', { status: 401 });
      const refused = await add(ms);
      expect(refused).toMatchObject({ status: 400, body: { message: 'Microsoft did not accept this key.' } });
      expect(((await (await staff('')).json()) as { services: { kind: string }[] }).services.filter((s) => s.kind === ms.kind)).toHaveLength(0); // Nothing was saved.
      answer = () => Response.json([{ translations: [{ text: 'Bonjour' }] }]);
      azure = (await add(ms)).body.id;
      expect((await jobs({ translateAccess: 'plus', aiAccess: 'plus', translateService: azure })).status).toBe(200);
      outside.length = 0;
      const both = { translate: { tag: `${azure}.1`, name: 'Microsoft', own: false, room: 56_000 }, ai: WORKERS };
      expect(await tools(owner)).toEqual(both);
      expect(await tools(reader)).toEqual(both); // Plus
      expect(await tools(stranger)).toEqual({ translate: false, ai: false });
      expect((await post('/api/translate', { text: 'Hello', to: 'fr' }, stranger)).status).toBe(403);
      expect((await post('/api/ai', { bookId, kind: 'recap', text: 'Once.' }, stranger)).status).toBe(403);
      expect((await call('app', '/api/ai', json({ bookId, kind: 'recap', text: 'Once.' }))).status).toBe(401);
      expect((await call('admin', '/admin/api/translate', { ...json({ text: 'Hello', to: 'fr' }), cookie: admin, access: 'owner@example.com' })).status).toBe(404);
      expect(outside.filter((o) => o.url.includes('translator'))).toHaveLength(0);
      expect(asks).toHaveLength(0);
    });

    it('translates only the picked words, within an allowance', async () => {
      outside.length = 0;
      answer = () => Response.json([{ detectedLanguage: { language: 'en' }, translations: [{ text: 'Bonjour', to: 'fr' }] }]);
      expect(await (await post('/api/translate', { text: 'Hello', to: 'fr', service: `${azure}.1` }, reader)).json()).toEqual({ text: 'Bonjour', from: 'en' });
      expect(outside[0]!.url).toBe('https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&textType=plain&to=fr');
      expect(outside[0]!.body).toEqual([{ Text: 'Hello' }]);
      expect(outside[0]!.headers.get('Ocp-Apim-Subscription-Key')).toBe('azure-translate-test');
      for (const bad of [{ text: 'Hello', to: 'fr&to=de' }, { text: '', to: 'fr' }, { text: 'a'.repeat(3001), to: 'fr' }]) expect((await post('/api/translate', { ...bad, service: `${azure}.1` }, reader)).status).toBe(400);
      expect((await post('/api/translate', { text: 'Hello', to: 'fr', service: 'workers-ai' }, reader)).status).toBe(409);
      answer = () => new Response('{"error":{"message":"secret detail"}}', { status: 403 });
      const full = await post('/api/translate', { text: 'Hello', to: 'fr', service: `${azure}.1` }, reader);
      expect(full.status).toBe(503);
      expect(await full.text()).not.toContain('secret detail');
      await sql`update rate_limits set count = 99998 where key like 'translate:%'`;
      const n = outside.length;
      expect((await post('/api/translate', { text: 'Hello', to: 'fr', service: `${azure}.1` }, reader)).status).toBe(429);
      answer = () => Response.json([{ translations: [{ text: 'Si' }] }]);
      expect((await post('/api/translate', { text: 'So', to: 'fr', service: `${azure}.1` }, reader)).status).toBe(200); // What still fits goes through.
      expect(outside).toHaveLength(n + 1);
    });

    it('answers from the text it is given, for the reader\'s own book only', async () => {
      const say = (body: object, cookie = owner) => post('/api/ai', { bookId, kind: 'recap', text: 'Call me Ishmael.', service: 'workers-ai', ...body }, cookie);
      expect(await (await say({})).json()).toEqual({ text: 'Ahab wants the whale.' });
      const [system, user] = asks[0]!.input.messages;
      expect(system!.role).toBe('system');
      expect(system!.content).not.toContain('Ishmael');
      expect(user!.content).toMatch(/<<([0-9a-f-]{36})>>\nCall me Ishmael\.\n<<\1>>/);
      expect(JSON.stringify(asks[0])).not.toMatch(/tools"|owner@example/);
      expect((await say({}, reader)).status).toBe(404); // Not in their library.
      expect((await say({ kind: 'ask' })).status).toBe(400);
      expect((await say({ text: 'a'.repeat(60_001) })).status).toBe(400);
      expect((await say({ kind: 'ask', question: 'Who is he?' })).status).toBe(200);
      expect(asks[1]!.input.messages[1]!.content).toContain('Question: Who is he?');
      expect(asks).toHaveLength(2);
    });

    it('stops at the daily limits, and says so when Cloudflare does', async () => {
      const say = (cookie = owner) => post('/api/ai', { bookId, kind: 'recap', text: 'Call me Ishmael.', service: 'workers-ai' }, cookie);
      think = () => {
        throw new Error('3036: you have used up your daily free allocation of 10,000 neurons');
      };
      const spent = await say();
      expect(spent.status).toBe(503);
      expect(((await spent.json()) as { message: string }).message).toContain('today');
      think = () => ({ choices: [{ message: { content: '' } }] });
      expect((await say()).status).toBe(503);
      await sql`update rate_limits set count = 8999 where key like 'ai-all:%'`;
      const n = asks.length;
      expect((await say()).status).toBe(429);
      await sql`update rate_limits set count = 0 where key like 'ai-all:%'`;
      await sql`update rate_limits set count = 20 where key like 'ai:%'`;
      expect((await say()).status).toBe(429);
      expect(asks).toHaveLength(n);
      await sql`update rate_limits set count = 0 where key like 'ai:%'`;
      await sql`update rate_limits set count = 200 where key like 'ai-site:%'`;
      expect((await say()).status).toBe(429);
      await sql`delete from rate_limits where key like 'ai%'`;
    });

    it('uses an AI the owner added, at home behind a tunnel', async () => {
      const home = { kind: 'ollama', name: 'Home Ollama', url: 'https://ai.midnightpoetry.studio', own: true, accessId: 'abc.access', accessSecret: 'tunnel-secret', chatModel: 'qwen3:14b', maxChars: 12_000 };
      for (const url of ['http://ai.example.com', 'https://192.168.1.9', 'https://localhost', 'https://box.local', 'https://digibookapp.test', 'https://u:p@ai.example.com', 'https://ai.example.com/?x=1']) expect((await add({ ...home, url })).status, url).toBe(400);
      expect((await add({ ...home, kind: 'constructor' })).status).toBe(400);

      // Checking reads the models, tries the picked one, and says when strangers could use it too.
      outside.length = 0;
      let strangers = 200;
      answer = (o) => (o.url.endsWith('/models') ? (o.headers.has('CF-Access-Client-Id') ? Response.json({ data: [{ id: 'qwen3:14b' }, { id: 'gemma3' }] }) : new Response(null, { status: strangers })) : Response.json({ choices: [{ message: { content: '<think>hm</think>Hello' } }] }));
      const check = async (b: object) => (await staff('/services/check', 'POST', b)).json();
      expect(await check({ ...home, chatModel: '' })).toMatchObject({ models: ['gemma3', 'qwen3:14b'], ms: null, open: true });
      strangers = 302;
      expect(await check(home)).toMatchObject({ ms: expect.any(Number), open: false });
      const chat = outside.find((o) => o.url.endsWith('/chat/completions'))!;
      expect(chat.url).toBe('https://ai.midnightpoetry.studio/v1/chat/completions');
      expect(chat.headers.get('CF-Access-Client-Secret')).toBe('tunnel-secret');

      const { id } = (await add(home)).body;
      const [row] = await sql`select count(*)::int as n from ai_services`;
      expect(row!.n).toBe(0); // Without the system role nothing shows.
      const seen = await (await staff('')).text();
      expect(seen).toContain('Home Ollama');
      expect(seen).not.toMatch(/tunnel-secret|azure-translate-test|Enc"/);
      const [log] = await sql`select string_agg(metadata::text, '') as t from audit_events where action like 'ai.%'`;
      expect(log!.t).not.toMatch(/tunnel-secret|azure-translate-test/);

      expect((await jobs({ aiService: id, translateService: id })).status).toBe(200);
      expect((await tools(owner)).ai).toEqual({ tag: `${id}.1`, name: 'Home Ollama', own: true, room: 12_000 });
      const say = (service: string, text = 'Call me Ishmael.') => post('/api/ai', { bookId, kind: 'recap', text, service }, owner);
      expect((await say('workers-ai')).status).toBe(409);
      outside.length = 0;
      answer = () => Response.json({ choices: [{ message: { content: '<think>Is it a whale?</think>\n**Ahab** wants it.' } }] });
      expect(await (await say(`${id}.1`, 'x'.repeat(13_000) + 'END')).json()).toEqual({ text: 'Ahab wants it.' });
      expect(outside[0]!.body.messages[1].content).toContain('END');
      expect(outside[0]!.body.messages[1].content.length).toBeLessThan(13_000);
      answer = () => Response.json({ choices: [{ message: { content: 'Bonjour' } }] });
      expect(await (await post('/api/translate', { text: 'Hello', to: 'fr', service: `${id}.1` }, owner)).json()).toEqual({ text: 'Bonjour', from: null });
      expect(outside.at(-1)!.body.messages[0].content).toContain('into French');

      // Off for the night: readers are told, the portal shows it, and nothing goes elsewhere.
      const n = asks.length;
      answer = () => new Response('tunnel details', { status: 530 });
      const down = await say(`${id}.1`);
      expect(down.status).toBe(503);
      expect(await down.text()).toMatch(/Home Ollama isn't answering/);
      expect(asks).toHaveLength(n);
      const status = async () => ((await (await staff('')).json()) as { services: { id: string; ok: boolean }[] }).services.find((s) => s.id === id)!.ok;
      expect(await status()).toBe(false);

      // A saved secret stays with its address, and a redirect is never followed.
      outside.length = 0;
      expect((await add({ ...home, id, url: 'https://cdn.example.net', accessSecret: '' })).status).toBe(400);
      expect(outside).toHaveLength(0);
      answer = () => new Response(null, { status: 302, headers: { Location: 'https://cdn.example.net/' } });
      expect((await add({ ...home, id, accessSecret: '' })).status).toBe(400);
      expect(outside).toHaveLength(1);

      // Renamed: readers are asked again. Same service with another model: they are not.
      answer = () => Response.json({ choices: [{ message: { content: 'Hello' } }] });
      expect((await add({ ...home, id, accessSecret: '', chatModel: 'gemma3' })).status).toBe(200);
      expect((await tools(owner)).ai.tag).toBe(`${id}.1`);
      expect(await status()).toBe(true);
      expect((await add({ ...home, id, accessSecret: '', name: 'Basement' })).status).toBe(200);
      expect((await tools(owner)).ai.tag).toBe(`${id}.2`);
      expect(outside.at(-1)!.headers.get('CF-Access-Client-Secret')).toBe('tunnel-secret');

      expect((await staff(`/services/${id}`, 'DELETE')).status).toBe(409); // In use.
      await jobs({ aiService: null, translateService: null });
      expect((await staff(`/services/${id}`, 'DELETE')).status).toBe(200);
    });

    it('speaks to OpenAI and Claude the way each wants it', async () => {
      outside.length = 0;
      answer = (o) => (o.url.endsWith('/speech') ? new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'audio/mpeg' } }) : Response.json(o.url.includes('anthropic') ? { content: [{ type: 'thinking' }, { type: 'text', text: 'Hi' }] } : { choices: [{ message: { content: 'Hi' } }] }));
      expect((await add({ kind: 'openai', name: 'OpenAI', key: 'sk-o', chatModel: 'm', speechModel: 't', voices: ['alloy'] })).status).toBe(201);
      expect((await add({ kind: 'claude', name: 'Claude', key: 'sk-c', chatModel: 'm', url: 'https://cdn.example.net' })).status).toBe(201);
      expect(outside.map((o) => o.url)).toEqual(['https://api.openai.com/v1/chat/completions', 'https://api.openai.com/v1/audio/speech', 'https://api.anthropic.com/v1/messages']);
      expect(outside[0]!.headers.get('Authorization')).toBe('Bearer sk-o');
      expect(outside[0]!.body).toMatchObject({ max_completion_tokens: 4000 });
      expect(outside[0]!.body).not.toHaveProperty('temperature');
      expect(outside[2]!.headers.get('x-api-key')).toBe('sk-c');
      expect(outside[2]!.headers.has('Authorization')).toBe(false);
    });

    it('lists the voices of a home server and lets the owner hear one', async () => {
      const home = { kind: 'kokoro', name: 'Kokoro', url: 'https://ai.midnightpoetry.studio', own: true, speechModel: 'kokoro' };
      outside.length = 0;
      answer = (o) =>
        o.url.endsWith('/audio/voices') ? Response.json({ voices: [{ id: 'af_bella', name: 'af_bella' }, { id: 'jm_kumo' }, { id: '<b>' }] }) : o.url.endsWith('/speech') ? new Response(new Uint8Array([1, 2]), { headers: { 'Content-Type': 'audio/mpeg' } }) : new Response(null, { status: 404 });
      expect(await (await staff('/services/check', 'POST', home)).json()).toMatchObject({ models: [], voices: ['af_bella', 'jm_kumo'], ms: expect.any(Number) });
      const heard = await staff('/services/voice', 'POST', { ...home, voice: 'jm_kumo' });
      expect(heard.headers.get('Content-Type')).toBe('audio/mpeg');
      expect((await heard.arrayBuffer()).byteLength).toBe(2);
      expect(outside.at(-1)!.body).toMatchObject({ voice: 'jm_kumo', input: expect.stringContaining('本') });
      expect((await staff('/services/voice', 'POST', { ...home, voice: '<b>' })).status).toBe(400);
      // Locked by Cloudflare Access without a token: says so, not that a voice is missing.
      answer = () => new Response(null, { status: 302, headers: { Location: 'https://team.cloudflareaccess.com/' } });
      expect(await (await staff('/services/check', 'POST', home)).text()).toMatch(/Service Auth/);
    });

    it('lets only the owner add services', async () => {
      await sql`update users set role = 'admin' where email = 'owner@example.com'`;
      expect((await staff('/services/check', 'POST', { kind: 'openai', name: 'x', key: 'k' })).status).toBe(403);
      expect((await add({ kind: 'openai', name: 'x', key: 'k', chatModel: 'm' })).status).toBe(403);
      expect((await staff('/services/voice', 'POST', { kind: 'openai', name: 'x', key: 'k', speechModel: 't', voice: 'alloy' })).status).toBe(403);
      await sql`update users set role = 'owner' where email = 'owner@example.com'`;
    });
  });

  it('deletes an account only with a typed confirmation', async () => {
    expect((await call('app', '/api/me/delete', { ...json({ email: 'wrong@example.com' }), cookie: reader })).status).toBe(400);
    env.STRIPE_SECRET_KEY = 'sk_test';
    const r = await call('app', '/api/me/delete', { ...json({ email: 'NEW@example.com' }), cookie: reader });
    expect(r.status, await r.clone().text()).toBe(200);
    // The Plus subscription is cancelled at Stripe before anything is deleted.
    expect(stripeCalls).toContain('DELETE subscriptions/sub_1');
    expect(await sql`select id from users where email = 'new@example.com'`).toHaveLength(0);
    expect((await call('app', '/api/me', { cookie: reader })).status).toBe(401);
  });

  it('deletes a book and its file', async () => {
    const r = await call('app', `/api/books/${bookId}`, { method: 'DELETE', cookie: owner });
    expect(r.status).toBe(200);
    expect((env.BOOKS as unknown as { objects: Map<string, Uint8Array> }).objects.size).toBe(0);
    const [ev] = await sql`select count(*)::int as n from audit_events where action in ('book.upload', 'book.delete')`;
    expect(ev!.n).toBe(6); // This book, the audiobook, and two copies of the author's book.
  });
});
