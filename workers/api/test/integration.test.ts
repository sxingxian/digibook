// End-to-end checks of sign-up, sign-in and the admin gates against a real PostgreSQL.
// Runs when TEST_DATABASE_URL is set (pnpm db:test sets it after migrating a throwaway database).
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import type { Env } from '../src/env';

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
};

const pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

let mail: { to: string; html: string }[] = [];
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

/** Requests a magic link, follows it, and returns the session cookie. */
async function signIn(surface: 'app' | 'admin', email: string, access?: string): Promise<{ status: number; cookie: string; setCookie?: string; error?: string }> {
  mail = [];
  // A different address each time: the sign-in rate limit (5 links per 10 minutes per address) is tested separately.
  const ip = `198.51.100.${++ipCounter}`;
  const res = await call(surface, `${surface === 'admin' ? '/admin' : ''}/api/auth/sign-in/magic-link`, { method: 'POST', body: JSON.stringify({ email, callbackURL: '/' }), access, ip });
  if (res.status !== 200) return { status: res.status, cookie: '' };
  const link = /href="([^"]+)"/.exec(mail[0]!.html)![1]!.replace(/&#38;/g, '&');
  const verify = await call(surface, new URL(link).pathname + new URL(link).search, { access, redirect: 'manual', ip });
  const cookie = verify.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const loc = verify.headers.get('Location') ?? '';
  return { status: verify.status, cookie, setCookie: verify.headers.getSetCookie().join('\n'), error: new URL(loc, APP).searchParams.get('error') ?? undefined };
}

describe.skipIf(!url)('API against PostgreSQL', () => {
  const sql = postgres(url ?? 'postgres://x', { max: 1, onnotice: () => {} });

  beforeAll(() => {
    vi.stubGlobal('fetch', async (input: RequestInfo, init?: RequestInit) => {
      const u = typeof input === 'string' ? input : input.url;
      if (u.startsWith('https://api.resend.com/')) {
        const b = JSON.parse(String(init?.body));
        mail.push({ to: b.to[0], html: b.html });
        return new Response('{}');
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
    const [ev] = await sql`select action from audit_events where action = 'auth.sign_in'`;
    expect(ev).toBeTruthy();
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

  it('rate-limits magic links per address', async () => {
    const codes = [];
    for (let i = 0; i < 7; i++) {
      const r = await call('app', '/api/auth/sign-in/magic-link', { method: 'POST', body: JSON.stringify({ email: 'new@example.com' }), ip: '192.0.2.99' });
      codes.push(r.status);
    }
    expect(codes.slice(0, 5).every((c) => c === 200)).toBe(true);
    expect(codes.at(-1)).toBe(429);
  });

  it('does not let a reader into admin calls', async () => {
    const r = await signIn('admin', 'new@example.com', 'new@example.com');
    expect(r.cookie).not.toContain('session_token');
  });
});
