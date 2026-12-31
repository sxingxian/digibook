-- Books from authors: someone the staff approved puts a book up once and hands out single-use links. A reader who uses
-- one gets an ordinary book in their library (a row in books) that points at the author's file, so notes, clubs and
-- everything else work as for any book, and the file is stored once.
alter table users add column author boolean not null default false;

create table editions (
  id uuid primary key default gen_random_uuid(),
  -- Empty after the author deletes their account: readers keep their copies.
  author_id uuid references users (id) on delete set null,
  title text not null check (length(title) between 1 and 500),
  authors text not null default '' check (length(authors) <= 500),
  language text check (language is null or length(language) <= 35),
  format text not null check (format in ('epub', 'pdf', 'cbz', 'mobi', 'azw3', 'fb2')),
  source_id uuid not null references storage_sources (id) on delete restrict,
  -- Empty until the first upload is complete, and again once taken down.
  object_key text,
  size_bytes bigint not null check (size_bytes > 0),
  chunk_size integer not null,
  -- Wrapped with a key made from the edition's id, so one row change gives every reader a new version.
  dek_wrapped bytea not null,
  nonce bytea not null check (length(nonce) = 12),
  -- The id the pieces of the file were sealed with (its upload).
  sealed_as uuid not null,
  file_hash text,
  cover bytea check (cover is null or length(cover) <= 262144),
  cover_type text check (cover_type is null or cover_type in ('image/webp', 'image/jpeg', 'image/png')),
  -- Whether links work right now. The author's switch.
  open boolean not null default true,
  taken_down_at timestamptz,
  created_at timestamptz not null default now()
);
create index editions_author on editions (author_id);

alter table books
  add column edition_id uuid references editions (id) on delete restrict,
  add column sealed_as uuid;
create index books_edition on books (edition_id) where edition_id is not null;
create unique index books_one_copy on books (owner_id, edition_id) where edition_id is not null and status = 'ready';

create table claims (
  id uuid primary key default gen_random_uuid(),
  edition_id uuid not null references editions (id) on delete cascade,
  -- SHA-256 of the code. The code can be made again from this row's id and FILE_KEY_SECRET, so an author can download
  -- unused links later, and a copy of the database alone opens nothing.
  code_hash bytea not null unique check (length(code_hash) = 32),
  expires_at timestamptz not null,
  claimed_at timestamptz,
  claimed_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index claims_edition on claims (edition_id, id) where claimed_at is null;
create index claims_by on claims (claimed_by) where claimed_by is not null;

alter table editions enable row level security;
create policy editions_author on editions using (author_id = app_user_id()) with check (author_id = app_user_id());
create policy editions_system on editions using (app_is_system()) with check (app_is_system());
alter table claims enable row level security;
create policy claims_author on claims using (exists (select 1 from editions e where e.id = edition_id and e.author_id = app_user_id())) with check (exists (select 1 from editions e where e.id = edition_id and e.author_id = app_user_id()));
create policy claims_system on claims using (app_is_system()) with check (app_is_system());
grant select, insert, update, delete on editions, claims to digibook_app;

-- A copy of an author's book takes no space of the reader's. The file itself counts once, for digibook as a whole.
create or replace function storage_totals(for_user uuid default null)
returns table (books bigint, hosted_bytes bigint, own_bytes bigint)
language sql stable security definer set search_path = public as $$
  select count(*),
         (coalesce(sum(b.size_bytes) filter (where s.owner_id is null and b.edition_id is null), 0)
           + case when for_user is null then (select coalesce(sum(e.size_bytes), 0) from editions e where e.object_key is not null) else 0 end)::bigint,
         coalesce(sum(b.size_bytes) filter (where s.owner_id is not null), 0)::bigint
  from books b join storage_sources s on s.id = b.source_id
  where for_user is null or b.owner_id = for_user
$$;
