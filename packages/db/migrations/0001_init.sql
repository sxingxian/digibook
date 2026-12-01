-- digibook: accounts (Better Auth), settings, invites, plans and the audit log.
-- Runs as the database owner on each production deploy (packages/db/scripts/migrate.mjs).
-- The API connects as digibook_app, which gets only the grants listed here.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'digibook_app') then
    -- Normally created in the Neon console first (that is where it gets its password). This keeps local tests working.
    create role digibook_app nologin;
  end if;
end $$;

grant usage on schema public to digibook_app;

create extension if not exists citext;

-- Shared updated_at trigger
create function set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ===== Accounts (field names follow Better Auth; the API maps them in packages/db/src/schema.ts) =====

create table users (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  email citext not null unique,
  email_verified boolean not null default false,
  image text,
  role text not null default 'reader' check (role in ('reader', 'admin', 'owner')),
  banned boolean not null default false,
  ban_reason text,
  theme text not null default 'system' check (theme in ('system', 'light', 'dark')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint email_shape check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  constraint name_length check (length(name) <= 120)
);
create trigger users_updated before update on users for each row execute function set_updated_at();

create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  token text not null unique,
  expires_at timestamptz not null,
  ip_address text,
  user_agent text,
  -- Which site the session belongs to. An app session never works on the admin portal, and the other way round.
  surface text not null default 'app' check (surface in ('app', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sessions_user on sessions (user_id);
create trigger sessions_updated before update on sessions for each row execute function set_updated_at();

create table accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  account_id text not null,
  provider_id text not null,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  password text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index accounts_user on accounts (user_id);
create trigger accounts_updated before update on accounts for each row execute function set_updated_at();

-- Magic-link tokens and passkey challenges. Short-lived; the API deletes them when used.
create table verifications (
  id uuid primary key default gen_random_uuid(),
  identifier text not null,
  value text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index verifications_identifier on verifications (identifier);

create table passkeys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text,
  public_key text not null,
  credential_id text not null unique,
  counter integer not null,
  device_type text not null,
  backed_up boolean not null,
  transports text,
  aaguid text,
  created_at timestamptz default now()
);
create index passkeys_user on passkeys (user_id);

-- Sign-in rate limits, shared by every Worker instance.
create table rate_limits (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  count integer not null,
  last_request bigint not null
);

-- ===== Settings and invites =====

create table app_settings (
  id smallint primary key default 1 check (id = 1),
  signup_mode text not null default 'invite' check (signup_mode in ('open', 'invite', 'closed')),
  -- Empty means any domain.
  allowed_domains text[] not null default '{}',
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into app_settings (id) values (1);
create trigger app_settings_updated before update on app_settings for each row execute function set_updated_at();

-- While sign-up is "Invite only", only these addresses can create an account (the magic link proves the inbox).
create table invites (
  id uuid primary key default gen_random_uuid(),
  email citext not null,
  invited_by uuid references users (id) on delete set null,
  expires_at timestamptz not null default now() + interval '14 days',
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index invites_open_email on invites (email) where used_at is null;

-- ===== Plans (edited in the admin portal and pushed to Stripe in phase 2) =====

create table plans (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code in ('free', 'plus')),
  name text not null,
  interval text check (interval in ('month', 'year')),
  price_minor integer not null default 0 check (price_minor >= 0),
  currency text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  stripe_price_id text,
  -- Optional per-reader cap on hosted storage. Null means fair use of the shared pool.
  per_reader_cap_bytes bigint check (per_reader_cap_bytes is null or per_reader_cap_bytes > 0),
  tts_chars_month integer not null default 0,
  show_on_pricing boolean not null default true,
  active boolean not null default true,
  sort smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint free_has_no_interval check ((code = 'free') = (interval is null))
);
create unique index plans_code_interval on plans (code, coalesce(interval, ''));
create trigger plans_updated before update on plans for each row execute function set_updated_at();

-- Example prices from the plan; change them in the admin portal.
insert into plans (code, name, interval, price_minor, currency, tts_chars_month, sort) values
  ('free', 'Free', null, 0, 'SGD', 0, 0),
  ('plus', 'Plus monthly', 'month', 690, 'SGD', 500000, 1),
  ('plus', 'Plus yearly', 'year', 6900, 'SGD', 500000, 2);

-- ===== Audit log: append-only =====

create table audit_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_role text,
  action text not null,
  target_type text,
  target_id text,
  -- SHA-256 of the IP with a server-side salt: lets staff spot one source without storing the address itself.
  ip_hash text,
  user_agent text,
  result text not null default 'ok' check (result in ('ok', 'denied', 'failed')),
  metadata jsonb not null default '{}'
);
create index audit_events_at on audit_events (at desc);
create index audit_events_actor on audit_events (actor_id, at desc);

create function audit_events_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'audit_events is append-only';
end $$;
create trigger audit_events_no_update before update or delete on audit_events
  for each row execute function audit_events_immutable();
create trigger audit_events_no_truncate before truncate on audit_events
  for each statement execute function audit_events_immutable();

-- ===== Grants for the API role =====

grant select, insert, update, delete on users, sessions, accounts, verifications, passkeys, rate_limits, invites to digibook_app;
grant select, update on app_settings to digibook_app;
grant select, update on plans to digibook_app;
grant select, insert on audit_events to digibook_app;
grant usage on sequence audit_events_id_seq to digibook_app;
