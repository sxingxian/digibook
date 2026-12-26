-- digibook: Superior Niko (app.midnightpoetry.studio) may say what a reader is reading, once they link it.
--
-- They make a short code in Settings (works once, ten minutes) and type it there; it is swapped for a token that can
-- only ask the one question in workers/api/src/routes/niko.ts. Look only. The code (HMAC) and the token (SHA-256) are
-- kept only as hashes.

create table niko_links (
  user_id uuid primary key references users (id) on delete cascade,
  code_hash text unique,
  code_expires_at timestamptz,
  token_hash text unique,
  linked_at timestamptz,
  -- How often it asked in this hour.
  hour timestamptz,
  asked integer not null default 0
);

grant select, insert, update, delete on niko_links to digibook_app;
