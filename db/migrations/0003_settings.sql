-- Org-level settings (dealer targets, SLA, recipients). Values are configuration, not secrets.
create table kmc.org_settings (
  org_id uuid not null references kmc.organizations(id),
  key text not null,
  value jsonb not null,
  status text not null default 'draft' check (status in ('draft','approved')),   -- 'draft' = assumption awaiting CEO/Sales
  updated_by text not null,
  updated_at timestamptz not null default now(),
  primary key (org_id, key)
);
alter table kmc.org_settings enable row level security;
alter table kmc.org_settings force row level security;
create policy org_isolation on kmc.org_settings using (org_id = kmc.current_org() or current_user = 'kmc_definer')
  with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert, update on kmc.org_settings to kmc_web, kmc_worker, kmc_definer;

-- Stale reservations (worker died mid-call) become 'unknown' => block further spend until an admin reconciles.
create or replace function kmc.flag_stale_reservations(p_minutes int default 30) returns int
language plpgsql security definer set search_path = kmc, pg_temp as $$
declare n int;
begin
  update kmc.cost_reservations set status = 'unknown'
   where status = 'reserved' and created_at < now() - make_interval(mins => p_minutes);
  get diagnostics n = row_count;
  return n;
end $$;
alter function kmc.flag_stale_reservations(int) owner to kmc_definer;
revoke all on function kmc.flag_stale_reservations(int) from public;
grant execute on function kmc.flag_stale_reservations(int) to kmc_worker;

-- Admin reconciliation of an 'unknown' reservation once the provider invoice/usage is checked.
create or replace function kmc.reconcile_reservation(p_reservation uuid, p_actual numeric) returns void
language plpgsql as $$
declare r kmc.cost_reservations;
begin
  select * into r from kmc.cost_reservations where id = p_reservation and org_id = kmc.current_org() for update;
  if not found or r.status <> 'unknown' then raise exception 'RESERVATION_NOT_UNKNOWN' using errcode = 'P0001'; end if;
  if p_actual is null or p_actual < 0 then raise exception 'ACTUAL_REQUIRED' using errcode = 'P0001'; end if;
  update kmc.budgets set reserved = greatest(0, reserved - r.amount), spent = spent + p_actual, updated_at = now() where id = any(r.budget_ids);
  update kmc.cost_reservations set status = 'settled', actual = p_actual, settled_at = now() where id = r.id;
end $$;
grant execute on function kmc.reconcile_reservation(uuid, numeric) to kmc_web;
