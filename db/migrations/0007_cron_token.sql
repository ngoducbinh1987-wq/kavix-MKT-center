-- Cron token generated INSIDE the database (Supabase Vault) so no person or agent has to copy it:
-- pg_cron sends it as "Authorization: Bearer <token>", the app checks it with kmc.cron_token_ok (hash compare).
-- Without Vault (local Postgres) the function returns false and only the CRON_SECRET env var works.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'vault') then
    if not exists (select 1 from vault.secrets where name = 'kmc_cron_token') then
      perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'kmc_cron_token', 'KAVIX worker tick token (generated in DB)');
    end if;
    execute $f$
      create or replace function kmc.cron_token_ok(p_token text) returns boolean
      language sql security definer set search_path = pg_catalog, pg_temp stable as $b$
        select coalesce((select extensions.digest(s.decrypted_secret, 'sha256') = extensions.digest(coalesce(p_token, ''), 'sha256')
                           from vault.decrypted_secrets s where s.name = 'kmc_cron_token'), false)
      $b$ $f$;
  else
    create or replace function kmc.cron_token_ok(p_token text) returns boolean
    language sql security definer set search_path = pg_catalog, pg_temp stable as $b$ select false $b$;
  end if;
end $$;
revoke all on function kmc.cron_token_ok(text) from public;
grant execute on function kmc.cron_token_ok(text) to kmc_web, kmc_worker;
