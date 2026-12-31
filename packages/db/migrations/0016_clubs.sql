-- Book clubs: up to twelve people read the same book, each with their own copy. Only what someone chooses to share is
-- here: short quotes, notes and how far they are. Never the book.
create table clubs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users (id) on delete cascade,
  title text not null check (length(title) between 1 and 500),
  authors text not null default '' check (length(authors) <= 500),
  -- SHA-256 of the code in the invitation link. The code itself is shown once and not kept.
  code_hash bytea unique check (code_hash is null or length(code_hash) = 32),
  code_expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index clubs_owner on clubs (owner_id);

create table club_members (
  club_id uuid not null references clubs (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  -- Their own copy. Gone, or not picked yet: empty.
  book_id uuid references books (id) on delete set null,
  -- The furthest they have been. Notes from beyond it stay hidden.
  progress real not null default 0 check (progress >= 0 and progress <= 1),
  joined_at timestamptz not null default now(),
  primary key (club_id, user_id)
);
create index club_members_user on club_members (user_id, book_id);

create table club_notes (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null,
  user_id uuid not null,
  -- An answer to another note.
  parent_id uuid references club_notes (id) on delete cascade,
  quote text not null default '' check (length(quote) <= 400),
  note text not null default '' check (length(note) <= 1000),
  label text not null default '' check (length(label) <= 300),
  progress real not null check (progress >= 0 and progress <= 1),
  created_at timestamptz not null default now(),
  check (quote <> '' or note <> ''),
  -- Leaving a club takes one's notes along.
  foreign key (club_id, user_id) references club_members (club_id, user_id) on delete cascade
);
create index club_notes_club on club_notes (club_id, progress);
create index club_notes_member on club_notes (club_id, user_id);
create index club_notes_parent on club_notes (parent_id) where parent_id is not null;

create table club_reports (
  note_id uuid not null references club_notes (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (note_id, user_id)
);

-- The clubs this reader is in. Runs as the owner of the table, or the rule on club_members would ask itself.
create function my_clubs() returns setof uuid language sql stable security definer set search_path = public as $$
  select club_id from club_members where user_id = app_user_id()
$$;
revoke all on function my_clubs() from public;
grant execute on function my_clubs() to digibook_app;

alter table clubs enable row level security;
create policy clubs_read on clubs for select using (id in (select my_clubs()));
create policy clubs_owner on clubs using (owner_id = app_user_id()) with check (owner_id = app_user_id());
create policy clubs_system on clubs using (app_is_system()) with check (app_is_system());

alter table club_members enable row level security;
create policy club_members_read on club_members for select using (club_id in (select my_clubs()));
-- Joining goes through the API, which checks the code first (asSystem).
create policy club_members_self on club_members for update using (user_id = app_user_id()) with check (user_id = app_user_id());
create policy club_members_leave on club_members for delete using (user_id = app_user_id() or exists (select 1 from clubs c where c.id = club_id and c.owner_id = app_user_id()));
create policy club_members_system on club_members using (app_is_system()) with check (app_is_system());

alter table club_notes enable row level security;
create policy club_notes_read on club_notes for select using (club_id in (select my_clubs()));
create policy club_notes_write on club_notes for insert with check (user_id = app_user_id() and club_id in (select my_clubs()));
create policy club_notes_remove on club_notes for delete using (user_id = app_user_id() or exists (select 1 from clubs c where c.id = club_id and c.owner_id = app_user_id()));
create policy club_notes_system on club_notes using (app_is_system()) with check (app_is_system());

alter table club_reports enable row level security;
create policy club_reports_self on club_reports using (user_id = app_user_id()) with check (user_id = app_user_id());
create policy club_reports_system on club_reports using (app_is_system()) with check (app_is_system());

grant select, insert, update, delete on clubs, club_members, club_notes, club_reports to digibook_app;
