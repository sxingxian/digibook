-- The daily job runs on the first API request after it is due, not on a Cloudflare cron trigger.
-- The API claims a run by moving this timestamp forward, so only one request starts each day's run.
alter table app_settings add column if not exists daily_job_at timestamptz;
