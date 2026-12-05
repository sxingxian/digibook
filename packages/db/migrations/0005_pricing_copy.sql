-- digibook: the words on the landing page pricing section, edited in Admin, Plans.
--
-- Null means "use the built-in words" (workers/api/src/pricing.ts DEFAULT_PRICING_COPY). The API checks the shape
-- and lengths before it saves; the check below only stops a non-object from landing here by other routes.

alter table app_settings add column if not exists pricing_copy jsonb;
alter table app_settings add constraint app_settings_pricing_copy_object check (pricing_copy is null or jsonb_typeof(pricing_copy) = 'object');
