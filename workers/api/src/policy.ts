// Pure rules, kept apart from the database so they are easy to test.

export type SignupMode = 'open' | 'invite' | 'closed';
export type Role = 'reader' | 'admin' | 'owner';

export type SignupDecision = 'ok' | 'closed' | 'not_invited' | 'domain_not_allowed';

/** Whether a new account may be created for this email under the current settings. */
export function signupDecision(opts: {
  mode: SignupMode;
  allowedDomains: string[];
  email: string;
  hasOpenInvite: boolean;
  isOwnerEmail: boolean;
}): SignupDecision {
  if (opts.isOwnerEmail) return 'ok';
  // An invite from an admin is a deliberate exception, so it works in every mode and with any domain.
  if (opts.hasOpenInvite) return 'ok';
  if (opts.mode === 'closed') return 'closed';
  if (opts.mode === 'invite') return 'not_invited';
  const domain = opts.email.split('@').pop()!.toLowerCase();
  if (opts.allowedDomains.length && !opts.allowedDomains.map((d) => d.toLowerCase()).includes(domain)) return 'domain_not_allowed';
  return 'ok';
}

export const isStaff = (role: string | null | undefined): role is 'admin' | 'owner' => role === 'admin' || role === 'owner';

/** Destructive admin steps need a sign-in from the last 15 minutes (the portal asks for the passkey again). */
export const FRESH_AUTH_MS = 15 * 60_000;
export const isFresh = (sessionCreatedAt: Date, now = Date.now()) => now - sessionCreatedAt.getTime() <= FRESH_AUTH_MS;

/** Comma-separated domain list from the admin form: lower-cased, de-duplicated, validated. */
export function parseDomains(input: string): string[] | null {
  const list = [...new Set(input.split(/[\s,]+/).map((d) => d.trim().toLowerCase()).filter(Boolean))];
  if (list.length > 50) return null;
  return list.every((d) => /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d)) ? list : null;
}
