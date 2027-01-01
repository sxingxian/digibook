import { takeDown } from './editions';
import { aiServices, clubNotes, clubReports, clubs, editions, appSettings, auditEvents, books, invites, plans, sessions, storageSources, subscriptions, users } from '@digibook/db';
import { and, asc, desc, eq, gte, ilike, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { AiError, aiSettings, jobsOf, kindOf, lineFor, look, serviceById, serviceUrl, speak, tryOut, wideOpen, type Service } from '../ai';
import { audit } from '../audit';
import { sealSecret } from '../crypto';
import { limit } from '../limit';
import { asSystem } from '../db';
import { linkEmail, sendEmail } from '../email';
import { FEATURES } from '../features';
import { fail, type AppEnv } from '../http';
import { isFresh, isStaff, parseDomains } from '../policy';
import { readUpTo } from '../outbound';
import { pricingCopySchema, resolvePricingCopy } from '../pricing';
import { stripe, StripeError } from '../stripe';
import { driverFor, StorageError, testDriver } from '../storage';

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
  const [plus] = await db.select({ n: sql<number>`count(*)::int` }).from(subscriptions).where(sql`${subscriptions.status} in ('active','trialing','past_due')`);
  const [failing] = await asSystem(db, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(storageSources).where(eq(storageSources.status, 'failing')));
  return c.json({
    plus: plus?.n ?? 0,
    failingSources: failing?.n ?? 0,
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
    filter === 'authors' ? eq(users.author, true) : undefined,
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
      author: users.author,
      createdAt: users.createdAt,
      lastActive: sql<string | null>`(select max(s.updated_at) from sessions s where s.user_id = "users"."id")`,
      passkeys: sql<number>`(select count(*)::int from passkeys p where p.user_id = "users"."id")`,
      plan: sql<string | null>`(select s.status from subscriptions s where s.user_id = "users"."id")`,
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

/** Lets someone publish books, or stops it. What they published stays; take a book down under Published. */
adminRoutes.post('/users/:id/author', async (c) => {
  requireFresh(c);
  const { on } = await body(c, z.object({ on: z.boolean() }));
  const u = await target(c, c.req.param('id'));
  const db = c.get('db');
  await db.update(users).set({ author: on }).where(eq(users.id, u.id));
  await audit(db, c.env, c.req.raw, actor(c), on ? 'user.author' : 'user.author_end', { targetType: 'user', targetId: u.id });
  return c.json({ ok: true });
});

// ===== Published books: their titles are shown, since an author offers them to others =====

adminRoutes.get('/published', async (c) => {
  const rows = await asSystem(c.get('db'), (tx) =>
    tx
      .select({
        id: editions.id,
        title: editions.title,
        authors: editions.authors,
        by: users.email,
        format: editions.format,
        sizeBytes: editions.sizeBytes,
        open: editions.open,
        takenDownAt: editions.takenDownAt,
        createdAt: editions.createdAt,
        readers: sql<number>`(select count(*)::int from books b where b.edition_id = "editions"."id" and b.owner_id is distinct from "editions"."author_id")`,
      })
      .from(editions)
      .leftJoin(users, eq(users.id, editions.authorId))
      .orderBy(desc(editions.createdAt))
      .limit(200),
  );
  return c.json({ books: rows });
});

adminRoutes.post('/published/:id/take-down', async (c) => {
  requireFresh(c);
  const id = uuid.safeParse(c.req.param('id')).data ?? fail(404, 'not_found', 'No such book.');
  const { reason } = await body(c, z.object({ reason: z.string().trim().min(3).max(300) }));
  const gone = await asSystem(c.get('db'), (tx) => takeDown(c.env, tx, id)).catch((err) => {
    if (err instanceof StorageError) fail(503, 'storage_unavailable', `The file could not be removed from its storage: ${err.message}`);
    throw err;
  });
  await audit(c.get('db'), c.env, c.req.raw, actor(c), 'edition.take_down', { targetType: 'edition', targetId: id, metadata: { author: gone.authorId, reason } });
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
    body: 'digibook is a private library for your own books. Sign in with this email address to create your account. The invite lasts 14 days.',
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
    features: Object.fromEntries(FEATURES.map((f) => [f, s?.features[f] ?? 'off'])),
    secrets: { stripe: Boolean(c.env.STRIPE_SECRET_KEY), stripeWebhook: Boolean(c.env.STRIPE_WEBHOOK_SECRET) },
    updatedAt: s?.updatedAt,
  });
});

adminRoutes.put('/settings/storage', async (c) => {
  requireFresh(c);
  const input = await body(c, z.object({ hostedStorage: z.enum(['off', 'staff', 'plus', 'everyone']), hostedCapGb: z.number().positive().max(10000).nullable() }));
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

const access = z.enum(['off', 'staff', 'plus', 'everyone']);

// ----- AI services, and which one does what (ai.ts) -----

adminRoutes.get('/ai', async (c) => {
  const { s } = await aiSettings(c.get('db'));
  const rows = await asSystem(c.get('db'), (tx) => tx.select().from(aiServices).orderBy(asc(aiServices.createdAt)));
  return c.json({
    services: rows.map(({ keyEnc, accessSecretEnc, rev: _, createdAt: __, ...r }) => ({ ...r, hasKey: Boolean(keyEnc), hasAccess: Boolean(accessSecretEnc), jobs: jobsOf(r) })),
    workersAi: Boolean(c.env.AI),
    owner: c.get('me')!.user.role === 'owner',
    jobs: Object.fromEntries(JOBS.map((k) => [k, s[k]])),
  });
});

const JOBS = ['aiService', 'aiAccess', 'aiPerReader', 'aiPerDay', 'translateService', 'translateAccess', 'translatePerReader', 'translatePerMonth', 'voiceService', 'voicePerMonth'] as const;
const count = (max: number) => z.number().int().min(1).max(max);
adminRoutes.put('/ai/jobs', async (c) => {
  requireFresh(c);
  const input = await body(
    c,
    z.object({
      aiService: z.uuid().nullable(),
      aiAccess: access,
      aiPerReader: count(1e6),
      aiPerDay: count(1e6),
      translateService: z.uuid().nullable(),
      translateAccess: access,
      translatePerReader: count(1e9),
      translatePerMonth: count(1e9),
      voiceService: z.uuid().nullable(),
      voicePerMonth: count(1e9),
    }),
  );
  const db = c.get('db');
  const rows = await asSystem(db, (tx) => tx.select().from(aiServices));
  for (const [id, job] of [[input.aiService, 'chat'], [input.translateService, 'translate'], [input.voiceService, 'speech']] as const) {
    const row = id && rows.find((r) => r.id === id);
    if (id && !(row && jobsOf(row).includes(job))) fail(400, 'invalid', 'Pick a service that can do this.');
  }
  await db.update(appSettings).set({ ...input, updatedBy: c.get('me')!.user.id }).where(eq(appSettings.id, 1));
  await audit(db, c.env, c.req.raw, actor(c), 'settings.ai', { targetType: 'settings', metadata: input });
  return c.json({ ok: true });
});

const secret = z.string().trim().max(2000).regex(/^[\x21-\x7e]*$/).default('');
const model = z.string().trim().max(120).regex(/^[\w.:/@+() -]*$/).default('');
const serviceSchema = z.object({
  id: z.uuid().optional(),
  kind: z.string().max(30),
  name: z.string().trim().min(1).max(60).regex(/^[^<>\p{Cc}]+$/u),
  url: z.string().max(300).default(''),
  region: z.string().trim().toLowerCase().max(30).default(''),
  own: z.boolean().default(false),
  /** Empty while editing: keep the saved one. */
  key: secret,
  accessId: secret,
  accessSecret: secret,
  chatModel: model,
  speechModel: model,
  voices: z.array(z.string().trim().min(1).max(120).regex(/^[\w.:/@+() -]+$/)).max(200).default([]),
  maxChars: z.number().int().min(4000).max(60_000).default(56_000),
});

/** Only the owner says where words of books may go. */
function ownerOnly(c: C) {
  requireFresh(c);
  if (c.get('me')!.user.role !== 'owner') fail(403, 'forbidden', 'Only the owner can change AI services.');
}

/** What was typed, with the saved secrets where a field was left empty. They never follow a service to a new address. */
async function draftOf(c: C): Promise<{ draft: Service; before: Service | null }> {
  const input = await body(c, serviceSchema);
  const k = kindOf(input.kind) ?? fail(400, 'invalid', 'Pick a service from the list.');
  const before = input.id ? ((await serviceById(c.env, c.get('db'), input.id)) ?? fail(404, 'not_found', 'No such service.')) : null;
  if (before && before.kind !== input.kind) fail(400, 'invalid', 'Add a new service for another provider.');
  const azure = k.format.startsWith('azure');
  const url = azure ? null : (k.url ?? serviceUrl(c.env, input.url) ?? fail(400, 'invalid_url', 'Enter an https address on the internet, for example https://ollama.example.com. Local addresses cannot be reached from Cloudflare.'));
  if (azure && !/^[a-z0-9]{2,30}$/.test(input.region)) fail(400, 'invalid', 'Enter the Azure region, for example southeastasia.');
  const same = Boolean(before) && (!url || new URL(url).host === new URL(before!.url!).host);
  const key = input.key || (same ? before!.key : null);
  const accessSecret = input.accessId ? input.accessSecret || (same ? before!.accessSecret : null) : null;
  if (!key && (azure || k.url)) fail(400, 'no_key', 'Enter the key of this service.');
  if (before && !same && (before.key || before.accessSecret) && !input.key && !input.accessSecret) fail(400, 'no_key', 'The address is new, so enter the key or Access secret again.');
  if (input.accessId && !accessSecret) fail(400, 'no_key', 'Enter the Access client secret too.');
  const does = (job: 'chat' | 'speech') => k.jobs.includes(job);
  return {
    before,
    draft: {
      id: before?.id ?? crypto.randomUUID(),
      kind: input.kind,
      name: input.name,
      url,
      region: azure ? input.region : null,
      own: !azure && !k.url && input.own,
      key,
      accessId: k.url || azure ? null : input.accessId || null,
      accessSecret: k.url || azure ? null : accessSecret,
      chatModel: (!azure && does('chat') && input.chatModel) || null,
      speechModel: (!azure && does('speech') && input.speechModel) || null,
      voices: !azure && does('speech') ? [...new Set(input.voices)] : [],
      maxChars: input.maxChars,
      rev: before?.rev ?? 1,
      ok: true,
    },
  };
}
/** What went wrong, for the dialog. Anything else is ours. */
const explain = (e: unknown): never => {
  if (e instanceof AiError) fail(400, 'service_failed', e.message);
  throw e;
};

/** Before a model is picked: connects and reads what there is. With one: also uses it once. Saves nothing. */
adminRoutes.post('/ai/services/check', async (c) => {
  ownerOnly(c);
  const { draft } = await draftOf(c);
  await limit(c.get('db'), `ai-check:${c.get('me')!.user.id}`, 60, 10 * 60_000);
  const ready = jobsOf(draft).length > 0;
  // A service without a list of models can still work, once the owner types one.
  // Without a voice to try, what went wrong here is what the owner needs to know.
  const mute = Boolean(draft.speechModel) && !draft.voices.length;
  const found = await look(draft).catch((e) => (ready && !mute ? { models: [], voices: [] } : explain(e)));
  const trial = { ...draft, voices: draft.voices.length ? draft.voices : found.voices };
  const ms = ready ? await tryOut(trial).catch(explain) : null;
  return c.json({ ...found, ms, open: await wideOpen(draft) });
});

/** One made-up sentence in a voice, to hear it before it is offered to readers. Saves nothing. */
adminRoutes.post('/ai/services/voice', async (c) => {
  ownerOnly(c);
  const { voice } = await body(c, z.object({ voice: serviceSchema.shape.voices.unwrap().element }));
  const { draft } = await draftOf(c);
  if (!draft.speechModel) fail(400, 'invalid', 'Pick a model for voices first.');
  await limit(c.get('db'), `ai-voice:${c.get('me')!.user.id}`, 200, 10 * 60_000);
  const sound = await speak(draft, lineFor(draft, voice), voice).then((r) => readUpTo(r, 2_000_000)).catch(explain);
  if (!sound?.length) fail(400, 'service_failed', `${draft.name} did not send audio.`);
  return new Response(sound, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' } });
});

adminRoutes.post('/ai/services', async (c) => {
  ownerOnly(c);
  const { draft: d, before } = await draftOf(c);
  const db = c.get('db');
  const jobs = jobsOf(d);
  if (before) {
    const { s } = await aiSettings(db);
    const needs = ([[s.aiService, 'chat'], [s.translateService, 'translate'], [s.voiceService, 'speech']] as const).filter(([id]) => id === d.id);
    if (needs.some(([, job]) => !jobs.includes(job))) fail(409, 'in_use', 'This service is still picked for a job it would no longer do. Pick another one for it first.');
  }
  const tookMs = await tryOut(d).catch(explain);
  const row = {
    kind: d.kind,
    name: d.name,
    url: d.url,
    region: d.region,
    own: d.own,
    keyEnc: d.key ? await sealSecret(c.env, `${d.id}:key`, d.key) : null,
    accessId: d.accessId,
    accessSecretEnc: d.accessSecret ? await sealSecret(c.env, `${d.id}:access`, d.accessSecret) : null,
    chatModel: d.chatModel,
    speechModel: d.speechModel,
    voices: d.voices,
    maxChars: d.maxChars,
    rev: before ? before.rev + (before.url !== d.url || before.name !== d.name || before.own !== d.own ? 1 : 0) : 1,
    ok: true,
    tookMs,
  };
  await asSystem(db, async (tx) => {
    if (before) return void (await tx.update(aiServices).set(row).where(eq(aiServices.id, d.id)));
    const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(aiServices);
    if (n!.n >= 20) fail(409, 'too_many', 'You can add up to 20 services.');
    await tx.insert(aiServices).values({ id: d.id, ...row });
  });
  await audit(db, c.env, c.req.raw, actor(c), before ? 'ai.change' : 'ai.add', { targetType: 'ai', targetId: d.id, metadata: { kind: d.kind, name: d.name, url: d.url, newKey: d.key !== (before?.key ?? null) } });
  return c.json({ id: d.id }, before ? 200 : 201);
});

adminRoutes.delete('/ai/services/:id', async (c) => {
  ownerOnly(c);
  const id = uuid.safeParse(c.req.param('id')).data ?? fail(404, 'not_found', 'No such service.');
  const db = c.get('db');
  const { s } = await aiSettings(db);
  if ([s.aiService, s.translateService, s.voiceService].includes(id)) fail(409, 'in_use', 'This service is still in use. Pick another one for its job first.');
  const [gone] = await asSystem(db, (tx) => tx.delete(aiServices).where(eq(aiServices.id, id)).returning({ name: aiServices.name }));
  if (!gone) fail(404, 'not_found', 'No such service.');
  await audit(db, c.env, c.req.raw, actor(c), 'ai.remove', { targetType: 'ai', targetId: id, metadata: gone });
  return c.json({ ok: true });
});

adminRoutes.put('/settings/features', async (c) => {
  requireFresh(c);
  const features = await body(c, z.partialRecord(z.enum(FEATURES), access));
  const db = c.get('db');
  await db.update(appSettings).set({ features, updatedBy: c.get('me')!.user.id }).where(eq(appSettings.id, 1));
  await audit(db, c.env, c.req.raw, actor(c), 'settings.features', { targetType: 'settings', metadata: features });
  return c.json({ ok: true });
});

// ===== Plans and Stripe =====

adminRoutes.get('/plans', async (c) => {
  const [s] = await c.get('db').select({ product: appSettings.stripeProductId, pricingCopy: appSettings.pricingCopy }).from(appSettings).limit(1);
  const rows = await c.get('db').select().from(plans).orderBy(asc(plans.sort));
  const [subs] = await c.get('db').select({ n: sql<number>`count(*)::int` }).from(subscriptions).where(sql`${subscriptions.status} in ('active','trialing','past_due')`);
  const { copy, isDefault } = resolvePricingCopy(s?.pricingCopy);
  return c.json({ plans: rows, stripeProductId: s?.product ?? null, stripeReady: Boolean(c.env.STRIPE_SECRET_KEY), subscribers: subs?.n ?? 0, copy, copyIsDefault: isDefault });
});

/** The words on the landing page pricing section. null puts back the built-in words. */
adminRoutes.put('/plans/copy', async (c) => {
  requireFresh(c);
  const input = await body(c, z.object({ copy: pricingCopySchema.nullable() }));
  const db = c.get('db');
  const [before] = await db.select({ pricingCopy: appSettings.pricingCopy }).from(appSettings).limit(1);
  await db.update(appSettings).set({ pricingCopy: input.copy, updatedBy: c.get('me')!.user.id }).where(eq(appSettings.id, 1));
  await audit(db, c.env, c.req.raw, actor(c), 'pricing.copy', { targetType: 'settings', metadata: { from: before?.pricingCopy ?? null, to: input.copy } });
  return c.json({ ok: true, ...resolvePricingCopy(input.copy) });
});

adminRoutes.put('/plans/:id', async (c) => {
  requireFresh(c);
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) fail(404, 'not_found', 'No such plan.');
  const input = await body(
    c,
    z.object({
      name: z.string().trim().min(1).max(60),
      priceMinor: z.number().int().min(0).max(10_000_000),
      currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
      ttsCharsMonth: z.number().int().min(0).max(50_000_000),
      active: z.boolean(),
      showOnPricing: z.boolean(),
    }),
  );
  const db = c.get('db');
  const [before] = await db.select().from(plans).where(eq(plans.id, id)).limit(1);
  if (!before) fail(404, 'not_found', 'No such plan.');
  if (before.code === 'free' && input.priceMinor !== 0) fail(400, 'invalid', 'The free plan has no price.');
  if (before.code === 'plus' && input.priceMinor < 50) fail(400, 'invalid', 'Stripe needs a price of at least 0.50.');
  // A new amount or currency needs a new Stripe price: the plan shows "Not pushed" until it is pushed.
  const repriced = before.priceMinor !== input.priceMinor || before.currency !== input.currency || before.active !== input.active || before.name !== input.name;
  await db.update(plans).set({ ...input, stripeSyncedAt: repriced ? null : before.stripeSyncedAt }).where(eq(plans.id, id));
  await audit(db, c.env, c.req.raw, actor(c), 'plan.update', {
    targetType: 'plan',
    targetId: id,
    metadata: { from: { price: before.priceMinor, currency: before.currency, active: before.active }, to: { price: input.priceMinor, currency: input.currency, active: input.active } },
  });
  return c.json({ ok: true });
});

/**
 * Pushes Plus prices to Stripe. Stripe prices can't change, so a changed plan gets a new price and the old one is
 * archived. Existing subscribers stay on the price they bought until they change plan in the billing portal.
 */
adminRoutes.post('/plans/push', async (c) => {
  requireFresh(c);
  const db = c.get('db');
  const [s] = await db.select({ product: appSettings.stripeProductId }).from(appSettings).limit(1);
  const pushed: string[] = [];
  try {
    let product = s?.product ?? null;
    if (!product) {
      product = (await stripe<{ id: string }>(c.env, 'POST', 'products', { name: 'digibook Plus', metadata: { app: 'digibook' } }, 'digibook-plus-product')).id;
      await db.update(appSettings).set({ stripeProductId: product }).where(eq(appSettings.id, 1));
    }
    const rows = await db.select().from(plans).where(and(eq(plans.code, 'plus'), or(isNull(plans.stripeSyncedAt), isNull(plans.stripePriceId))));
    for (const p of rows) {
      let priceId = p.stripePriceId;
      if (p.active) {
        const price = await stripe<{ id: string }>(c.env, 'POST', 'prices', {
          product,
          unit_amount: p.priceMinor,
          currency: p.currency.toLowerCase(),
          recurring: { interval: p.interval! },
          nickname: p.name,
          metadata: { plan_id: p.id },
        });
        if (priceId) await stripe(c.env, 'POST', `prices/${priceId}`, { active: false });
        priceId = price.id;
      } else if (priceId) {
        await stripe(c.env, 'POST', `prices/${priceId}`, { active: false });
      }
      await db.update(plans).set({ stripePriceId: priceId, stripeSyncedAt: new Date() }).where(eq(plans.id, p.id));
      pushed.push(p.name);
    }
  } catch (err) {
    if (err instanceof StripeError) fail(503, 'stripe_failed', `Stripe refused the change: ${err.message}`);
    throw err;
  }
  await audit(db, c.env, c.req.raw, actor(c), 'plan.push', { targetType: 'plan', metadata: { pushed } });
  return c.json({ ok: true, pushed });
});

// ===== Files: every stored book, without titles. Staff see who owns what and how big it is, never what it is. =====

adminRoutes.get('/files', async (c) => {
  const q = c.req.query('q')?.trim().slice(0, 100) ?? '';
  const where = c.req.query('where');
  const page = Math.max(0, Math.min(1000, Number(c.req.query('page')) || 0));
  const result = await asSystem(c.get('db'), async (tx) => {
    const cond = and(
      q ? ilike(users.email, `%${q.replace(/[%_\\]/g, '\\$&')}%`) : undefined,
      where === 'hosted' ? isNull(storageSources.ownerId) : where === 'own' ? isNotNull(storageSources.ownerId) : undefined,
      isNull(books.editionId), // Copies of an author's book: the file is listed once, under Published.
      c.req.query('status') === 'uploading' ? eq(books.status, 'uploading') : undefined,
    );
    const rows = await tx
      .select({
        id: books.id,
        owner: users.email,
        ownerId: books.ownerId,
        format: books.format,
        sizeBytes: books.sizeBytes,
        status: books.status,
        source: storageSources.name,
        hosted: sql<boolean>`${storageSources.ownerId} is null`,
        createdAt: books.createdAt,
      })
      .from(books)
      .innerJoin(users, eq(users.id, books.ownerId))
      .innerJoin(storageSources, eq(storageSources.id, books.sourceId))
      .where(cond)
      .orderBy(desc(books.createdAt))
      .limit(PAGE)
      .offset(page * PAGE);
    const [total] = await tx
      .select({ n: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${books.sizeBytes}), 0)::float8` })
      .from(books)
      .innerJoin(users, eq(users.id, books.ownerId))
      .innerJoin(storageSources, eq(storageSources.id, books.sourceId))
      .where(cond);
    return { files: rows, total: total?.n ?? 0, bytes: total?.bytes ?? 0 };
  });
  return c.json({ ...result, page, pageSize: PAGE });
});

adminRoutes.delete('/files/:id', async (c) => {
  requireFresh(c);
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) fail(404, 'not_found', 'No such file.');
  const { reason } = await body(c, z.object({ reason: z.string().trim().min(3).max(300) }));
  const db = c.get('db');
  const gone = await asSystem(db, async (tx) => {
    const [row] = await tx.select({ book: books, source: storageSources }).from(books).innerJoin(storageSources, eq(storageSources.id, books.sourceId)).where(eq(books.id, id)).limit(1);
    if (!row || row.book.editionId) fail(404, 'not_found', 'No such file.');
    try {
      const driver = await driverFor(c.env, row.source);
      if (row.book.uploadId) await driver.abort(row.book.objectKey, row.book.uploadId);
      else await driver.remove(row.book.objectKey);
    } catch (err) {
      if (!(err instanceof StorageError)) throw err;
      fail(503, 'storage_unavailable', `The file could not be removed from its storage: ${err.message}`);
    }
    await tx.delete(books).where(eq(books.id, id));
    return row.book;
  });
  await audit(db, c.env, c.req.raw, actor(c), 'file.delete', { targetType: 'book', targetId: id, metadata: { owner: gone.ownerId, bytes: gone.sizeBytes, reason } });
  return c.json({ ok: true });
});

// ===== Reported club notes =====

/** Notes members reported, the newest report first, with enough to judge them by. */
adminRoutes.get('/reports', async (c) => {
  const rows = await asSystem(c.get('db'), (tx) =>
    tx
      .select({ id: clubNotes.id, quote: clubNotes.quote, note: clubNotes.note, club: clubs.title, author: users.email, reports: sql<number>`count(*)::int`, at: sql<string>`max(${clubReports.createdAt})` })
      .from(clubReports)
      .innerJoin(clubNotes, eq(clubNotes.id, clubReports.noteId))
      .innerJoin(clubs, eq(clubs.id, clubNotes.clubId))
      .innerJoin(users, eq(users.id, clubNotes.userId))
      .groupBy(clubNotes.id, clubs.title, users.email)
      .orderBy(desc(sql`max(${clubReports.createdAt})`))
      .limit(100),
  );
  return c.json({ reports: rows });
});

/** Takes the note down, or keeps it and clears the reports. */
adminRoutes.post('/reports/:id', async (c) => {
  const id = uuid.safeParse(c.req.param('id')).data ?? fail(404, 'not_found', 'That note is gone already.');
  const { remove } = await body(c, z.object({ remove: z.boolean() }));
  const gone = await asSystem(c.get('db'), (tx) =>
    remove
      ? tx.delete(clubNotes).where(eq(clubNotes.id, id)).returning({ by: clubNotes.userId })
      : tx.delete(clubReports).where(eq(clubReports.noteId, id)).returning({ by: clubReports.userId }),
  );
  if (!gone.length) fail(404, 'not_found', 'That note is gone already.');
  await audit(c.get('db'), c.env, c.req.raw, actor(c), remove ? 'club.note.remove' : 'club.note.keep', { targetType: 'club_note', targetId: id, metadata: remove ? { author: gone[0]!.by } : {} });
  return c.json({ ok: true });
});

// ===== Storage sources (hosted and readers' own) =====

adminRoutes.get('/sources', async (c) => {
  const rows = await asSystem(c.get('db'), (tx) =>
    tx
      .select({
        id: storageSources.id,
        kind: storageSources.kind,
        name: storageSources.name,
        endpoint: storageSources.endpoint,
        owner: users.email,
        status: storageSources.status,
        lastCheckAt: storageSources.lastCheckAt,
        books: sql<number>`(select count(*)::int from books b where b.source_id = "storage_sources"."id")`,
        bytes: sql<number>`(select coalesce(sum(b.size_bytes), 0)::float8 from books b where b.source_id = "storage_sources"."id")`,
      })
      .from(storageSources)
      .leftJoin(users, eq(users.id, storageSources.ownerId))
      .orderBy(sql`${storageSources.ownerId} is not null`, desc(storageSources.status), storageSources.createdAt),
  );
  return c.json({ sources: rows });
});

adminRoutes.post('/sources/:id/check', async (c) => {
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) fail(404, 'not_found', 'No such source.');
  const result = await asSystem(c.get('db'), async (tx) => {
    const [src] = await tx.select().from(storageSources).where(eq(storageSources.id, id)).limit(1);
    if (!src) fail(404, 'not_found', 'No such source.');
    let ok = true;
    let message = 'Write, read and delete all worked.';
    try {
      await testDriver(await driverFor(c.env, src));
    } catch (err) {
      if (!(err instanceof StorageError)) throw err;
      ok = false;
      message = err.message;
    }
    await tx.update(storageSources).set({ status: ok ? 'ok' : 'failing', lastCheckAt: new Date() }).where(eq(storageSources.id, id));
    return { ok, message };
  });
  return c.json(result);
});
