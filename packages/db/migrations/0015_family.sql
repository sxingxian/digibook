-- Family library: a reader with Plus invites up to five people and picks which books each may read. The file stays the
-- organiser's; everyone keeps their own place, highlights and notes.
create table family_members (
  id uuid primary key default gen_random_uuid(),
  -- The organiser.
  owner_id uuid not null references users (id) on delete cascade,
  email citext not null check (length(email::text) <= 254),
  -- Empty until the person with that address has joined.
  user_id uuid references users (id) on delete cascade,
  expires_at timestamptz not null,
  joined_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, email),
  unique (id, owner_id),
  check ((user_id is null) = (joined_at is null)),
  check (user_id is distinct from owner_id)
);
-- One family each.
create unique index family_members_user on family_members (user_id) where user_id is not null;
create index family_members_email on family_members (email) where user_id is null;

alter table books add constraint books_id_owner unique (id, owner_id);
create table family_shares (
  book_id uuid not null,
  member_id uuid not null,
  owner_id uuid not null,
  primary key (member_id, book_id),
  -- Only the organiser's own books, with the organiser's own family.
  foreign key (book_id, owner_id) references books (id, owner_id) on delete cascade,
  foreign key (member_id, owner_id) references family_members (id, owner_id) on delete cascade
);
create index family_shares_book on family_shares (book_id);

alter table family_members enable row level security;
create policy family_members_owner on family_members using (owner_id = app_user_id()) with check (owner_id = app_user_id());
create policy family_members_self on family_members for select using (user_id = app_user_id());
create policy family_members_system on family_members using (app_is_system()) with check (app_is_system());

alter table family_shares enable row level security;
create policy family_shares_owner on family_shares using (owner_id = app_user_id()) with check (owner_id = app_user_id());
create policy family_shares_system on family_shares using (app_is_system()) with check (app_is_system());
create policy family_shares_self on family_shares for select using (exists (select 1 from family_members m where m.id = member_id and m.user_id = app_user_id()));

-- Shared books show only where the API asks for them (asReader in workers/api/src/db.ts), and only to read. Everything
-- else goes on seeing a reader's own books alone, and no one but the owner can ever change or delete one.
create function app_with_family() returns boolean language sql stable as $$ select coalesce(current_setting('app.family', true), '') = 'on' $$;
create policy books_family on books for select using (app_with_family() and status = 'ready' and id in (select s.book_id from family_shares s join family_members m on m.id = s.member_id where m.user_id = app_user_id()));
create policy audiobooks_family on audiobooks for select using (app_with_family() and book_id in (select s.book_id from family_shares s join family_members m on m.id = s.member_id where m.user_id = app_user_id()));

grant select, insert, update, delete on family_members, family_shares to digibook_app;
grant execute on function app_with_family() to digibook_app;
