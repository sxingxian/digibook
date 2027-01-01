-- Translation (Azure Translator) and AI help (Workers AI). Both stay off until an admin switches them on, for whom they choose.
alter table app_settings
  add column translate_access text not null default 'off' check (translate_access in ('off', 'staff', 'plus', 'everyone')),
  add column translate_region text check (translate_region is null or translate_region ~ '^[a-z0-9]{2,30}$'),
  add column ai_access text not null default 'off' check (ai_access in ('off', 'staff', 'plus', 'everyone'));
