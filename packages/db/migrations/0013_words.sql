-- Words a reader saved while reading, with the sentence they were in, and when to see each one again. `card` is the
-- spaced repetition state (ts-fsrs), written by the API only. The words stay when their book is deleted.
create table saved_words (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  book_id uuid references books (id) on delete set null,
  word text not null check (length(word) between 1 and 120),
  meaning text not null default '' check (length(meaning) <= 600),
  sentence text not null default '' check (length(sentence) <= 700),
  language text check (length(language) <= 35),
  due timestamptz not null default now(),
  card jsonb,
  created_at timestamptz not null default now()
);
create unique index saved_words_once on saved_words (user_id, lower(word));
alter table saved_words enable row level security;
create policy saved_words_owner on saved_words using (user_id = app_user_id()) with check (user_id = app_user_id());
grant select, insert, update, delete on saved_words to digibook_app;
