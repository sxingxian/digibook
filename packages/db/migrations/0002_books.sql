-- digibook: books, where their files live, and reading progress.
-- Book files are encrypted in the browser before upload (AES-256-GCM, one key per book). The key is stored here
-- wrapped with a per-reader key derived from FILE_KEY_SECRET, which only the API Worker holds.
--
-- Row-level security: the API sets app.user_id for the length of a transaction (workers/api/src/db.ts) and every
-- books query runs inside one, so a reader can only ever see or change their own rows, even if a query forgets to say so.

-- Who may use digibook's hosted storage (Cloudflare R2) until plans launch. Optional cap per reader, in bytes.
alter table app_settings
  add column hosted_storage text not null default 'staff' check (hosted_storage in ('off', 'staff', 'everyone')),
  add column hosted_cap_bytes bigint check (hosted_cap_bytes is null or hosted_cap_bytes > 0);

-- ===== Storage sources =====

create table storage_sources (
  id uuid primary key default gen_random_uuid(),
  -- null: digibook's own hosted storage (one row, kind r2). Otherwise a reader's own S3-compatible bucket.
  owner_id uuid references users (id) on delete cascade,
  kind text not null check (kind in ('r2', 's3')),
  name text not null check (length(name) between 1 and 80),
  endpoint text check (endpoint is null or endpoint ~ '^https://[^/?#@\s]+$'),
  bucket text check (bucket is null or bucket ~ '^[a-z0-9][a-z0-9.\-]{1,61}[a-z0-9]$'),
  region text check (region is null or region ~ '^[a-z0-9\-]{1,40}$'),
  access_key_id text check (access_key_id is null or length(access_key_id) between 3 and 200),
  -- The secret key, encrypted by the API (AES-256-GCM, 12-byte IV first). Never returned to the browser.
  secret_enc bytea,
  status text not null default 'ok' check (status in ('ok', 'failing')),
  last_check_at timestamptz,
  created_at timestamptz not null default now(),
  constraint hosted_is_r2 check ((owner_id is null) = (kind = 'r2')),
  constraint s3_complete check (kind <> 's3' or (endpoint is not null and bucket is not null and access_key_id is not null and secret_enc is not null))
);
create unique index storage_sources_one_hosted on storage_sources ((owner_id is null)) where owner_id is null;
create index storage_sources_owner on storage_sources (owner_id);
insert into storage_sources (owner_id, kind, name) values (null, 'r2', 'digibook hosted storage');

-- ===== Books =====

create table books (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users (id) on delete cascade,
  source_id uuid not null references storage_sources (id) on delete restrict,
  object_key text not null,
  format text not null check (format in ('epub', 'pdf')),
  title text not null check (length(title) between 1 and 500),
  authors text not null default '' check (length(authors) <= 500),
  language text check (language is null or length(language) <= 35),
  size_bytes bigint not null check (size_bytes > 0),
  -- Encryption: plaintext is cut into chunks of chunk_size bytes, each sealed with AES-GCM.
  chunk_size integer not null check (chunk_size between 1048576 and 16777216),
  dek_wrapped bytea not null,
  nonce bytea not null check (length(nonce) = 12),
  cover bytea check (cover is null or length(cover) <= 262144),
  cover_type text check (cover_type is null or cover_type in ('image/webp', 'image/jpeg', 'image/png')),
  status text not null default 'uploading' check (status in ('uploading', 'ready')),
  upload_id text,
  parts jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index books_owner on books (owner_id, created_at desc);
create index books_source on books (source_id);
create trigger books_updated before update on books for each row execute function set_updated_at();

create table reading_progress (
  user_id uuid not null references users (id) on delete cascade,
  book_id uuid not null references books (id) on delete cascade,
  -- EPUB: a CFI. PDF: the page number.
  locator text not null check (length(locator) <= 2000),
  progress real not null check (progress >= 0 and progress <= 1),
  device text check (device is null or length(device) <= 80),
  updated_at timestamptz not null default now(),
  primary key (user_id, book_id)
);
create index reading_progress_recent on reading_progress (user_id, updated_at desc);

-- ===== Row-level security =====

create function app_user_id() returns uuid language sql stable as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;

alter table books enable row level security;
create policy books_owner on books using (owner_id = app_user_id()) with check (owner_id = app_user_id());

alter table reading_progress enable row level security;
create policy progress_owner on reading_progress using (user_id = app_user_id()) with check (user_id = app_user_id());

alter table storage_sources enable row level security;
-- Everyone can see that hosted storage exists; readers see and manage only their own buckets.
create policy sources_read on storage_sources for select using (owner_id is null or owner_id = app_user_id());
create policy sources_insert on storage_sources for insert with check (owner_id = app_user_id());
create policy sources_update on storage_sources for update using (owner_id = app_user_id()) with check (owner_id = app_user_id());
create policy sources_delete on storage_sources for delete using (owner_id = app_user_id());

-- Totals for the admin overview and the hosted storage cap. Runs as the owner, so it sees every row, but returns
-- only sums, never titles or files.
create function storage_totals(for_user uuid default null)
returns table (books bigint, hosted_bytes bigint, own_bytes bigint)
language sql stable security definer set search_path = public as $$
  select count(*),
         coalesce(sum(b.size_bytes) filter (where s.owner_id is null), 0)::bigint,
         coalesce(sum(b.size_bytes) filter (where s.owner_id is not null), 0)::bigint
  from books b join storage_sources s on s.id = b.source_id
  where for_user is null or b.owner_id = for_user
$$;
revoke all on function storage_totals(uuid) from public;

-- ===== Grants for the API role =====

grant select, insert, update, delete on books, reading_progress to digibook_app;
grant select, insert, update, delete on storage_sources to digibook_app;
grant execute on function app_user_id() to digibook_app;
grant execute on function storage_totals(uuid) to digibook_app;
