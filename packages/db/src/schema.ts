// Drizzle table definitions matching migrations/*.sql. The SQL files are the source of truth; keep these in step.
// JS keys use Better Auth's field names (camelCase); the SQL columns are snake_case.
import { date, bigint, bigserial, boolean, customType, integer, jsonb, pgTable, primaryKey, real, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const citext = customType<{ data: string }>({ dataType: () => 'citext' });
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
  // postgres.js hands back a Node Buffer; keep it a plain Uint8Array for WebCrypto and Response bodies.
  fromDriver: (v) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength),
});
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().default(''),
  email: citext('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  role: text('role', { enum: ['reader', 'admin', 'owner'] }).notNull().default('reader'),
  banned: boolean('banned').notNull().default(false),
  banReason: text('ban_reason'),
  /** Staff let them publish books (routes/editions). */
  author: boolean('author').notNull().default(false),
  theme: text('theme', { enum: ['system', 'light', 'dark'] }).notNull().default('system'),
  readingPrefs: jsonb('reading_prefs').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  surface: text('surface', { enum: ['app', 'admin'] }).notNull().default('app'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: ts('access_token_expires_at'),
  refreshTokenExpiresAt: ts('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const verifications = pgTable('verifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: ts('expires_at').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const passkeys = pgTable('passkeys', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name'),
  publicKey: text('public_key').notNull(),
  credentialID: text('credential_id').notNull().unique(),
  counter: integer('counter').notNull(),
  deviceType: text('device_type').notNull(),
  backedUp: boolean('backed_up').notNull(),
  transports: text('transports'),
  aaguid: text('aaguid'),
  createdAt: ts('created_at').defaultNow(),
});

export const rateLimits = pgTable('rate_limits', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: bigint('last_request', { mode: 'number' }).notNull(),
});

export const appSettings = pgTable('app_settings', {
  id: smallint('id').primaryKey().default(1),
  signupMode: text('signup_mode', { enum: ['open', 'invite', 'closed'] }).notNull().default('invite'),
  allowedDomains: text('allowed_domains').array().notNull().default([]),
  hostedStorage: text('hosted_storage', { enum: ['off', 'staff', 'plus', 'everyone'] }).notNull().default('staff'),
  hostedCapBytes: bigint('hosted_cap_bytes', { mode: 'number' }),
  stripeProductId: text('stripe_product_id'),
  translateAccess: text('translate_access', { enum: ['off', 'staff', 'plus', 'everyone'] }).notNull().default('off'),
  /** Null: Workers AI. */
  translateService: uuid('translate_service'),
  translatePerReader: integer('translate_per_reader').notNull().default(100_000),
  translatePerMonth: integer('translate_per_month').notNull().default(2_000_000),
  /** Null: device voices only. */
  voiceService: uuid('voice_service'),
  voicePerMonth: integer('voice_per_month').notNull().default(500_000),
  features: jsonb('features').$type<Record<string, 'off' | 'staff' | 'plus' | 'everyone'>>().notNull().default({}),
  aiAccess: text('ai_access', { enum: ['off', 'staff', 'plus', 'everyone'] }).notNull().default('off'),
  /** Null: Workers AI. */
  aiService: uuid('ai_service'),
  aiPerReader: integer('ai_per_reader').notNull().default(20),
  aiPerDay: integer('ai_per_day').notNull().default(200),
  storageAlertAt: ts('storage_alert_at'),
  dailyJobAt: ts('daily_job_at'),
  /** Landing pricing words, checked by the API (workers/api/src/pricing.ts). Null: the built-in words. */
  pricingCopy: jsonb('pricing_copy').$type<Record<string, unknown>>(),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** AI services the owner adds (migrations/0018). Only the system role sees them, and the secrets are sealed. */
export const aiServices = pgTable('ai_services', {
  id: uuid('id').primaryKey(),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  url: text('url'),
  region: text('region'),
  own: boolean('own').notNull().default(false),
  keyEnc: bytea('key_enc'),
  accessId: text('access_id'),
  accessSecretEnc: bytea('access_secret_enc'),
  chatModel: text('chat_model'),
  speechModel: text('speech_model'),
  voices: text('voices').array().notNull().default([]),
  maxChars: integer('max_chars').notNull().default(56_000),
  rev: integer('rev').notNull().default(1),
  ok: boolean('ok').notNull().default(true),
  tookMs: integer('took_ms'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const invites = pgTable('invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: citext('email').notNull(),
  invitedBy: uuid('invited_by'),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const plans = pgTable('plans', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code', { enum: ['free', 'plus'] }).notNull(),
  name: text('name').notNull(),
  interval: text('interval', { enum: ['month', 'year'] }),
  priceMinor: integer('price_minor').notNull(),
  currency: text('currency').notNull(),
  stripePriceId: text('stripe_price_id'),
  perReaderCapBytes: bigint('per_reader_cap_bytes', { mode: 'number' }),
  ttsCharsMonth: integer('tts_chars_month').notNull(),
  showOnPricing: boolean('show_on_pricing').notNull(),
  active: boolean('active').notNull(),
  sort: smallint('sort').notNull(),
  stripeSyncedAt: ts('stripe_synced_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const auditEvents = pgTable('audit_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  at: ts('at').notNull().defaultNow(),
  actorId: uuid('actor_id'),
  actorRole: text('actor_role'),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  ipHash: text('ip_hash'),
  userAgent: text('user_agent'),
  result: text('result', { enum: ['ok', 'denied', 'failed'] }).notNull().default('ok'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
});

export const storageSources = pgTable('storage_sources', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: ['r2', 's3'] }).notNull(),
  name: text('name').notNull(),
  endpoint: text('endpoint'),
  bucket: text('bucket'),
  region: text('region'),
  accessKeyId: text('access_key_id'),
  secretEnc: bytea('secret_enc'),
  status: text('status', { enum: ['ok', 'failing'] }).notNull().default('ok'),
  lastCheckAt: ts('last_check_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const BOOK_FORMATS = ['epub', 'pdf', 'cbz', 'mobi', 'azw3', 'fb2', 'm4b', 'mp3'] as const;

export const books = pgTable('books', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sourceId: uuid('source_id').notNull().references(() => storageSources.id),
  objectKey: text('object_key').notNull(),
  format: text('format', { enum: BOOK_FORMATS }).notNull(),
  title: text('title').notNull(),
  authors: text('authors').notNull().default(''),
  language: text('language'),
  series: text('series'),
  seriesIndex: real('series_index'),
  readingStatus: text('reading_status', { enum: ['to_read', 'reading', 'finished'] }),
  finishedAt: ts('finished_at'),
  /** KOReader's fingerprint of the file. */
  fileHash: text('file_hash'),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  chunkSize: integer('chunk_size').notNull(),
  dekWrapped: bytea('dek_wrapped').notNull(),
  nonce: bytea('nonce').notNull(),
  cover: bytea('cover'),
  coverType: text('cover_type'),
  status: text('status', { enum: ['uploading', 'ready'] }).notNull().default('uploading'),
  uploadId: text('upload_id'),
  /** Got from an author (editions): the file is shared, and its key is wrapped for the edition. */
  editionId: uuid('edition_id'),
  /** The id the file's pieces were sealed with, when it isn't this row's. */
  sealedAs: uuid('sealed_as'),
  parts: jsonb('parts').$type<{ n: number; etag: string }[]>().notNull().default([]),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** A book an author published: one file, which every reader's copy in books points at. */
export const editions = pgTable('editions', {
  id: uuid('id').primaryKey().defaultRandom(),
  authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  authors: text('authors').notNull().default(''),
  language: text('language'),
  format: text('format', { enum: BOOK_FORMATS }).notNull(),
  sourceId: uuid('source_id').notNull().references(() => storageSources.id),
  objectKey: text('object_key'),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  chunkSize: integer('chunk_size').notNull(),
  dekWrapped: bytea('dek_wrapped').notNull(),
  nonce: bytea('nonce').notNull(),
  sealedAs: uuid('sealed_as').notNull(),
  fileHash: text('file_hash'),
  cover: bytea('cover'),
  coverType: text('cover_type'),
  open: boolean('open').notNull().default(true),
  takenDownAt: ts('taken_down_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});
export const claims = pgTable('claims', {
  id: uuid('id').primaryKey().defaultRandom(),
  editionId: uuid('edition_id').notNull().references(() => editions.id, { onDelete: 'cascade' }),
  codeHash: bytea('code_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  claimedAt: ts('claimed_at'),
  claimedBy: uuid('claimed_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const readingProgress = pgTable(
  'reading_progress',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    bookId: uuid('book_id').notNull().references(() => books.id, { onDelete: 'cascade' }),
    locator: text('locator').notNull(),
    progress: real('progress').notNull(),
    xpointer: text('xpointer'),
    device: text('device'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.bookId] })],
);

export const annotations = pgTable('annotations', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  bookId: uuid('book_id').notNull().references(() => books.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: ['bookmark', 'highlight'] }).notNull(),
  locator: text('locator').notNull(),
  color: text('color', { enum: ['yellow', 'green', 'blue', 'pink'] }),
  quote: text('quote').notNull().default(''),
  note: text('note').notNull().default(''),
  label: text('label').notNull().default(''),
  progress: real('progress'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** book_id has no foreign key: time read stays when the book is deleted. */
export const readingDays = pgTable(
  'reading_days',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    bookId: uuid('book_id').notNull(),
    seconds: integer('seconds').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day, t.bookId] })],
);

export const audiobooks = pgTable('audiobooks', {
  bookId: uuid('book_id').primaryKey().references(() => books.id, { onDelete: 'cascade' }),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  duration: real('duration').notNull(),
  chapters: jsonb('chapters').$type<{ title: string; start: number }[]>().notNull().default([]),
  ebookId: uuid('ebook_id').references(() => books.id, { onDelete: 'set null' }),
});

/** Who an organiser has invited to read with them, and which books each may read. */
export const familyMembers = pgTable('family_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  email: citext('email').notNull(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: ts('expires_at').notNull(),
  joinedAt: ts('joined_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});
export const familyShares = pgTable('family_shares', {
  bookId: uuid('book_id').notNull().references(() => books.id, { onDelete: 'cascade' }),
  memberId: uuid('member_id').notNull().references(() => familyMembers.id, { onDelete: 'cascade' }),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.memberId, t.bookId] })]);

/** Book clubs: who reads along, with which copy, and what they share. */
export const clubs = pgTable('clubs', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  authors: text('authors').notNull().default(''),
  codeHash: bytea('code_hash').unique(),
  codeExpiresAt: ts('code_expires_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});
export const clubMembers = pgTable('club_members', {
  clubId: uuid('club_id').notNull().references(() => clubs.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  bookId: uuid('book_id').references(() => books.id, { onDelete: 'set null' }),
  progress: real('progress').notNull().default(0),
  joinedAt: ts('joined_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.clubId, t.userId] })]);
export const clubNotes = pgTable('club_notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  clubId: uuid('club_id').notNull(),
  userId: uuid('user_id').notNull(),
  parentId: uuid('parent_id'),
  quote: text('quote').notNull().default(''),
  note: text('note').notNull().default(''),
  label: text('label').notNull().default(''),
  progress: real('progress').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});
export const clubReports = pgTable('club_reports', {
  noteId: uuid('note_id').notNull().references(() => clubNotes.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.noteId, t.userId] })]);

/** Saved words. `card` is ts-fsrs's state: only the API reads and writes it. */
export const savedWords = pgTable('saved_words', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  bookId: uuid('book_id').references(() => books.id, { onDelete: 'set null' }),
  word: text('word').notNull(),
  meaning: text('meaning').notNull().default(''),
  sentence: text('sentence').notNull().default(''),
  language: text('language'),
  due: ts('due').notNull().defaultNow(),
  card: jsonb('card'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const collections = pgTable('collections', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const collectionBooks = pgTable(
  'collection_books',
  {
    collectionId: uuid('collection_id').notNull().references(() => collections.id, { onDelete: 'cascade' }),
    bookId: uuid('book_id').notNull().references(() => books.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    addedAt: ts('added_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.collectionId, t.bookId] })],
);

export const SUB_STATUSES = ['none', 'trialing', 'active', 'past_due', 'canceled', 'incomplete', 'incomplete_expired', 'unpaid', 'paused'] as const;

export const subscriptions = pgTable('subscriptions', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  stripeCustomerId: text('stripe_customer_id').notNull().unique(),
  stripeSubscriptionId: text('stripe_subscription_id').unique(),
  planId: uuid('plan_id').references(() => plans.id, { onDelete: 'set null' }),
  status: text('status', { enum: SUB_STATUSES }).notNull().default('none'),
  currentPeriodEnd: ts('current_period_end'),
  cancelAt: ts('cancel_at'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const stripeEvents = pgTable('stripe_events', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  receivedAt: ts('received_at').notNull().defaultNow(),
});

export const ttsUsage = pgTable(
  'tts_usage',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    month: text('month').notNull(),
    characters: integer('characters').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.month] })],
);

export const connections = pgTable(
  'connections',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['readwise', 'notion'] }).notNull(),
    secretEnc: bytea('secret_enc').notNull(),
    target: text('target'),
    targetName: text('target_name'),
    status: text('status', { enum: ['ok', 'failing'] }).notNull().default('ok'),
    message: text('message'),
    sentAt: ts('sent_at'),
    busyUntil: ts('busy_until'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind] })],
);

export const connectionItems = pgTable(
  'connection_items',
  {
    userId: uuid('user_id').notNull(),
    kind: text('kind', { enum: ['readwise', 'notion'] }).notNull(),
    itemId: uuid('item_id').notNull(),
    remoteId: text('remote_id'),
    version: ts('version').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.itemId] })],
);

export const catalogues = pgTable('catalogues', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  url: text('url').notNull(),
  username: text('username'),
  secretEnc: bytea('secret_enc'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const koreaderLinks = pgTable('koreader_links', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  username: text('username').notNull(),
  keyHash: text('key_hash').notNull(),
  device: text('device'),
  seenAt: ts('seen_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const koreaderProgress = pgTable(
  'koreader_progress',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    document: text('document').notNull(),
    progress: text('progress').notNull(),
    percentage: real('percentage').notNull(),
    device: text('device').notNull().default(''),
    deviceId: text('device_id').notNull().default(''),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.document] })],
);
