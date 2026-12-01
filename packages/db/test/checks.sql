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
