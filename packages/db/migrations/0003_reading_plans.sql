-- digibook: annotations, collections, reading defaults, plans and billing, cloud voices, and the daily jobs.
--
-- Row-level security works as in 0002: the API sets app.user_id for each transaction. Jobs that must see every
-- reader's rows (the daily checks, the admin Files page) set app.system instead, through one helper
-- (workers/api/src/db.ts asSystem), and are written to the audit log when they change anything.

create function app_is_system() returns boolean language sql stable as $$
  select coalesce(current_setting('app.system', true), '') = 'on'
$$;
grant execute on function app_is_system() to digibook_app;

create policy books_system on books using (app_is_system()) with check (app_is_system());
create policy progress_system on reading_progress using (app_is_system()) with check (app_is_system());
create policy sources_system on storage_sources using (app_is_system()) with check (app_is_system());

-- ===== Bookmarks, highlights and notes =====

create table annotations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  book_id uuid not null references books (id) on delete cascade,
  kind text not null check (kind in ('bookmark', 'highlight')),
  -- EPUB: a CFI (a range for highlights). PDF: the page number.
  locator text not null check (length(locator) between 1 and 2000),
  color text check (color is null or color in ('yellow', 'green', 'blue', 'pink')),
  quote text not null default '' check (length(quote) <= 4000),
  note text not null default '' check (length(note) <= 4000),
  -- Chapter title or page label, shown in lists and exports.
  label text not null default '' check (length(label) <= 300),
  progress real check (progress is null or (progress >= 0 and progress <= 1)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index annotations_book on annotations (user_id, book_id, created_at);
create trigger annotations_updated before update on annotations for each row execute function set_updated_at();
alter table annotations enable row level security;
create policy annotations_owner on annotations using (user_id = app_user_id()) with check (user_id = app_user_id());
create policy annotations_system on annotations using (app_is_system()) with check (app_is_system());

-- ===== Collections =====

create table collections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  created_at timestamptz not null default now()
);
create unique index collections_name on collections (owner_id, lower(name));
alter table collections enable row level security;
create policy collections_owner on collections using (owner_id = app_user_id()) with check (owner_id = app_user_id());
create policy collections_system on collections using (app_is_system()) with check (app_is_system());

create table collection_books (
  collection_id uuid not null references collections (id) on delete cascade,
  book_id uuid not null references books (id) on delete cascade,
  owner_id uuid not null references users (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (collection_id, book_id)
);
create index collection_books_book on collection_books (book_id);
alter table collection_books enable row level security;
create policy collection_books_owner on collection_books using (owner_id = app_user_id()) with check (owner_id = app_user_id());
create policy collection_books_system on collection_books using (app_is_system()) with check (app_is_system());

-- ===== Reading defaults, on the account so they follow the reader =====

alter table users add column reading_prefs jsonb not null default '{}' check (pg_column_size(reading_prefs) <= 2048);

-- ===== Plans and billing (Stripe) =====

-- 'plus': Plus subscribers and staff may use hosted storage.
alter table app_settings drop constraint app_settings_hosted_storage_check;
alter table app_settings add constraint app_settings_hosted_storage_check check (hosted_storage in ('off', 'staff', 'plus', 'everyone'));
alter table app_settings
  -- The one Stripe product the Plus prices hang off. Created by the admin portal on the first push.
  add column stripe_product_id text,
  -- Cloud voices: which provider, and its region. The provider key is a Worker secret, never stored here.
  add column tts_provider text not null default 'off' check (tts_provider in ('off', 'azure')),
  add column tts_region text check (tts_region is null or tts_region ~ '^[a-z0-9]{2,30}$'),
  -- When the daily check last emailed staff about hosted storage, so it emails at most once a week.
  add column storage_alert_at timestamptz;

-- A price change makes a new Stripe price; the admin portal shows when a plan still needs pushing.
alter table plans add column stripe_synced_at timestamptz;

create table subscriptions (
  user_id uuid primary key references users (id) on delete cascade,
  stripe_customer_id text not null unique,
  stripe_subscription_id text unique,
  plan_id uuid references plans (id) on delete set null,
  status text not null default 'none' check (status in ('none', 'trialing', 'active', 'past_due', 'canceled', 'incomplete', 'incomplete_expired', 'unpaid', 'paused')),
  current_period_end timestamptz,
  cancel_at timestamptz,
  updated_at timestamptz not null default now()
);
create trigger subscriptions_updated before update on subscriptions for each row execute function set_updated_at();

-- Stripe may send an event more than once. Each id is handled once.
create table stripe_events (
  id text primary key check (length(id) <= 255),
  type text not null,
  received_at timestamptz not null default now()
);

-- ===== Cloud voices: characters used per reader per month =====

create table tts_usage (
  user_id uuid not null references users (id) on delete cascade,
  month date not null,
  characters integer not null default 0 check (characters >= 0),
  primary key (user_id, month)
);
alter table tts_usage enable row level security;
create policy tts_owner on tts_usage using (user_id = app_user_id()) with check (user_id = app_user_id());

-- ===== Grants =====

grant select, insert, update, delete on annotations, collections, collection_books to digibook_app;
grant select, insert, update on subscriptions to digibook_app;
grant select, insert, delete on stripe_events to digibook_app;
grant select, insert, update on tts_usage to digibook_app;
