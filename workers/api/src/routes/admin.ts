import { appSettings, auditEvents, invites, sessions, users } from '@digibook/db';
import { and, desc, eq, gte, ilike, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { audit } from '../audit';
import { linkEmail, sendEmail } from '../email';
import { fail, type AppEnv } from '../http';
import { isFresh, isStaff, parseDomains } from '../policy';

export const adminRoutes = new Hono<AppEnv>();
type C = Context<AppEnv>;

const PAGE = 50;
const uuid = z.string().uuid();

// Every admin call: admin site, admin session, staff role, and the Cloudflare Access identity is this same person.
adminRoutes.use('*', async (c, next) => {
  const me = c.get('me')!;
  if (c.get('surface') !== 'admin' || me.session.surface !== 'admin') fail(403, 'forbidden', 'Not allowed.');
  if (!isStaff(me.user.role)) fail(403, 'forbidden', 'This account is not an admin.');
  if (c.get('accessEmail') !== me.user.email.toLowerCase()) fail(403, 'access_mismatch', 'Your Cloudflare Access sign-in does not match this account.');
  await next();
});

const actor = (c: C) => ({ id: c.get('me')!.user.id, role: c.get('me')!.user.role });

/** Steps that change people or settings need a sign-in from the last 15 minutes. The portal then asks for the passkey. */
function requireFresh(c: C) {
  if (!isFresh(new Date(c.get('me')!.session.createdAt))) fail(403, 'reauth_required', 'Confirm with your passkey to continue.');
}

async function body<T extends z.ZodType>(c: C, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) fail(400, 'invalid', 'Check the fields and try again.');
  return parsed.data;
}

// ===== Overview =====

adminRoutes.get('/overview', async (c) => {
  const db = c.get('db');
  const since14 = new Date(Date.now() - 14 * 86400_000);
  const since1 = new Date(Date.now() - 86400_000);
  const [counts] = await db
    .select({
      total: sql<number>`count(*)::int`,
      staff: sql<number>`count(*) filter (where ${users.role} in ('admin','owner'))::int`,
      suspended: sql<number>`count(*) filter (where ${users.banned})::int`,
      new14: sql<number>`count(*) filter (where ${users.createdAt} >= ${since14.toISOString()})::int`,
    })
    .from(users);
  const [active] = await db
    .select({ n: sql<number>`count(distinct ${sessions.userId})::int` })
    .from(sessions)
    .where(and(eq(sessions.surface, 'app'), gte(sessions.updatedAt, new Date(Date.now() - 30 * 86400_000))));
  const perDay = await db
    .select({ day: sql<string>`to_char(date_trunc('day', ${users.createdAt} at time zone 'Asia/Singapore'), 'YYYY-MM-DD')`, n: sql<number>`count(*)::int` })
    .from(users)
    .where(gte(users.createdAt, since14))
    .groupBy(sql`1`);
  const [denied] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(auditEvents)
    .where(and(gte(auditEvents.at, since1), ne(auditEvents.result, 'ok')));
  const [settings] = await db.select({ signupMode: appSettings.signupMode, hostedStorage: appSettings.hostedStorage }).from(appSettings).limit(1);
  const [totals] = await db.execute<{ books: string; hosted_bytes: string; own_bytes: string }>(sql`select * from storage_totals()`);
  return c.json({
    counts: { ...counts, active30: active?.n ?? 0, denied24h: denied?.n ?? 0 },
    signupsPerDay: perDay,
    signupMode: settings?.signupMode,
    storage: { mode: settings?.hostedStorage ?? 'staff', books: Number(totals?.books ?? 0), hostedBytes: Number(totals?.hosted_bytes ?? 0), ownBytes: Number(totals?.own_bytes ?? 0) },
  });
});

// ===== Users =====

adminRoutes.get('/users', async (c) => {
  const q = c.req.query('q')?.trim().slice(0, 100) ?? '';
  const filter = c.req.query('filter') ?? 'all';
  const page = Math.max(0, Math.min(1000, Number(c.req.query('page')) || 0));
  const where = and(
    q ? or(ilike(users.email, `%${q.replace(/[%_\\]/g, '\\$&')}%`), ilike(users.name, `%${q.replace(/[%_\\]/g, '\\$&')}%`)) : undefined,
    filter === 'admins' ? sql`${users.role} in ('admin','owner')` : undefined,
    filter === 'suspended' ? eq(users.banned, true) : undefined,
  );
  const db = c.get('db');
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      banned: users.banned,
      banReason: users.banReason,
      createdAt: users.createdAt,
      lastActive: sql<string | null>`(select max(s.updated_at) from sessions s where s.user_id = "users"."id")`,
      passkeys: sql<number>`(select count(*)::int from passkeys p where p.user_id = "users"."id")`,
    })
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt))
    .limit(PAGE)
    .offset(page * PAGE);
  const [total] = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(where);
  return c.json({ users: rows, total: total?.n ?? 0, page, pageSize: PAGE });
});

/** Loads the target and applies the rules every user action shares. */
async function target(c: C, id: string) {
  if (!uuid.safeParse(id).success) fail(404, 'not_found', 'No such user.');
  const me = c.get('me')!.user;
  if (id === me.id) fail(400, 'self', 'You cannot do this to your own account.');
  const [u] = await c.get('db').select().from(users).where(eq(users.id, id)).limit(1);
  if (!u) fail(404, 'not_found', 'No such user.');
  if (u.role === 'owner' && me.role !== 'owner') fail(403, 'forbidden', 'Only the owner can change the owner account.');
  if (u.role === 'admin' && me.role !== 'owner') fail(403, 'forbidden', 'Only the owner can change another admin.');
  return u;
}

adminRoutes.post('/users/:id/suspend', async (c) => {
  requireFresh(c);
  const { reason } = await body(c, z.object({ reason: z.string().trim().min(3).max(300) }));
  const u = await target(c, c.req.param('id'));
  const db = c.get('db');
  await db.update(users).set({ banned: true, banReason: reason }).where(eq(users.id, u.id));
  await db.delete(sessions).where(eq(sessions.userId, u.id));
  await audit(db, c.env, c.req.raw, actor(c), 'user.suspend', { targetType: 'user', targetId: u.id, metadata: { reason } });
  return c.json({ ok: true });
});

adminRoutes.post('/users/:id/restore', async (c) => {
  requireFresh(c);
  const u = await target(c, c.req.param('id'));
  const db = c.get('db');
  await db.update(users).set({ banned: false, banReason: null }).where(eq(users.id, u.id));
  await audit(db, c.env, c.req.raw, actor(c), 'user.restore', { targetType: 'user', targetId: u.id });
  return c.json({ ok: true });
});

adminRoutes.post('/users/:id/sign-out', async (c) => {
  requireFresh(c);
  const u = await target(c, c.req.param('id'));
  const db = c.get('db');
  await db.delete(sessions).where(eq(sessions.userId, u.id));
  await audit(db, c.env, c.req.raw, actor(c), 'user.sign_out_all', { targetType: 'user', targetId: u.id });
  return c.json({ ok: true });
});

adminRoutes.post('/users/:id/role', async (c) => {
  requireFresh(c);
  if (c.get('me')!.user.role !== 'owner') fail(403, 'forbidden', 'Only the owner can change roles.');
  const { role } = await body(c, z.object({ role: z.enum(['reader', 'admin']) }));
  const u = await target(c, c.req.param('id'));
  const db = c.get('db');
  await db.update(users).set({ role }).where(eq(users.id, u.id));
  // A role change ends the person's sessions, so the new role applies from their next sign-in.
  await db.delete(sessions).where(eq(sessions.userId, u.id));
  await audit(db, c.env, c.req.raw, actor(c), 'user.role', { targetType: 'user', targetId: u.id, metadata: { from: u.role, to: role } });
  return c.json({ ok: true });
});

// ===== Invites =====

adminRoutes.get('/invites', async (c) => {
  const rows = await c
    .get('db')
    .select({ id: invites.id, email: invites.email, expiresAt: invites.expiresAt, createdAt: invites.createdAt })
    .from(invites)
    .where(and(isNull(invites.usedAt), gte(invites.expiresAt, new Date())))
    .orderBy(desc(invites.createdAt))
    .limit(200);
  return c.json({ invites: rows });
});

adminRoutes.post('/invites', async (c) => {
  const { email } = await body(c, z.object({ email: z.string().trim().toLowerCase().email().max(254) }));
  const db = c.get('db');
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing) fail(409, 'exists', 'This person already has an account.');
  const [inv] = await db
    .insert(invites)
    .values({ email, invitedBy: c.get('me')!.user.id, expiresAt: new Date(Date.now() + 14 * 86400_000) })
    .onConflictDoNothing()
    .returning({ id: invites.id });
  if (!inv) fail(409, 'exists', 'This address already has an open invite.');
  const url = `${c.env.APP_URL}/sign-in?email=${encodeURIComponent(email)}`;
  const mail = linkEmail({
    heading: "You're invited to digibook",
    body: 'digibook is a private library for your EPUB and PDF books. Sign in with this email address to create your account. The invite lasts 14 days.',
    button: 'Create your library',
    url,
    footer: "If you weren't expecting this, you can ignore it.",
  });
  let sent = true;
  try {
    await sendEmail(c.env, { to: email, subject: "You're invited to digibook", ...mail });
  } catch {
    sent = false;
  }
  await audit(db, c.env, c.req.raw, actor(c), 'invite.create', { targetType: 'invite', targetId: inv.id, metadata: { email, sent } });
  return c.json({ ok: true, sent });
});

adminRoutes.delete('/invites/:id', async (c) => {
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) fail(404, 'not_found', 'No such invite.');
  const db = c.get('db');
  const [gone] = await db.delete(invites).where(and(eq(invites.id, id), isNull(invites.usedAt))).returning({ id: invites.id });
  if (!gone) fail(404, 'not_found', 'No such invite.');
  await audit(db, c.env, c.req.raw, actor(c), 'invite.revoke', { targetType: 'invite', targetId: id });
  return c.json({ ok: true });
});

// ===== Settings =====

adminRoutes.get('/settings', async (c) => {
  const [s] = await c.get('db').select().from(appSettings).limit(1);
  return c.json({
    signupMode: s?.signupMode ?? 'invite',
    allowedDomains: s?.allowedDomains ?? [],
    hostedStorage: s?.hostedStorage ?? 'staff',
    hostedCapBytes: s?.hostedCapBytes ?? null,
    updatedAt: s?.updatedAt,
  });
});

adminRoutes.put('/settings/storage', async (c) => {
  requireFresh(c);
  const input = await body(c, z.object({ hostedStorage: z.enum(['off', 'staff', 'everyone']), hostedCapGb: z.number().positive().max(10000).nullable() }));
  const hostedCapBytes = input.hostedCapGb === null ? null : Math.round(input.hostedCapGb * 1024 ** 3);
  const db = c.get('db');
  const [before] = await db.select().from(appSettings).limit(1);
  await db.update(appSettings).set({ hostedStorage: input.hostedStorage, hostedCapBytes, updatedBy: c.get('me')!.user.id }).where(eq(appSettings.id, 1));
  await audit(db, c.env, c.req.raw, actor(c), 'settings.storage', {
    targetType: 'settings',
    metadata: { from: { mode: before?.hostedStorage, cap: before?.hostedCapBytes }, to: { mode: input.hostedStorage, cap: hostedCapBytes } },
  });
  return c.json({ ok: true, hostedStorage: input.hostedStorage, hostedCapBytes });
});

adminRoutes.put('/settings', async (c) => {
  requireFresh(c);
  const input = await body(c, z.object({ signupMode: z.enum(['open', 'invite', 'closed']), allowedDomains: z.string().max(4000) }));
  const allowedDomains = parseDomains(input.allowedDomains);
  if (!allowedDomains) fail(400, 'invalid_domains', 'Enter domains like example.com, separated by commas.');
  const db = c.get('db');
  const [before] = await db.select().from(appSettings).limit(1);
  await db.update(appSettings).set({ signupMode: input.signupMode, allowedDomains, updatedBy: c.get('me')!.user.id }).where(eq(appSettings.id, 1));
  await audit(db, c.env, c.req.raw, actor(c), 'settings.signup', {
    targetType: 'settings',
    metadata: { from: { mode: before?.signupMode, domains: before?.allowedDomains }, to: { mode: input.signupMode, domains: allowedDomains } },
  });
  return c.json({ ok: true, signupMode: input.signupMode, allowedDomains });
});

// ===== Audit log =====

const KINDS: Record<string, ReturnType<typeof sql> | undefined> = {
  admin: sql`${auditEvents.action} not like 'auth.%' and ${auditEvents.action} not like 'book.%' and ${auditEvents.action} not like 'storage.%'`,
  signins: sql`${auditEvents.action} in ('auth.sign_in', 'admin.sign_in')`,
  failures: sql`${auditEvents.result} <> 'ok'`,
};

adminRoutes.get('/audit', async (c) => {
  const q = c.req.query('q')?.trim().slice(0, 100) ?? '';
  const before = Number(c.req.query('before')) || null;
  const rows = await c
    .get('db')
    .select({
      id: auditEvents.id,
      at: auditEvents.at,
      action: auditEvents.action,
      actorEmail: users.email,
      actorRole: auditEvents.actorRole,
      targetType: auditEvents.targetType,
      targetId: auditEvents.targetId,
      ipHash: auditEvents.ipHash,
      result: auditEvents.result,
      metadata: auditEvents.metadata,
    })
    .from(auditEvents)
    .leftJoin(users, eq(users.id, auditEvents.actorId))
    .where(
      and(
        before ? lt(auditEvents.id, before) : undefined,
        KINDS[c.req.query('kind') ?? ''],
        q ? or(ilike(auditEvents.action, `%${q.replace(/[%_\\]/g, '\\$&')}%`), ilike(users.email, `%${q.replace(/[%_\\]/g, '\\$&')}%`), eq(auditEvents.targetId, q)) : undefined,
      ),
    )
    .orderBy(desc(auditEvents.id))
    .limit(PAGE);
  return c.json({ events: rows, next: rows.length === PAGE ? rows[rows.length - 1]!.id : null });
});
