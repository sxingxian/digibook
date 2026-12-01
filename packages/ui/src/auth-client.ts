import { passkeyClient } from '@better-auth/passkey/client';
import { magicLinkClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import { BASE } from './api';

/** Better Auth client for this site. Each site has its own cookies, so one client per page is all we need. */
export const authClient = createAuthClient({
  baseURL: typeof window === 'undefined' ? 'http://localhost' : window.location.origin,
  basePath: `${BASE}/api/auth`,
  plugins: [magicLinkClient(), passkeyClient()],
});

const ERRORS: Record<string, string> = {
  INVALID_TOKEN: 'That sign-in link has expired or was already used. Ask for a new one.',
  EXPIRED_TOKEN: 'That sign-in link has expired. Ask for a new one.',
  new_user_signup_disabled: 'There is no admin account for this email.',
  failed_to_create_user: "We couldn't create an account for this email. digibook may be invite only right now.",
  failed_to_create_session: "We couldn't sign you in. The account may be suspended, or not allowed here.",
};

/** Turns the ?error= code Better Auth adds after a failed magic link into a sentence. */
export function authErrorMessage(code: string | null): string | null {
  if (!code) return null;
  return ERRORS[code] ?? ERRORS[code.toUpperCase()] ?? "We couldn't sign you in with that link. Ask for a new one.";
}
