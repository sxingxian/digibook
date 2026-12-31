-- Switches for features that open one by one: {"kindle": "everyone"}. A name that is missing is off.
alter table app_settings add column features jsonb not null default '{}' check (jsonb_typeof(features) = 'object');
