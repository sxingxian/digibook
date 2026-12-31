-- Time spent reading, per reader, day and book. The day is the reader's own calendar day. No link to books: the time
-- stays when a book is deleted (only an id is kept, never a title). Readers can switch counting off and delete it all.
create table reading_days (
  user_id uuid not null references users (id) on delete cascade,
  day date not null,
  book_id uuid not null,
  seconds integer not null check (seconds between 1 and 86400),
  primary key (user_id, day, book_id)
);
alter table reading_days enable row level security;
create policy reading_days_owner on reading_days using (user_id = app_user_id()) with check (user_id = app_user_id());
grant select, insert, update, delete on reading_days to digibook_app;

-- When a book was finished, for the year's count. Books finished before this keep the date they were last read.
alter table books add column finished_at timestamptz;
update books b set finished_at = p.updated_at from reading_progress p where p.book_id = b.id and p.progress >= 0.995;

-- Every highlight, newest first.
create index annotations_recent on annotations (user_id, created_at desc, id desc) where kind = 'highlight';
