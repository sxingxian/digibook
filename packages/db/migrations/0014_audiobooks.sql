-- Audiobooks: one encrypted file like any other book, with its length, its chapters, and the ebook of the same work.
alter table books drop constraint books_format_check;
alter table books add constraint books_format_check check (format in ('epub', 'pdf', 'cbz', 'mobi', 'azw3', 'fb2', 'm4b', 'mp3'));

create table audiobooks (
  book_id uuid primary key references books (id) on delete cascade,
  owner_id uuid not null references users (id) on delete cascade,
  duration real not null check (duration > 0),
  -- [{ title, start }], start in seconds, in order.
  chapters jsonb not null default '[]' check (jsonb_typeof(chapters) = 'array'),
  ebook_id uuid references books (id) on delete set null
);
create index audiobooks_ebook on audiobooks (ebook_id) where ebook_id is not null;
alter table audiobooks enable row level security;
create policy audiobooks_owner on audiobooks using (owner_id = app_user_id()) with check (owner_id = app_user_id());
grant select, insert, update, delete on audiobooks to digibook_app;
