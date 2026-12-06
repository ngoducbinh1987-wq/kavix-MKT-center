-- KAVIX AI Marketing Center — core schema (T04)
-- Target: PostgreSQL 15+ (Supabase compatible). All app tables live in schema "kmc"
-- (not "public"), so Supabase PostgREST/anon keys cannot reach them.
-- Every org-owned table has RLS enabled + forced. Context comes from
-- set_config('app.org_id', ..., true) inside each transaction (see src/lib/db.ts).

create schema if not exists kmc;

-- ---------------------------------------------------------------- roles
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'kmc_web') then create role kmc_web nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'kmc_worker') then create role kmc_worker nologin; end if;
  -- owner of the few SECURITY DEFINER functions that must work across tenants (login lookup, queue claim)
  if not exists (select 1 from pg_roles where rolname = 'kmc_definer') then create role kmc_definer nologin; end if;
end $$;
-- The migrating (owner) role may SET ROLE to these, so a single DATABASE_URL works.
do $$ begin
  execute format('grant kmc_web to %I', current_user);
  execute format('grant kmc_worker to %I', current_user);
  execute format('grant kmc_definer to %I', current_user);
exception when others then raise notice 'grant role skipped: %', sqlerrm; end $$;

grant usage on schema kmc to kmc_web, kmc_worker, kmc_definer;

-- ---------------------------------------------------------------- helpers
create or replace function kmc.current_org() returns uuid
language sql stable as $$ select nullif(current_setting('app.org_id', true), '')::uuid $$;

create or replace function kmc.current_actor() returns text
language sql stable as $$ select coalesce(nullif(current_setting('app.actor', true), ''), 'unknown') $$;

create or replace function kmc.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

-- ---------------------------------------------------------------- tenancy & users
create table kmc.organizations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name text not null,
  timezone text not null default 'Asia/Ho_Chi_Minh',
  created_at timestamptz not null default now()
);

create table kmc.users (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  email text not null,
  full_name text not null,
  role text not null check (role in ('ceo','admin','marketing','sales','technical','viewer')),
  status text not null default 'active' check (status in ('active','disabled')),
  password_hash text not null,
  provinces text[] not null default '{}',   -- Sales routing: provinces owned
  categories text[] not null default '{}',  -- Sales routing: customer categories owned
  is_sales_lead boolean not null default false,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);
create unique index users_email_uq on kmc.users (lower(email));
create index users_org_idx on kmc.users (org_id);

create table kmc.sessions (
  token_hash text primary key,
  user_id uuid not null references kmc.users(id) on delete cascade,
  org_id uuid not null references kmc.organizations(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  user_agent text
);
create index sessions_user_idx on kmc.sessions (user_id);

-- ---------------------------------------------------------------- audit (append-only)
create table kmc.audit_logs (
  id bigint generated always as identity primary key,
  org_id uuid not null references kmc.organizations(id),
  actor text not null,              -- user:<uuid> | agent:A01 | system:worker | webhook:<provider>
  action text not null,
  target_type text,
  target_id text,
  result text not null default 'ok' check (result in ('ok','denied','error')),
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_org_time_idx on kmc.audit_logs (org_id, created_at desc);

create or replace function kmc.block_mutation() returns trigger language plpgsql as $$
begin raise exception 'table %.% is append-only', tg_table_schema, tg_table_name using errcode = '42501'; end $$;
create trigger audit_logs_no_update before update or delete on kmc.audit_logs
  for each row execute function kmc.block_mutation();

-- ---------------------------------------------------------------- control: kill switch, budgets, prices
create table kmc.control_flags (
  org_id uuid not null references kmc.organizations(id),
  scope text not null,                -- 'all' | 'channel:wordpress' | 'channel:facebook' | 'ads' | 'outreach'
  active boolean not null default false,
  reason text,
  set_by text,
  set_at timestamptz not null default now(),
  primary key (org_id, scope)
);

create table kmc.budgets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  scope text not null,                -- 'ai:day' | 'ai:month' | 'ai:agent:A04:day' | 'ads:month'
  currency text not null default 'VND',
  limit_amount numeric(14,0) not null check (limit_amount >= 0),
  spent numeric(14,2) not null default 0 check (spent >= 0),
  reserved numeric(14,2) not null default 0 check (reserved >= 0),
  period_start date not null,
  approved_by text,                   -- who approved the cap (null = not approved => cap 0 behaviour)
  updated_at timestamptz not null default now(),
  unique (org_id, scope, period_start)
);

create table kmc.cost_reservations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  budget_ids uuid[] not null,
  amount numeric(14,2) not null check (amount > 0),
  actual numeric(14,2),
  status text not null default 'reserved' check (status in ('reserved','settled','released','unknown')),
  run_id uuid,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

create table kmc.model_prices (
  org_id uuid not null references kmc.organizations(id),
  provider text not null,
  model text not null,
  input_usd_per_mtok numeric(10,4) not null check (input_usd_per_mtok >= 0),
  output_usd_per_mtok numeric(10,4) not null check (output_usd_per_mtok >= 0),
  usd_vnd numeric(10,2) not null check (usd_vnd > 0),
  source_ref text not null,           -- link to official pricing page + date checked
  verified_by text not null,
  updated_at timestamptz not null default now(),
  primary key (org_id, provider, model)
);

-- ---------------------------------------------------------------- agents
create table kmc.agent_configs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  agent_id text not null check (agent_id ~ '^A(0[1-9]|10)$'),
  version int not null,
  name text not null,
  priority text not null check (priority in ('P0','P1','P2')),
  mission text not null,
  system_prompt text not null,
  prompt_version text not null,
  model_tier text not null check (model_tier in ('cheap','strong','none')),
  provider text,                      -- 'anthropic' | 'openai' | null (null => no real model configured)
  model text,                         -- must also exist in model_prices to be callable
  tools text[] not null default '{}', -- allowlist
  max_tokens int not null default 2000 check (max_tokens between 100 and 16000),
  daily_cap_vnd numeric(12,0) not null default 0,
  enabled boolean not null default false,
  is_current boolean not null default true,
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (org_id, agent_id, version)
);
create unique index agent_configs_current_uq on kmc.agent_configs (org_id, agent_id) where is_current;
-- configs are immutable except the is_current/enabled switch
create or replace function kmc.agent_config_guard() returns trigger language plpgsql as $$
begin
  if (new.system_prompt, new.prompt_version, new.model, new.provider, new.tools, new.max_tokens, new.model_tier, new.daily_cap_vnd)
     is distinct from (old.system_prompt, old.prompt_version, old.model, old.provider, old.tools, old.max_tokens, old.model_tier, old.daily_cap_vnd) then
    raise exception 'agent_configs are versioned: insert a new version instead of editing' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger agent_configs_guard before update on kmc.agent_configs for each row execute function kmc.agent_config_guard();

-- ---------------------------------------------------------------- campaigns & tasks
create table kmc.campaigns (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  name text not null,
  objective text not null,
  segment text,
  region text,
  channel text,
  budget_vnd numeric(14,0) not null default 0,   -- paid budget defaults to 0 until CEO approves
  budget_approved_by text,
  status text not null default 'draft' check (status in ('draft','approved','active','paused','done','cancelled')),
  owner_user_id uuid references kmc.users(id),
  start_date date, end_date date,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table kmc.tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  root_id uuid,
  parent_id uuid references kmc.tasks(id),
  workflow_id text,                               -- W01..W11
  step_key text,                                  -- step inside the workflow template
  campaign_id uuid references kmc.campaigns(id),
  agent_id text not null check (agent_id ~ '^A(0[1-9]|10)$|^SYS$'),
  title text not null,
  objective text not null,
  priority int not null default 5 check (priority between 1 and 9),
  status text not null default 'queued'
    check (status in ('queued','running','succeeded','needs_review','failed','blocked','cancelled')),
  input_refs jsonb not null default '[]',
  constraints jsonb not null default '{}',
  acceptance_criteria jsonb not null default '[]',
  input_json jsonb not null default '{}',
  output_json jsonb,
  owner_user_id uuid references kmc.users(id),
  created_by text not null,
  due_at timestamptz not null,
  max_cost_vnd numeric(12,0) not null default 0,
  idempotency_key text not null,
  attempts int not null default 0,
  max_attempts int not null default 3 check (max_attempts between 1 and 10),
  qa_rounds int not null default 0,
  next_run_at timestamptz not null default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  cancel_requested boolean not null default false,
  last_error text,
  created_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (org_id, idempotency_key)
);
create index tasks_claim_idx on kmc.tasks (status, next_run_at) where status = 'queued';
create index tasks_root_idx on kmc.tasks (root_id);
create index tasks_org_status_idx on kmc.tasks (org_id, status, created_at desc);
create trigger tasks_touch before update on kmc.tasks for each row execute function kmc.touch_updated_at();

create or replace function kmc.task_transition_guard() returns trigger language plpgsql as $$
declare ok boolean;
begin
  if new.status = old.status then return new; end if;
  ok := case old.status
    when 'queued'       then new.status in ('running','cancelled','blocked')
    when 'running'      then new.status in ('succeeded','needs_review','failed','blocked','cancelled','queued')
    when 'needs_review' then new.status in ('queued','cancelled','succeeded')
    when 'blocked'      then new.status in ('queued','cancelled')
    when 'failed'       then new.status in ('queued','cancelled')
    else false end;
  if not ok then
    raise exception 'invalid task transition % -> %', old.status, new.status using errcode = '22023';
  end if;
  if new.status in ('succeeded','failed','cancelled') then new.finished_at := now(); end if;
  return new;
end $$;
create trigger tasks_transition before update of status on kmc.tasks for each row execute function kmc.task_transition_guard();

create table kmc.task_dependencies (
  org_id uuid not null references kmc.organizations(id),
  task_id uuid not null references kmc.tasks(id) on delete cascade,
  depends_on_id uuid not null references kmc.tasks(id) on delete cascade,
  primary key (task_id, depends_on_id),
  check (task_id <> depends_on_id)
);
create index task_deps_rev_idx on kmc.task_dependencies (depends_on_id);

-- reject cycles at insert time
create or replace function kmc.task_dep_no_cycle() returns trigger language plpgsql as $$
begin
  if exists (
    with recursive up(id) as (
      select new.depends_on_id
      union
      select d.depends_on_id from kmc.task_dependencies d join up on d.task_id = up.id
    ) select 1 from up where id = new.task_id
  ) then
    raise exception 'dependency cycle detected (% -> %)', new.task_id, new.depends_on_id using errcode = '22023';
  end if;
  return new;
end $$;
create trigger task_deps_cycle before insert on kmc.task_dependencies for each row execute function kmc.task_dep_no_cycle();

create table kmc.agent_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  task_id uuid not null references kmc.tasks(id),
  attempt int not null,
  agent_id text not null,
  agent_config_id uuid references kmc.agent_configs(id),
  prompt_version text,
  mode text not null check (mode in ('rules','real','mock')),   -- 'mock' is always labelled in UI
  provider text,
  model text,
  input_hash text not null,
  status text not null check (status in ('running','succeeded','failed','blocked','cancelled')),
  input_tokens int,
  output_tokens int,
  cost_vnd numeric(12,2),                         -- from API usage x model_prices, never self-reported
  latency_ms int,
  error_code text,
  error_message text,
  external_request_id text,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
create index agent_runs_task_idx on kmc.agent_runs (task_id);
create index agent_runs_org_time_idx on kmc.agent_runs (org_id, started_at desc);

create table kmc.artifacts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  task_id uuid references kmc.tasks(id),
  kind text not null,                 -- market_brief | seo_audit | content_brief | dag_plan | prospect_batch | daily_report | export
  title text not null,
  body jsonb not null,
  hash text not null,
  created_by text not null,
  created_at timestamptz not null default now()
);
create index artifacts_task_idx on kmc.artifacts (task_id);

create table kmc.evidence_sources (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  task_id uuid references kmc.tasks(id),
  url_or_doc_ref text not null,
  source_type text not null check (source_type in ('web','internal_doc','csv_import','api','manual')),
  captured_at timestamptz not null,
  fact text not null,
  excerpt text,
  is_inference boolean not null default false,
  confidence numeric(3,2) not null check (confidence between 0 and 1),
  hash text not null,
  created_by text not null,
  created_at timestamptz not null default now()
);
create index evidence_task_idx on kmc.evidence_sources (task_id);

-- ---------------------------------------------------------------- knowledge: products, claims, docs, assets
create table kmc.products (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  sku text not null,
  product_line text not null,         -- e.g. KAVIX F120 / KAVIX HOMESAFE / KAVIX CTRL
  name text not null,
  specs jsonb not null default '{}',  -- copied verbatim from approved datasheet
  status text not null default 'draft' check (status in ('draft','approved','retired')),
  source_ref text,
  approved_by uuid references kmc.users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, sku)
);

create table kmc.claims (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  code text not null,                 -- human key, e.g. CLM-F120-IEC60331
  product_id uuid references kmc.products(id),   -- null = brand-level claim (still needs approval)
  claim_type text not null check (claim_type in ('standard','certificate','test_result','spec','origin','capability','policy')),
  statement text not null,            -- exact approved wording
  standard_ref text,                  -- e.g. IEC 60331-2:2018 (only if evidenced)
  evidence_ref text not null,         -- test report / certificate / datasheet reference
  version int not null default 1,
  status text not null default 'pending' check (status in ('pending','approved','rejected','retired')),
  submitted_by text not null,
  reviewer_id uuid references kmc.users(id),
  reviewed_at timestamptz,
  review_note text,
  valid_until date,
  created_at timestamptz not null default now(),
  unique (org_id, code, version),
  check (status <> 'approved' or (reviewer_id is not null and reviewed_at is not null))
);
create index claims_product_idx on kmc.claims (product_id);

create table kmc.knowledge_docs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  doc_type text not null check (doc_type in ('catalogue','datasheet','guideline','policy','price_list','faq','web_snapshot')),
  title text not null,
  sku text,
  body_text text not null,
  source_ref text not null,
  version int not null default 1,
  status text not null default 'pending' check (status in ('pending','approved','rejected','expired')),
  effective_from date,
  effective_to date,
  hash text not null,
  uploaded_by text not null,
  approved_by uuid references kmc.users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  search tsvector generated always as (to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(sku,'') || ' ' || body_text)) stored
);
create index knowledge_docs_search_idx on kmc.knowledge_docs using gin (search);

create table kmc.brand_assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  asset_type text not null,
  title text not null,
  storage_path text not null,         -- private bucket path, served via signed URL only
  usage_rights text not null,
  tags text[] not null default '{}',
  version int not null default 1,
  approved boolean not null default false,
  hash text not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- dealer CRM
create table kmc.companies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  legal_name text not null,
  normalized_name text not null,
  tax_code text,                      -- mã số doanh nghiệp (10 or 13 digits)
  domain text,
  business_phone text,                -- E.164-ish digits, business line only
  address text,
  province text,
  category text check (category in ('dai_ly_vat_tu_dien','dai_ly_pccc','npp_tinh','nha_thau_pccc','nha_thau_me','doi_thi_cong','tu_van_thiet_ke','khac')),
  description text,
  fit_score int check (fit_score between 0 and 100),
  score_breakdown jsonb,
  tier text check (tier in ('A','B','C')),
  needs_verification boolean not null default true,
  status text not null default 'new' check (status in ('new','in_review','verified','rejected','merged')),
  merged_into uuid references kmc.companies(id),
  owner_user_id uuid references kmc.users(id),
  owner_reason text,
  verified_at timestamptz,
  verified_by uuid references kmc.users(id),
  outreach_approved boolean not null default false,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index companies_tax_uq on kmc.companies (org_id, tax_code) where tax_code is not null and status <> 'merged';
create index companies_domain_idx on kmc.companies (org_id, domain);
create index companies_phone_idx on kmc.companies (org_id, business_phone);
create index companies_name_idx on kmc.companies (org_id, normalized_name);
create trigger companies_touch before update on kmc.companies for each row execute function kmc.touch_updated_at();

create table kmc.company_evidence (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  company_id uuid not null references kmc.companies(id),
  source_url text not null,
  source_name text,
  captured_at timestamptz not null,
  fact text not null,
  created_by text not null,
  created_at timestamptz not null default now()
);
create index company_evidence_company_idx on kmc.company_evidence (company_id);

create table kmc.dedupe_reviews (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  company_id uuid not null references kmc.companies(id),
  candidate_id uuid not null references kmc.companies(id),
  match_reason text not null,
  similarity numeric(4,3),
  status text not null default 'open' check (status in ('open','merged','kept_separate')),
  decided_by uuid references kmc.users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (company_id, candidate_id)
);

create table kmc.leads (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  company_id uuid references kmc.companies(id),
  contact_name text,
  contact_phone text,
  contact_email text,
  need text,
  product_interest text,
  province text,
  lead_type text not null default 'rfq' check (lead_type in ('rfq','dealer_application','project','contact','manual')),
  stage text not null default 'new' check (stage in ('new','qualifying','qualified','assigned','quoted','won','lost','opted_out')),
  source text not null,
  utm jsonb not null default '{}',
  consent_state text not null default 'unknown' check (consent_state in ('unknown','given','withdrawn')),
  sales_owner uuid references kmc.users(id),
  owner_reason text,
  next_action text,
  next_action_at timestamptz,
  sla_due_at timestamptz,
  dedupe_key text,
  external_event_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index leads_org_stage_idx on kmc.leads (org_id, stage);
create index leads_dedupe_idx on kmc.leads (org_id, dedupe_key);
create trigger leads_touch before update on kmc.leads for each row execute function kmc.touch_updated_at();

create table kmc.lead_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  lead_id uuid not null references kmc.leads(id),
  event_type text not null,           -- created | stage_change | assigned | note | sla_reminder | rfq | opt_out | blocked_send
  from_stage text, to_stage text,
  actor text not null,
  note text,
  created_at timestamptz not null default clock_timestamp()
);
create index lead_events_lead_idx on kmc.lead_events (lead_id, created_at);

-- ---------------------------------------------------------------- content, QA, approvals, publications
create table kmc.content_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  campaign_id uuid references kmc.campaigns(id),
  task_id uuid references kmc.tasks(id),
  channel text not null check (channel in ('website','facebook','zalo','tiktok','youtube','email_internal','landing_page')),
  content_type text not null default 'seo_article',
  keyword text,
  target_url text,
  title text not null,
  current_version int not null default 0,
  status text not null default 'draft' check (status in ('draft','qa_pass','qa_fail','approved','scheduled','publishing','published','failed','cancelled','unknown','blocked')),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger content_items_touch before update on kmc.content_items for each row execute function kmc.touch_updated_at();

create table kmc.content_versions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  content_item_id uuid not null references kmc.content_items(id),
  version int not null,
  title text not null,
  body text not null,                 -- markdown
  meta jsonb not null default '{}',   -- meta_title, meta_description, slug, cta
  claim_ids uuid[] not null default '{}',
  asset_refs text[] not null default '{}',
  hash text not null default '',
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (content_item_id, version)
);
create or replace function kmc.content_version_hash(t text, b text, m jsonb, c uuid[], a text[]) returns text
language sql immutable as $$
  select encode(sha256(convert_to(
    coalesce(t,'') || E'\x1f' || coalesce(b,'') || E'\x1f' || coalesce(m::text,'{}') || E'\x1f' ||
    coalesce((select string_agg(x::text, ',' order by x::text) from unnest(c) x), '') || E'\x1f' ||
    coalesce((select string_agg(x, ',' order by x) from unnest(a) x), ''), 'UTF8')), 'hex')
$$;
create or replace function kmc.content_version_before_insert() returns trigger language plpgsql as $$
begin
  new.hash := kmc.content_version_hash(new.title, new.body, new.meta, new.claim_ids, new.asset_refs);
  return new;
end $$;
create trigger content_versions_hash before insert on kmc.content_versions for each row execute function kmc.content_version_before_insert();
create trigger content_versions_immutable before update or delete on kmc.content_versions for each row execute function kmc.block_mutation();

create table kmc.qa_checks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  artifact_type text not null,        -- content_version | prospect_batch | report
  artifact_ref uuid not null,
  hash text not null,
  rule_version text not null,
  verdict text not null check (verdict in ('pass','fail')),
  findings jsonb not null default '[]',
  mode text not null check (mode in ('rules','rules+ai','rules+mock')),
  created_by text not null,
  reviewed_at timestamptz not null default now()
);
create index qa_checks_ref_idx on kmc.qa_checks (artifact_ref, hash);
create trigger qa_checks_immutable before update or delete on kmc.qa_checks for each row execute function kmc.block_mutation();

create table kmc.approvals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  action_type text not null check (action_type in ('publish_website','publish_social','outreach','claim_new','seo_change','ads_change','price_commit','send_external')),
  target_type text not null,
  target_id uuid not null,
  artifact_hash text not null,
  scope jsonb not null default '{}',  -- e.g. {"channel":"website","env":"staging","once":true}
  summary text not null,
  requested_by_user uuid references kmc.users(id),
  requested_by_agent text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','superseded','expired','used')),
  approver_id uuid references kmc.users(id),
  decision_note text,
  decided_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (requested_by_user is not null or requested_by_agent is not null),
  check (approver_id is null or requested_by_user is null or approver_id <> requested_by_user),
  check (status <> 'rejected' or coalesce(length(trim(decision_note)),0) > 0)
);
create index approvals_org_status_idx on kmc.approvals (org_id, status, created_at desc);
create index approvals_target_idx on kmc.approvals (target_id);

-- New content version => any open/approved approval for an older hash is superseded.
create or replace function kmc.content_version_supersede() returns trigger language plpgsql as $$
begin
  update kmc.approvals set status = 'superseded'
   where target_type = 'content_item' and target_id = new.content_item_id
     and status in ('pending','approved') and artifact_hash <> new.hash;
  update kmc.content_items set current_version = new.version,
     status = case when status in ('published','publishing','scheduled','unknown') then status else 'draft' end
   where id = new.content_item_id;
  return new;
end $$;
create trigger content_versions_supersede after insert on kmc.content_versions for each row execute function kmc.content_version_supersede();

create table kmc.publications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  content_item_id uuid not null references kmc.content_items(id),
  version_id uuid not null references kmc.content_versions(id),
  channel text not null,
  environment text not null default 'staging' check (environment in ('staging','production','manual_export')),
  approval_id uuid references kmc.approvals(id),
  status text not null default 'draft' check (status in ('draft','qa_pass','approved','scheduled','publishing','published','failed','cancelled','unknown')),
  external_id text,
  url text,
  error text,
  idempotency_key text not null,
  scheduled_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (channel, idempotency_key),
  check (status <> 'published' or external_id is not null or environment = 'manual_export')
);
create trigger publications_touch before update on kmc.publications for each row execute function kmc.touch_updated_at();

-- ---------------------------------------------------------------- metrics, orders, reports
create table kmc.metrics_daily (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  date date not null,
  channel text not null,
  campaign_id uuid references kmc.campaigns(id),
  metric_name text not null,
  dimension text not null default '',
  value numeric,                      -- NULL = not measured. Never replaced by 0.
  source_ref text not null,
  synced_at timestamptz not null,
  coverage text not null default 'full' check (coverage in ('full','partial','missing'))
);
create unique index metrics_daily_uq on kmc.metrics_daily (org_id, date, channel, coalesce(campaign_id, '00000000-0000-0000-0000-000000000000'::uuid), metric_name, dimension);

create table kmc.orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  order_ref text not null,
  lead_id uuid references kmc.leads(id),
  company_id uuid references kmc.companies(id),
  actual_revenue numeric(16,0),
  gross_profit numeric(16,0),
  status text not null default 'pending' check (status in ('pending','confirmed','cancelled')),
  is_first_order boolean,
  confirmed_by uuid references kmc.users(id),
  confirmed_at timestamptz,
  attribution_method text,
  created_at timestamptz not null default now(),
  unique (org_id, order_ref),
  check (status <> 'confirmed' or confirmed_by is not null)
);

create table kmc.reports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  report_type text not null check (report_type in ('ceo_daily','ceo_weekly','market','kpi')),
  report_date date not null,
  data_as_of timestamptz not null,
  body jsonb not null,
  task_id uuid references kmc.tasks(id),
  created_at timestamptz not null default now(),
  unique (org_id, report_type, report_date)
);

-- ---------------------------------------------------------------- integrations, webhooks, outbox, DLQ, schedules, notifications
create table kmc.integrations (
  org_id uuid not null references kmc.organizations(id),
  provider text not null,
  scope text not null default 'read',
  mode text not null default 'disabled' check (mode in ('disabled','csv_import','manual_export','read','write_staging','write_production')),
  health text not null default 'unknown' check (health in ('unknown','ok','error','not_configured')),
  secret_ref text,                    -- name of env var / vault key, never the secret itself
  last_sync_at timestamptz,
  last_error text,
  config jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (org_id, provider)
);

create table kmc.webhook_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  provider text not null,
  external_event_id text not null,
  payload_hash text not null,
  status text not null default 'received' check (status in ('received','processed','failed','dead_letter')),
  result_ref uuid,
  received_at timestamptz not null default now(),
  unique (org_id, provider, external_event_id)
);

create table kmc.outbox (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  action_type text not null,
  target_id text not null,
  artifact_hash text,
  scope jsonb not null default '{}',
  approval_id uuid references kmc.approvals(id),
  idempotency_key text not null,
  payload jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','unknown','blocked','dead_letter')),
  attempts int not null default 0,
  next_retry_at timestamptz not null default now(),
  external_id text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, idempotency_key)
);
create trigger outbox_touch before update on kmc.outbox for each row execute function kmc.touch_updated_at();

create table kmc.dead_letters (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  source_type text not null check (source_type in ('task','outbox','webhook')),
  source_id uuid not null,
  reason text not null,
  payload jsonb not null default '{}',
  replayed_at timestamptz,
  replayed_by uuid references kmc.users(id),
  created_at timestamptz not null default now()
);

create table kmc.schedules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  name text not null,
  cron text not null,
  timezone text not null default 'Asia/Ho_Chi_Minh',
  workflow_id text not null,
  params jsonb not null default '{}',
  enabled boolean not null default true,
  last_fired_for timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, name)
);

create table kmc.notifications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  user_id uuid not null references kmc.users(id),
  kind text not null,
  title text not null,
  body text,
  link text,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index notifications_dedupe_uq on kmc.notifications (user_id, dedupe_key) where dedupe_key is not null;

-- ---------------------------------------------------------------- RLS on every org-owned table
do $$
declare t text;
begin
  foreach t in array array[
    'users','sessions','audit_logs','control_flags','budgets','cost_reservations','model_prices','agent_configs',
    'campaigns','tasks','task_dependencies','agent_runs','artifacts','evidence_sources','products','claims',
    'knowledge_docs','brand_assets','companies','company_evidence','dedupe_reviews','leads','lead_events',
    'content_items','content_versions','qa_checks','approvals','publications','metrics_daily','orders','reports',
    'integrations','webhook_events','outbox','dead_letters','schedules','notifications']
  loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = ''kmc_definer'') with check (org_id = kmc.current_org() or current_user = ''kmc_definer'')', t);
  end loop;
end $$;
alter table kmc.organizations enable row level security;
alter table kmc.organizations force row level security;
create policy org_self on kmc.organizations using (id = kmc.current_org() or current_user = 'kmc_definer');

-- ---------------------------------------------------------------- grants
grant select on kmc.organizations to kmc_web, kmc_worker;
grant select, insert, update on all tables in schema kmc to kmc_web, kmc_worker;
grant delete on kmc.sessions, kmc.task_dependencies to kmc_web, kmc_worker;
revoke update on kmc.audit_logs, kmc.content_versions, kmc.qa_checks, kmc.evidence_sources from kmc_web, kmc_worker;
revoke update, insert on kmc.organizations from kmc_web, kmc_worker;
grant usage on all sequences in schema kmc to kmc_web, kmc_worker;
grant execute on all functions in schema kmc to kmc_web, kmc_worker;

grant select, insert, update on all tables in schema kmc to kmc_definer;
grant usage on all sequences in schema kmc to kmc_definer;
