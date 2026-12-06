-- Token & cost optimization: routing, per-call ledger, result cache, batch queue, benchmark, agent limits.

-- ---------------------------------------------------------------- prices: cache + batch
alter table kmc.model_prices
  add column cache_read_usd_per_mtok numeric(10,4) check (cache_read_usd_per_mtok >= 0),
  add column cache_write_usd_per_mtok numeric(10,4) check (cache_write_usd_per_mtok >= 0),
  add column batch_discount numeric(4,3) not null default 1 check (batch_discount > 0 and batch_discount <= 1);
-- NULL cache prices => cached tokens are charged at the full input price (conservative).
-- batch_discount 1 => no discount assumed until an admin enters the verified rate.

-- ---------------------------------------------------------------- routing table (tier -> model)
create table kmc.model_routes (
  org_id uuid not null references kmc.organizations(id),
  tier text not null check (tier in ('cheap','strong')),
  provider text not null check (provider in ('anthropic','openai')),
  model text not null,
  enabled boolean not null default true,
  note text,
  updated_by text not null,
  updated_at timestamptz not null default now(),
  primary key (org_id, tier)
);

-- ---------------------------------------------------------------- agent limits (new immutable version columns)
alter table kmc.agent_configs
  add column start_tier text not null default 'cheap' check (start_tier in ('cheap','strong')),
  add column max_tier text not null default 'cheap' check (max_tier in ('cheap','strong')),
  add column max_input_tokens int not null default 6000 check (max_input_tokens between 500 and 100000),
  add column max_llm_calls int not null default 3 check (max_llm_calls between 0 and 20),
  add column max_escalations int not null default 1 check (max_escalations between 0 and 2),
  add column cache_ttl_hours int not null default 336 check (cache_ttl_hours between 0 and 8760),
  add column batch_allowed boolean not null default false;

create or replace function kmc.agent_config_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if (new.system_prompt, new.prompt_version, new.model, new.provider, new.tools, new.max_tokens, new.model_tier, new.daily_cap_vnd,
      new.start_tier, new.max_tier, new.max_input_tokens, new.max_llm_calls, new.max_escalations, new.cache_ttl_hours, new.batch_allowed)
     is distinct from (old.system_prompt, old.prompt_version, old.model, old.provider, old.tools, old.max_tokens, old.model_tier, old.daily_cap_vnd,
      old.start_tier, old.max_tier, old.max_input_tokens, old.max_llm_calls, old.max_escalations, old.cache_ttl_hours, old.batch_allowed) then
    raise exception 'agent_configs are versioned: insert a new version instead of editing' using errcode = '42501';
  end if;
  return new;
end $$;

-- New version for every current config: start cheap; only writing/QA/planning may escalate to strong.
do $$
declare r record;
begin
  for r in select * from kmc.agent_configs where is_current loop
    update kmc.agent_configs set is_current = false where id = r.id;
    insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
      max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
    values (r.org_id, r.agent_id, r.version + 1, r.name, r.priority, r.mission, r.system_prompt, r.prompt_version, r.model_tier, r.provider, r.model, r.tools,
      case r.agent_id when 'A04' then 2500 when 'A01' then 1200 when 'A10' then 800 when 'A02' then 1500 else least(r.max_tokens, 1200) end,
      r.daily_cap_vnd, r.enabled, true, 'migration:0005', 'cheap',
      case when r.agent_id in ('A04','A10') then 'strong' else 'cheap' end,
      case r.agent_id when 'A02' then 8000 when 'A04' then 6000 else 4000 end,
      case r.agent_id when 'A04' then 3 when 'A02' then 2 else 2 end,
      case when r.agent_id in ('A04','A10') then 1 else 0 end,
      case r.agent_id when 'A02' then 168 else 336 end,
      r.agent_id in ('A02','A03','A04'));
  end loop;
end $$;

-- ---------------------------------------------------------------- per-call ledger (Token Budget Manager source of truth)
create table kmc.llm_calls (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  task_id uuid references kmc.tasks(id),
  campaign_id uuid references kmc.campaigns(id),
  agent_id text not null,
  purpose text not null,                         -- tool name, e.g. content_draft
  provider text,
  model text,
  tier text,
  mode text not null check (mode in ('real','batch','cache_hit','mock','blocked')),
  escalated boolean not null default false,
  request_hash text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  cost_vnd numeric(12,2) not null default 0,
  saved_vnd numeric(12,2) not null default 0,     -- estimated saving (cache hit / batch discount)
  latency_ms int,
  quality_ok boolean,
  error_code text,
  created_at timestamptz not null default clock_timestamp()
);
create index llm_calls_org_time_idx on kmc.llm_calls (org_id, created_at desc);
create index llm_calls_task_idx on kmc.llm_calls (task_id);
create index llm_calls_campaign_idx on kmc.llm_calls (campaign_id) where campaign_id is not null;

-- ---------------------------------------------------------------- result cache
create table kmc.llm_cache (
  org_id uuid not null references kmc.organizations(id),
  request_hash text not null,
  provider text not null,
  model text not null,
  output jsonb not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_vnd numeric(12,2) not null default 0,
  hits int not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (org_id, request_hash)
);

-- ---------------------------------------------------------------- batch queue
create table kmc.llm_batches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  provider text not null,
  model text not null,
  external_id text,
  status text not null default 'submitting' check (status in ('submitting','submitted','ended','failed','expired')),
  request_count int not null default 0,
  reservation_id uuid,
  error text,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create table kmc.llm_batch_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  batch_id uuid references kmc.llm_batches(id),
  request_hash text not null,
  task_id uuid references kmc.tasks(id),
  campaign_id uuid references kmc.campaigns(id),
  agent_id text not null,
  purpose text not null,
  provider text not null,
  model text not null,
  tier text not null,
  params jsonb not null,           -- full provider request body (no secrets)
  est_cost_vnd numeric(12,2) not null,
  cache_ttl_hours int not null,
  status text not null default 'pending' check (status in ('pending','submitted','succeeded','failed')),
  error text,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create unique index llm_batch_items_open_uq on kmc.llm_batch_items (org_id, request_hash) where status in ('pending','submitted');

-- ---------------------------------------------------------------- benchmark
create table kmc.benchmark_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  label text not null,
  simulated boolean not null,      -- true => harness check with a fake provider, never used for model selection
  configs jsonb not null,
  summary jsonb,
  recommendation text,
  created_by text not null,
  created_at timestamptz not null default now()
);
create table kmc.benchmark_results (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  run_id uuid not null references kmc.benchmark_runs(id),
  config_name text not null,
  case_id text not null,
  provider text, model text,
  passed boolean not null,
  quality_score numeric(5,2) not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_vnd numeric(12,2) not null default 0,
  latency_ms int,
  escalated boolean not null default false,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- RLS + grants for the new tables
do $$
declare t text;
begin
  foreach t in array array['model_routes','llm_calls','llm_cache','llm_batches','llm_batch_items','benchmark_runs','benchmark_results'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = ''kmc_definer'') with check (org_id = kmc.current_org() or current_user = ''kmc_definer'')', t);
    execute format('grant select, insert, update on kmc.%I to kmc_web, kmc_worker, kmc_definer', t);
  end loop;
end $$;
revoke update on kmc.llm_calls from kmc_web, kmc_worker;   -- ledger is append-only for the app
create trigger llm_calls_immutable before update or delete on kmc.llm_calls for each row execute function kmc.block_mutation();

-- ---------------------------------------------------------------- budget reservation with optional scopes
-- Required scopes must exist & be approved (fail closed). Optional scopes (e.g. a campaign cap) are enforced only if a cap row exists.
create or replace function kmc.reserve_budget_v2(p_scopes text[], p_optional text[], p_amount numeric, p_run uuid) returns uuid
language plpgsql set search_path = kmc, pg_temp as $$
declare s text; b kmc.budgets; ids uuid[] := '{}'; rid uuid; p date; opt boolean;
begin
  if p_amount is null or p_amount <= 0 then raise exception 'BUDGET_BAD_AMOUNT' using errcode = 'P0001'; end if;
  foreach s in array (p_scopes || coalesce(p_optional, '{}')) loop
    opt := s = any(coalesce(p_optional, '{}'));
    p := kmc.budget_period(s);
    if p is null then raise exception 'BUDGET_BAD_SCOPE:%', s using errcode = 'P0001'; end if;
    select * into b from kmc.budgets where org_id = kmc.current_org() and scope = s and period_start = p for update;
    if not found then
      -- an approved cap carries over to the new day/month with the same limit (spent/reserved restart at 0)
      insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by)
        select org_id, scope, limit_amount, p, approved_by from kmc.budgets
         where org_id = kmc.current_org() and scope = s and period_start < p and approved_by is not null
         order by period_start desc limit 1
        on conflict (org_id, scope, period_start) do nothing;
      select * into b from kmc.budgets where org_id = kmc.current_org() and scope = s and period_start = p for update;
    end if;
    if not found then
      if opt then continue; end if;
      raise exception 'BUDGET_MISSING:%', s using errcode = 'P0001';
    end if;
    if b.approved_by is null then raise exception 'BUDGET_NOT_APPROVED:%', s using errcode = 'P0001'; end if;
    if b.spent + b.reserved + p_amount > b.limit_amount then raise exception 'BUDGET_EXCEEDED:%', s using errcode = 'P0001'; end if;
    if exists (select 1 from kmc.cost_reservations r where r.org_id = kmc.current_org() and r.status = 'unknown' and b.id = any(r.budget_ids)) then
      raise exception 'BUDGET_COST_UNKNOWN:%', s using errcode = 'P0001';
    end if;
    ids := ids || b.id;
  end loop;
  update kmc.budgets set reserved = reserved + p_amount, updated_at = now() where id = any(ids);
  insert into kmc.cost_reservations (org_id, budget_ids, amount, run_id) values (kmc.current_org(), ids, p_amount, p_run) returning id into rid;
  return rid;
end $$;
grant execute on function kmc.reserve_budget_v2(text[], text[], numeric, uuid) to kmc_web, kmc_worker;

-- ---------------------------------------------------------------- event-driven wake-up for the worker
create or replace function kmc.notify_task_ready() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if new.status = 'queued' and new.next_run_at <= now() + interval '1 second' then
    perform pg_notify('kmc_tasks', new.id::text);
  end if;
  return new;
end $$;
create trigger tasks_notify after insert or update of status, next_run_at on kmc.tasks for each row execute function kmc.notify_task_ready();

-- cross-tenant batch polling for the worker
create or replace function kmc.orgs_with_batch_work() returns setof uuid
language sql security definer set search_path = kmc, pg_temp stable as $$
  select distinct org_id from kmc.llm_batch_items where status in ('pending','submitted')
$$;
alter function kmc.orgs_with_batch_work() owner to kmc_definer;
revoke all on function kmc.orgs_with_batch_work() from public;
grant execute on function kmc.orgs_with_batch_work() to kmc_worker;
