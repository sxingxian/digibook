-- Connections to other services: highlights to Readwise and Notion, OPDS catalogues, and KOReader's place sync.

-- One row per service. The key is sealed (workers/api/src/crypto.ts) and only ever used by the API.
create table connections (
  user_id uuid not null references users (id) on delete cascade,
  kind text not null check (kind in ('readwise', 'notion')),
  secret_enc bytea not null,
  -- Notion: the page that gets one page per book.
  target text,
  target_name text,
  status text not null default 'ok' check (status in ('ok', 'failing')),
  message text,
  sent_at timestamptz,
  -- Set while highlights are being sent, so two devices never send the same ones at once.
  busy_until timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, kind)
);
alter table connections enable row level security;
create policy connections_owner on connections using (user_id = app_user_id()) with check (user_id = app_user_id());

-- What has been sent: a highlight as it was then, or a book's page in Notion. Goes when the connection goes.
create table connection_items (
  user_id uuid not null,
  kind text not null,
  item_id uuid not null,
  remote_id text,
  version timestamptz not null default now(),
  primary key (user_id, kind, item_id),
  foreign key (user_id, kind) references connections (user_id, kind) on delete cascade
);
alter table connection_items enable row level security;
create policy connection_items_owner on connection_items using (user_id = app_user_id()) with check (user_id = app_user_id());

create table catalogues (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null,
  url text not null,
  username text,
  secret_enc bytea,
  created_at timestamptz not null default now()
);
create index catalogues_user on catalogues (user_id);
alter table catalogues enable row level security;
create policy catalogues_owner on catalogues using (user_id = app_user_id()) with check (user_id = app_user_id());

-- KOReader signs in with a name and password made here, not with the account. Only a keyed hash of the password is kept.
-- No row-level security: the name is looked up before anyone is known (as niko_links).
create table koreader_links (
  user_id uuid primary key references users (id) on delete cascade,
  username text not null unique,
  key_hash text not null,
  device text,
  seen_at timestamptz,
  created_at timestamptz not null default now()
);

-- KOReader knows a book by a fingerprint of its file, never by its title.
create table koreader_progress (
  user_id uuid not null references users (id) on delete cascade,
  document text not null,
  progress text not null,
  percentage real not null,
  device text not null default '',
  device_id text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, document)
);
alter table koreader_progress enable row level security;
create policy koreader_progress_owner on koreader_progress using (user_id = app_user_id()) with check (user_id = app_user_id());

grant select, insert, update, delete on connections, connection_items, catalogues, koreader_links, koreader_progress to digibook_app;

alter table books add column file_hash text check (file_hash ~ '^[0-9a-f]{32}$');
create index books_file_hash on books (owner_id, file_hash) where file_hash is not null;
-- The same place as KOReader writes it, for EPUBs.
alter table reading_progress add column xpointer text;
