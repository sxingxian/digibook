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
  /** Derives each reader's book-key wrapping key and the key that seals storage credentials. Never change it once books exist. */
  FILE_KEY_SECRET: string;
  /** digibook's hosted storage (R2 bucket digibook-books). */
  BOOKS: R2Bucket;
  /** Stripe secret key (sk_live_… or a restricted key with Checkout, Customers, Prices, Products, Billing Portal). */
  STRIPE_SECRET_KEY?: string;
  /** Signing secret of the Stripe webhook endpoint (whsec_…). */
  STRIPE_WEBHOOK_SECRET?: string;
  /** Azure AI Speech key for cloud voices. */
  AZURE_SPEECH_KEY?: string;
  /** Azure AI Translator key. */
  AZURE_TRANSLATOR_KEY?: string;
  /** Workers AI, for the story so far and questions about a book. */
  AI?: Ai;
  /** Another Workers AI chat model instead of the one in routes/help.ts. */
  AI_MODEL?: string;
  /** Optional: a web page or address Wikimedia can write to about dictionary lookups. It asks every app for one. */
  LOOKUP_CONTACT?: string;
  /** This address can always create an account and becomes the owner. Used once, to set up the first admin. */
  OWNER_EMAIL?: string;
}
