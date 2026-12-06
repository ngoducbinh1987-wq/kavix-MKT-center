-- Applied on Supabase staging 06/12/2026 (not a schema migration: depends on the Vercel domain).
-- Calls the worker tick every minute with the token generated inside Vault (migration 0007).
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.unschedule(jobid) from cron.job where jobname = 'kmc-tick';
select cron.schedule('kmc-tick', '* * * * *', $job$
  select net.http_get(
    url := 'https://kavix-mkt-center.vercel.app/api/cron/tick',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'kmc_cron_token')),
    timeout_milliseconds := 60000
  );
$job$);
-- Pause: select cron.unschedule('kmc-tick');   Check: select * from net._http_response order by created desc limit 5;
