import { passkeyClient } from '@better-auth/passkey/client';
import { emailOTPClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import { BASE } from './api';

/** Better Auth client for this site. Each site has its own cookies, so one client per page is all we need. */
export const authClient = createAuthClient({
  baseURL: typeof window === 'undefined' ? 'http://localhost' : window.location.origin,
  basePath: `${BASE}/api/auth`,
  plugins: [emailOTPClient(), passkeyClient()],
});

const ERRORS: Record<string, string> = {
  OTP_EXPIRED: 'That code has expired. Send a new code.',
  TOO_MANY_ATTEMPTS: 'Too many wrong tries. Send a new code to keep going.',
  FAILED_TO_CREATE_USER: "We couldn't create an account for this email. digibook may be invite only right now.",
  FAILED_TO_CREATE_SESSION: "We couldn't sign you in. The account may be suspended, or not allowed here.",
};

/** Turns a failed code check into a sentence. Wrong codes are counted by the caller, which knows the tries left. */
export function codeErrorMessage(err: { status?: number; code?: string; message?: string }): string {
  if (err.status === 429) return 'Too many tries from this network. Wait a few minutes and try again.';
  if (err.code && ERRORS[err.code]) return ERRORS[err.code]!;
  // Sign-up and suspension rules from the server carry their own sentence (invite only, closed, suspended).
  if (err.status === 403 && err.message) return err.message;
  return "We couldn't check that code. Try again.";
}
