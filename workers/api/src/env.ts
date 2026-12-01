export type Surface = 'app' | 'admin' | 'landing';

export interface Env {
  /** Hyperdrive in front of Neon, connected as the least-privilege digibook_app role. */
  HYPERDRIVE: Hyperdrive;
  BETTER_AUTH_SECRET: string;
  /** Salt for hashing IP addresses in the audit log. */
  IP_HASH_SALT: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM: string;
  APP_URL: string;
  ADMIN_URL: string;
  TURNSTILE_SECRET_KEY?: string;
  /** This address can always create an account and becomes the owner. Used once, to set up the first admin. */
  OWNER_EMAIL?: string;
}
