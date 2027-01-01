-- AI services the owner adds in the admin portal (cloud ones, or one at home behind a tunnel), and which one does each job.
create table ai_services (
  id uuid primary key,
  kind text not null check (length(kind) between 1 and 30),
  -- What readers see when they are asked.
  name text not null check (length(name) between 1 and 60),
  -- Where requests go. Empty for Azure, which is addressed by region.
  url text check (url is null or url ~ '^https://'),
  region text check (region is null or region ~ '^[a-z0-9]{2,30}$'),
  -- Runs on the owner's own machine: readers are told so.
  own boolean not null default false,
  -- Sealed (workers/api/src/crypto.ts) and only ever used by the API.
  key_enc bytea,
  access_id text,
  access_secret_enc bytea,
  chat_model text,
  speech_model text,
  voices text[] not null default '{}',
  -- Most characters of a book sent in one request.
  max_chars integer not null default 56000 check (max_chars between 4000 and 60000),
  -- Goes up when the words go somewhere else, so readers are asked again.
  rev integer not null default 1,
  ok boolean not null default true,
  took_ms integer,
  created_at timestamptz not null default now()
);
alter table ai_services enable row level security;
create policy ai_services_system on ai_services using (app_is_system()) with check (app_is_system());
grant select, insert, update, delete on ai_services to digibook_app;

alter table app_settings
  -- Empty: Cloudflare Workers AI.
  add column ai_service uuid references ai_services (id) on delete restrict,
  add column ai_per_reader integer not null default 20 check (ai_per_reader between 1 and 1000000),
  add column ai_per_day integer not null default 200 check (ai_per_day between 1 and 1000000),
  add column translate_service uuid references ai_services (id) on delete restrict,
  add column translate_per_reader integer not null default 100000 check (translate_per_reader between 1 and 1000000000),
  add column translate_per_month integer not null default 2000000 check (translate_per_month between 1 and 1000000000),
  -- Empty: device voices only.
  add column voice_service uuid references ai_services (id) on delete restrict,
  add column voice_per_month integer not null default 500000 check (voice_per_month between 1 and 1000000000);

-- Azure keys now come from the portal instead of Cloudflare secrets, so translation waits for a service to be picked.
-- tts_provider, tts_region and translate_region are no longer read.
update app_settings set translate_access = 'off';
