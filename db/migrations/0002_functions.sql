-- Cross-tenant SECURITY DEFINER functions (owned by kmc_definer) + budget functions (invoker, RLS applies).

-- ---------------------------------------------------------------- auth lookups (before org context exists)
create or replace function kmc.auth_find_user(p_email text)
returns table (id uuid, org_id uuid, role text, status text, password_hash text, full_name text)
language sql security definer set search_path = kmc, pg_temp stable as $$
  select u.id, u.org_id, u.role, u.status, u.password_hash, u.full_name
    from kmc.users u where lower(u.email) = lower(trim(p_email)) limit 1
$$;

create or replace function kmc.session_resolve(p_token_hash text)
returns table (user_id uuid, org_id uuid, role text, full_name text, email text, org_slug text, org_name text)
language sql security definer set search_path = kmc, pg_temp stable as $$
  select u.id, u.org_id, u.role, u.full_name, u.email, o.slug, o.name
    from kmc.sessions s
    join kmc.users u on u.id = s.user_id
    join kmc.organizations o on o.id = u.org_id
   where s.token_hash = p_token_hash and s.revoked_at is null and s.expires_at > now() and u.status = 'active'
$$;

create or replace function kmc.org_id_by_slug(p_slug text) returns uuid
language sql security definer set search_path = kmc, pg_temp stable as $$
  select id from kmc.organizations where slug = p_slug
$$;

-- ---------------------------------------------------------------- queue (claim / heartbeat / reap)
create or replace function kmc.claim_next_task(p_worker text, p_lease_seconds int)
returns setof kmc.tasks
language sql security definer set search_path = kmc, pg_temp as $$
  with c as (
    select t.id from kmc.tasks t
     where t.status = 'queued' and t.next_run_at <= now() and not t.cancel_requested
       and not exists (
         select 1 from kmc.task_dependencies d join kmc.tasks p on p.id = d.depends_on_id
          where d.task_id = t.id and p.status <> 'succeeded')
       and not exists (
         select 1 from kmc.control_flags f where f.org_id = t.org_id and f.scope = 'all' and f.active)
     order by t.priority, t.created_at
     for update of t skip locked
     limit 1)
  update kmc.tasks t
     set status = 'running', attempts = t.attempts + 1, lease_owner = p_worker,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds), heartbeat_at = now(),
         started_at = coalesce(t.started_at, now())
    from c where t.id = c.id
  returning t.*
$$;

create or replace function kmc.heartbeat_task(p_task uuid, p_worker text, p_lease_seconds int) returns boolean
language plpgsql security definer set search_path = kmc, pg_temp as $$
declare n int;
begin
  update kmc.tasks set heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => p_lease_seconds)
   where id = p_task and status = 'running' and lease_owner = p_worker;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- Expired leases: retry with backoff, or fail + dead-letter when attempts are exhausted.
create or replace function kmc.reap_expired_leases() returns int
language plpgsql security definer set search_path = kmc, pg_temp as $$
declare r record; n int := 0;
begin
  for r in select * from kmc.tasks where status = 'running' and lease_expires_at < now() for update skip locked loop
    update kmc.agent_runs set status = 'failed', error_code = 'LEASE_EXPIRED', ended_at = now()
     where task_id = r.id and status = 'running';
    if r.attempts >= r.max_attempts then
      update kmc.tasks set status = 'failed', last_error = 'lease expired; attempts exhausted', lease_owner = null where id = r.id;
      insert into kmc.dead_letters (org_id, source_type, source_id, reason, payload)
        values (r.org_id, 'task', r.id, 'lease expired; attempts exhausted', jsonb_build_object('agent_id', r.agent_id, 'attempts', r.attempts));
    else
      update kmc.tasks set status = 'queued', lease_owner = null, last_error = 'lease expired; requeued',
             next_run_at = now() + make_interval(secs => least(300, (2 ^ r.attempts)::int * 5))
       where id = r.id;
    end if;
    insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
      values (r.org_id, 'system:reaper', 'task.lease_expired', 'task', r.id::text, jsonb_build_object('attempts', r.attempts));
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- schedules
create or replace function kmc.list_enabled_schedules()
returns table (id uuid, org_id uuid, name text, cron text, timezone text, workflow_id text, params jsonb, last_fired_for timestamptz, created_at timestamptz)
language sql security definer set search_path = kmc, pg_temp stable as $$
  select s.id, s.org_id, s.name, s.cron, s.timezone, s.workflow_id, s.params, s.last_fired_for, s.created_at
    from kmc.schedules s where s.enabled
$$;

-- returns true only for the first worker that marks this fire time (no double firing)
create or replace function kmc.mark_schedule_fired(p_id uuid, p_fire timestamptz) returns boolean
language plpgsql security definer set search_path = kmc, pg_temp as $$
declare n int;
begin
  update kmc.schedules set last_fired_for = p_fire
   where id = p_id and (last_fired_for is null or last_fired_for < p_fire);
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- ---------------------------------------------------------------- budget (invoker: runs under the caller's org via RLS)
create or replace function kmc.budget_period(p_scope text) returns date
language sql stable as $$
  select case
    when p_scope like '%:day'   then (now() at time zone 'Asia/Ho_Chi_Minh')::date
    when p_scope like '%:month' then date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')::date
    else null end
$$;

-- Atomically reserve p_amount on every scope. Missing cap, unapproved cap or overflow => exception (fail closed).
create or replace function kmc.reserve_budget(p_scopes text[], p_amount numeric, p_run uuid) returns uuid
language plpgsql as $$
declare s text; b kmc.budgets; ids uuid[] := '{}'; rid uuid; p date;
begin
  if p_amount is null or p_amount <= 0 then raise exception 'BUDGET_BAD_AMOUNT' using errcode = 'P0001'; end if;
  foreach s in array p_scopes loop
    p := kmc.budget_period(s);
    if p is null then raise exception 'BUDGET_BAD_SCOPE:%', s using errcode = 'P0001'; end if;
    select * into b from kmc.budgets where org_id = kmc.current_org() and scope = s and period_start = p for update;
    if not found then raise exception 'BUDGET_MISSING:%', s using errcode = 'P0001'; end if;
    if b.approved_by is null then raise exception 'BUDGET_NOT_APPROVED:%', s using errcode = 'P0001'; end if;
    if b.spent + b.reserved + p_amount > b.limit_amount then raise exception 'BUDGET_EXCEEDED:%', s using errcode = 'P0001'; end if;
    -- an unsettled 'unknown' reservation means real spend is unknown: stop
    if exists (select 1 from kmc.cost_reservations r where r.org_id = kmc.current_org() and r.status = 'unknown' and b.id = any(r.budget_ids)) then
      raise exception 'BUDGET_COST_UNKNOWN:%', s using errcode = 'P0001';
    end if;
    ids := ids || b.id;
  end loop;
  update kmc.budgets set reserved = reserved + p_amount, updated_at = now() where id = any(ids);
  insert into kmc.cost_reservations (org_id, budget_ids, amount, run_id) values (kmc.current_org(), ids, p_amount, p_run) returning id into rid;
  return rid;
end $$;

-- p_actual null => actual cost unknown => reservation stays held and blocks further spend
create or replace function kmc.settle_budget(p_reservation uuid, p_actual numeric) returns void
language plpgsql as $$
declare r kmc.cost_reservations;
begin
  select * into r from kmc.cost_reservations where id = p_reservation and org_id = kmc.current_org() for update;
  if not found or r.status <> 'reserved' then raise exception 'RESERVATION_INVALID' using errcode = 'P0001'; end if;
  if p_actual is null then
    update kmc.cost_reservations set status = 'unknown' where id = r.id;
    return;
  end if;
  update kmc.budgets set reserved = greatest(0, reserved - r.amount), spent = spent + p_actual, updated_at = now() where id = any(r.budget_ids);
  update kmc.cost_reservations set status = 'settled', actual = p_actual, settled_at = now() where id = r.id;
end $$;

create or replace function kmc.release_budget(p_reservation uuid) returns void
language plpgsql as $$
declare r kmc.cost_reservations;
begin
  select * into r from kmc.cost_reservations where id = p_reservation and org_id = kmc.current_org() for update;
  if not found or r.status <> 'reserved' then return; end if;
  update kmc.budgets set reserved = greatest(0, reserved - r.amount), updated_at = now() where id = any(r.budget_ids);
  update kmc.cost_reservations set status = 'released', settled_at = now() where id = r.id;
end $$;

-- ---------------------------------------------------------------- ownership + grants
grant create on schema kmc to kmc_definer;  -- needed to own functions; kmc_definer is NOLOGIN
do $$
declare f text;
begin
  foreach f in array array[
    'kmc.auth_find_user(text)','kmc.session_resolve(text)','kmc.org_id_by_slug(text)',
    'kmc.claim_next_task(text,int)','kmc.heartbeat_task(uuid,text,int)','kmc.reap_expired_leases()',
    'kmc.list_enabled_schedules()','kmc.mark_schedule_fired(uuid,timestamptz)']
  loop
    execute format('alter function %s owner to kmc_definer', f);
    execute format('revoke all on function %s from public', f);
  end loop;
end $$;
grant execute on function kmc.auth_find_user(text), kmc.session_resolve(text), kmc.org_id_by_slug(text) to kmc_web;
grant execute on function kmc.claim_next_task(text,int), kmc.heartbeat_task(uuid,text,int), kmc.reap_expired_leases(),
  kmc.list_enabled_schedules(), kmc.mark_schedule_fired(uuid,timestamptz), kmc.org_id_by_slug(text) to kmc_worker;
grant execute on function kmc.reserve_budget(text[],numeric,uuid), kmc.settle_budget(uuid,numeric), kmc.release_budget(uuid),
  kmc.budget_period(text) to kmc_web, kmc_worker;
