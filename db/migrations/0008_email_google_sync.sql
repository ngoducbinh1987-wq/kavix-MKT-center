-- 0008: internal email delivery state on notifications + secret refs for the new connections.
-- Data-only settings (GA4 property ID, GSC site URL) are set per environment in kmc.integrations.config (see RUNBOOK §9).

alter table kmc.notifications
  add column if not exists email_status text check (email_status in ('sending','sent','failed')),
  add column if not exists email_attempts int not null default 0,
  add column if not exists emailed_at timestamptz,
  add column if not exists email_error text;

create index if not exists notifications_email_pending_idx on kmc.notifications (created_at) where email_status is null or email_status = 'failed';

update kmc.integrations set secret_ref = 'GOOGLE_SA_JSON' where provider in ('gsc','ga4') and secret_ref is null;
update kmc.integrations set secret_ref = 'SMTP_PASS' where provider = 'email_internal' and secret_ref is null;
update kmc.integrations set secret_ref = 'WP_PRODUCTION_APP_PASSWORD' where provider = 'wordpress' and secret_ref = 'WP_STAGING_APP_PASSWORD';
