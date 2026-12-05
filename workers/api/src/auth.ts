import { passkey } from '@better-auth/passkey';
import { accounts, appSettings, auditEvents, invites, passkeys, rateLimits, sessions, users, verifications, type Db } from '@digibook/db';
import { APIError, betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware } from 'better-auth/api';
import { captcha, emailOTP } from 'better-auth/plugins';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { hashIp } from './audit';
import { codeEmail, sendEmail } from './email';
import type { Env } from './env';
import { isStaff, signupDecision } from './policy';

/** The only email-code routes digibook uses. Everything else the plugin adds (password reset, email change) is off. */
const SEND_CODE = '/email-otp/send-verification-otp';
const UNUSED_CODE_PATHS = [
  '/email-otp/check-verification-otp',
  '/email-otp/verify-email',
  '/email-otp/request-password-reset',
  '/forget-password/email-otp',
  '/email-otp/reset-password',
  '/email-otp/request-email-change',
  '/email-otp/change-email',
];

/** Codes sent to one address, whatever network asks: 3 a minute and 10 an hour. */
const CODE_LIMITS = [
  { name: 'm', windowMs: 60_000, max: 3 },
  { name: 'h', windowMs: 3_600_000, max: 10 },
];

/** Fixed-window counter in rate_limits, one atomic statement per window. Returns false once the window is full. */
async function underLimit(db: Db, key: string, windowMs: number, max: number): Promise<boolean> {
  const now = Date.now();
  const [row] = await db.execute<{ count: number }>(sql`
    insert into rate_limits (key, count, last_request) values (${key}, 1, ${now})
    on conflict (key) do update set
      count = case when rate_limits.last_request <= ${now - windowMs} then 1 else rate_limits.count + 1 end,
      last_request = case when rate_limits.last_request <= ${now - windowMs} then ${now} else rate_limits.last_request end
    returning count`);
  return Number(row?.count ?? 0) <= max;
}

async function emailKey(env: Env, email: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${env.BETTER_AUTH_SECRET}:otp:${email}`));
  return [...new Uint8Array(buf).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const SIGNUP_MESSAGES = {
  closed: 'New accounts are closed right now.',
  not_invited: 'digibook is invite only right now. Ask an admin for an invite.',
  domain_not_allowed: 'Accounts with this email domain are not allowed.',
} as const;

/**
 * Better Auth, configured for one site. The app and the admin portal each get their own instance: their own cookie
 * name, passkey relying party, session length and rules. `accessEmail` is the Cloudflare Access identity that the admin
 * Worker verified; an admin session is only created when it matches the account.
 */
/** Where each site's API lives on its own host. */
export const apiPrefix = (surface: 'app' | 'admin' | 'landing') => (surface === 'admin' ? '/admin/api' : '/api');
const authBasePath = (surface: 'app' | 'admin') => `${apiPrefix(surface)}/auth`;

export function createAuth(env: Env, db: Db, surface: 'app' | 'admin', accessEmail: string | null) {
  const admin = surface === 'admin';
  // The app has its own host; the admin portal lives under /admin on the landing host. Auth endpoints, cookies and
  // passkeys follow the same split: /admin/api/auth with cookies scoped to /admin, and a passkey per host.
  const baseURL = new URL(admin ? env.ADMIN_URL : env.APP_URL).origin;
  const ownerEmail = env.OWNER_EMAIL?.trim().toLowerCase() || null;

  return betterAuth({
    appName: 'digibook',
    baseURL,
    basePath: authBasePath(surface),
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [baseURL],
    telemetry: { enabled: false },
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: { user: users, session: sessions, account: accounts, verification: verifications, passkey: passkeys, rateLimit: rateLimits },
    }),
    emailAndPassword: { enabled: false },
    disabledPaths: UNUSED_CODE_PATHS,
    user: {
      additionalFields: {
        role: { type: 'string', input: false, defaultValue: 'reader' },
        banned: { type: 'boolean', input: false, defaultValue: false },
        theme: { type: 'string', input: false, defaultValue: 'system' },
      },
      deleteUser: { enabled: false },
      changeEmail: { enabled: false },
    },
    session: {
      expiresIn: admin ? 8 * 3600 : 30 * 86400,
      updateAge: admin ? 0 : 86400,
      // Admin checks always hit the database, so a suspension or sign-out applies at once.
      cookieCache: { enabled: !admin, maxAge: 5 * 60 },
      additionalFields: { surface: { type: 'string', input: false, defaultValue: surface } },
    },
    account: { accountLinking: { enabled: false } },
    advanced: {
      database: { generateId: 'uuid' },
      useSecureCookies: true,
      cookiePrefix: admin ? 'digibook-admin' : 'digibook',
      defaultCookieAttributes: { sameSite: admin ? 'strict' : 'lax', httpOnly: true, secure: true, path: admin ? '/admin' : '/' },
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 60,
      customRules: {
        // Per network. The per-address limit is in hooks.before below.
        [SEND_CODE]: { window: 600, max: 5 },
        '/sign-in/email-otp': { window: 600, max: 10 },
        '/passkey/verify-authentication': { window: 60, max: 10 },
      },
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 600,
        allowedAttempts: 3,
        storeOTP: 'hashed',
        // The admin portal never creates accounts: unknown addresses get the same reply and no email.
        disableSignUp: admin,
        async sendVerificationOTP({ email, otp }) {
          const { html, text } = codeEmail({
            heading: admin ? 'Your digibook admin code' : 'Your digibook code',
            code: otp,
            footer: "If you didn't ask for it, ignore this email. Nobody can sign in without the code.",
          });
          const subject = `${otp} is your digibook ${admin ? 'admin ' : ''}sign-in code`;
          await sendEmail(env, { to: email, subject, html, text });
        },
      }),
      passkey({ rpID: new URL(baseURL).hostname, rpName: admin ? 'digibook admin' : 'digibook', origin: baseURL }),
      ...(env.TURNSTILE_SECRET_KEY && !admin
        ? [captcha({ provider: 'cloudflare-turnstile', secretKey: env.TURNSTILE_SECRET_KEY, endpoints: [SEND_CODE] })]
        : []),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== SEND_CODE) return;
        if (ctx.body?.type !== 'sign-in') throw new APIError('BAD_REQUEST', { message: 'Only sign-in codes are sent.' });
        const email = String(ctx.body?.email ?? '').trim().toLowerCase();
        if (!email) return; // The route itself rejects a missing or invalid address.
        const key = await emailKey(env, email);
        for (const l of CODE_LIMITS) {
          if (!(await underLimit(db, `otp:${l.name}:${key}`, l.windowMs, l.max))) {
            throw new APIError('TOO_MANY_REQUESTS', { message: 'Too many codes asked for. Wait a few minutes and try again.' });
          }
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          async before(user) {
            if (admin) throw new APIError('FORBIDDEN', { message: 'Create your account in the app first.' });
            const email = user.email.toLowerCase();
            const isOwnerEmail = email === ownerEmail;
            const [settings] = await db.select().from(appSettings).limit(1);
            const [invite] = await db
              .select({ id: invites.id })
              .from(invites)
              .where(and(eq(invites.email, email), isNull(invites.usedAt), gt(invites.expiresAt, new Date())))
              .limit(1);
            const decision = signupDecision({
              mode: settings?.signupMode ?? 'invite',
              allowedDomains: settings?.allowedDomains ?? [],
              email,
              hasOpenInvite: Boolean(invite),
              isOwnerEmail,
            });
            if (decision !== 'ok') throw new APIError('FORBIDDEN', { message: SIGNUP_MESSAGES[decision] });
            if (invite) await db.update(invites).set({ usedAt: new Date() }).where(eq(invites.id, invite.id));
            return { data: { ...user, email, role: isOwnerEmail ? 'owner' : 'reader' } };
          },
        },
      },
      session: {
        create: {
          async before(session) {
            const [u] = await db.select({ banned: users.banned, role: users.role, email: users.email }).from(users).where(eq(users.id, session.userId)).limit(1);
            if (!u || u.banned) throw new APIError('FORBIDDEN', { message: 'This account is suspended. Contact support.' });
            if (admin) {
              if (!isStaff(u.role)) throw new APIError('FORBIDDEN', { message: 'This account is not an admin.' });
              if (!accessEmail || accessEmail !== u.email.toLowerCase()) {
                throw new APIError('FORBIDDEN', { message: 'Sign in with the same email you used for Cloudflare Access.' });
              }
            }
            return { data: { ...session, surface } };
          },
          async after(session) {
            await db.insert(auditEvents).values({
              actorId: session.userId,
              action: admin ? 'admin.sign_in' : 'auth.sign_in',
              targetType: 'session',
              targetId: session.id,
              ipHash: await hashIp(env, session.ipAddress ?? null),
              userAgent: session.userAgent?.slice(0, 300) ?? null,
            });
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
