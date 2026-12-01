import { passkey } from '@better-auth/passkey';
import { accounts, appSettings, auditEvents, invites, passkeys, rateLimits, sessions, users, verifications, type Db } from '@digibook/db';
import { APIError, betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { captcha, magicLink } from 'better-auth/plugins';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { hashIp } from './audit';
import { linkEmail, sendEmail } from './email';
import type { Env } from './env';
import { isStaff, signupDecision } from './policy';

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
        '/sign-in/magic-link': { window: 600, max: 5 },
        '/magic-link/verify': { window: 600, max: 10 },
        '/passkey/verify-authentication': { window: 60, max: 10 },
      },
    },
    plugins: [
      magicLink({
        expiresIn: 600,
        storeToken: 'hashed',
        disableSignUp: admin,
        async sendMagicLink({ email, url }) {
          const { html, text } = linkEmail({
            heading: admin ? 'Sign in to digibook admin' : 'Sign in to digibook',
            body: 'Use this link to sign in. It works once and expires in 10 minutes.',
            button: 'Sign in',
            url,
            footer: "If you didn't ask for this, you can ignore this email. Nobody can sign in without the link.",
          });
          await sendEmail(env, { to: email, subject: admin ? 'Your digibook admin sign-in link' : 'Your digibook sign-in link', html, text });
        },
      }),
      passkey({ rpID: new URL(baseURL).hostname, rpName: admin ? 'digibook admin' : 'digibook', origin: baseURL }),
      ...(env.TURNSTILE_SECRET_KEY && !admin
        ? [captcha({ provider: 'cloudflare-turnstile', secretKey: env.TURNSTILE_SECRET_KEY, endpoints: ['/sign-in/magic-link'] })]
        : []),
    ],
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
