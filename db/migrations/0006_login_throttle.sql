-- Shared login throttle (serverless: many function instances, so an in-memory counter is not enough).
-- Keys are sha256 hashes (IP / email), never raw values. Only reachable through SECURITY DEFINER functions.
create table kmc.login_failures (
  key_hash text not null,
  at timestamptz not null default now()
);
create index login_failures_key_idx on kmc.login_failures (key_hash, at desc);
alter table kmc.login_failures enable row level security;
alter table kmc.login_failures force row level security;
create policy definer_only on kmc.login_failures using (current_user = 'kmc_definer') with check (current_user = 'kmc_definer');
grant select, insert, delete on kmc.login_failures to kmc_definer;

create or replace function kmc.login_throttled(p_keys text[], p_max int, p_window_sec int) returns boolean
language sql security definer set search_path = kmc, pg_temp stable as $$
  select exists (
    select 1 from kmc.login_failures f where f.key_hash = any(p_keys) and f.at > now() - make_interval(secs => p_window_sec)
    group by f.key_hash having count(*) >= p_max)
$$;

create or replace function kmc.login_failed(p_keys text[]) returns void
language sql security definer set search_path = kmc, pg_temp as $$
  delete from kmc.login_failures where at < now() - interval '1 day';
  insert into kmc.login_failures (key_hash) select unnest(p_keys);
$$;

alter function kmc.login_throttled(text[], int, int) owner to kmc_definer;
alter function kmc.login_failed(text[]) owner to kmc_definer;
revoke all on function kmc.login_throttled(text[], int, int), kmc.login_failed(text[]) from public;
grant execute on function kmc.login_throttled(text[], int, int), kmc.login_failed(text[]) to kmc_web;
