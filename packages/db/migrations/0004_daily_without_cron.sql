-- digibook: the daily checks run from ordinary API traffic instead of a Cloudflare cron trigger.
--
-- The first request after 24 hours claims the run by moving daily_job_at forward in one update, so two requests at
-- the same moment never both run it (workers/api/src/jobs.ts maybeDaily).

alter table app_settings add column daily_job_at timestamptz;
