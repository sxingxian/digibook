-- Behaviour the API relies on. Any failed check raises and stops the run.

-- The audit log cannot be edited or deleted, even by the owner.
insert into audit_events (action) values ('test.event');
do $$ begin
  update audit_events set action = 'changed';
  raise exception 'audit_events allowed an update';
exception when raise_exception then
  if sqlerrm <> 'audit_events is append-only' then raise; end if;
end $$;
do $$ begin
  delete from audit_events;
  raise exception 'audit_events allowed a delete';
exception when raise_exception then
  if sqlerrm <> 'audit_events is append-only' then raise; end if;
end $$;

-- Emails are unique without regard to case.
insert into users (email) values ('Reader@Example.com');
do $$ begin
  insert into users (email) values ('reader@example.com');
  raise exception 'duplicate email accepted';
exception when unique_violation then null;
end $$;

-- Only one open invite per address.
insert into invites (email) values ('friend@example.com');
do $$ begin
  insert into invites (email) values ('FRIEND@example.com');
  raise exception 'duplicate open invite accepted';
exception when unique_violation then null;
end $$;

-- The API role can read but not rewrite the audit log, and cannot touch the migrations table.
do $$ begin
  if has_table_privilege('digibook_app', 'audit_events', 'UPDATE') then raise exception 'digibook_app can update audit_events'; end if;
  if has_table_privilege('digibook_app', 'audit_events', 'DELETE') then raise exception 'digibook_app can delete audit_events'; end if;
  if has_table_privilege('digibook_app', 'schema_migrations', 'SELECT') then raise exception 'digibook_app can read schema_migrations'; end if;
  if has_table_privilege('digibook_app', 'plans', 'DELETE') then raise exception 'digibook_app can delete plans'; end if;
end $$;

-- Settings is a single row, defaulting to invite only.
do $$ begin
  if (select signup_mode from app_settings) <> 'invite' then raise exception 'default sign-up mode is not invite'; end if;
end $$;

-- Row-level security: the API role sees no books unless app.user_id names their owner.
insert into books (owner_id, source_id, object_key, format, title, size_bytes, chunk_size, dek_wrapped, nonce)
  select u.id, s.id, 'books/x', 'epub', 'Test', 1, 8388608, '\x00', '\x000000000000000000000000'
  from users u, storage_sources s where u.email = 'reader@example.com' and s.owner_id is null;
set role digibook_app;
do $$ begin
  if (select count(*) from books) <> 0 then raise exception 'books visible without app.user_id'; end if;
  perform set_config('app.user_id', (select id::text from users where email = 'reader@example.com'), true);
  if (select count(*) from books) <> 1 then raise exception 'owner cannot see their book'; end if;
  perform set_config('app.user_id', gen_random_uuid()::text, true);
  if (select count(*) from books) <> 0 then raise exception 'another reader can see the book'; end if;
  if (select count(*) from storage_sources) <> 1 then raise exception 'hosted storage row not visible'; end if;
end $$;
reset role;
delete from books;
