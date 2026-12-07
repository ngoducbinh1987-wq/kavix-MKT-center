-- 0018 KMC 2.0 (CEO 07/12/2026): Autonomous Engine, CRM 2.0, Shared Intelligence, bài học, kiểm tra năng lực.
-- Chỉ THÊM bảng/cột/giá trị; không xóa dữ liệu. Đảo ngược: db/rollback/0018_down.sql.

-- 1. Mục tiêu tháng / tuần / ngày. target null = chỉ đo (đo nền), không có chỉ tiêu.
create table kmc.goals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  period text not null check (period in ('month','week','day')),
  period_start date not null,
  metric text not null check (metric in ('companies_verified','leads_new','leads_qualified','quotes_sent','samples_sent',
                                          'orders_won','revenue_vnd','articles_published','ai_cost_vnd')),
  target numeric(16,0),
  direction text not null default 'min' check (direction in ('min','max')),   -- max = trần (chi phí)
  source text not null check (source in ('ceo','plan','a01_split')),
  parent_id uuid references kmc.goals(id),
  note text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, period, period_start, metric)
);

-- 2. Sự kiện do bộ phát hiện (SQL/rule) tìm ra. dedupe_key chống tạo việc trùng.
create table kmc.events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  kind text not null,
  dedupe_key text not null,
  subject_type text,
  subject_id uuid,
  priority int not null default 50 check (priority between 0 and 100),
  payload jsonb not null default '{}',
  status text not null default 'open' check (status in ('open','acted','done','skipped')),
  action text,                 -- code | notify | workflow | none
  result jsonb not null default '{}',
  task_root_id uuid,
  needs_ceo boolean not null default false,
  detected_at timestamptz not null default now(),
  acted_at timestamptz,
  resolved_at timestamptz,
  unique (org_id, dedupe_key)
);
create index events_org_status_idx on kmc.events (org_id, status, priority desc);

-- 3. Mỗi lần chạy engine (chứng minh: không có sự kiện → không gọi AI).
create table kmc.engine_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  detected int not null default 0,
  new_events int not null default 0,
  actions_code int not null default 0,
  actions_notify int not null default 0,
  workflows_created int not null default 0,
  resolved int not null default 0,
  skipped_budget int not null default 0,
  llm_calls int not null default 0,
  detail jsonb not null default '{}'
);
create index engine_runs_org_time_idx on kmc.engine_runs (org_id, started_at desc);

-- 4. CRM 2.0
alter table kmc.leads drop constraint leads_stage_check;
alter table kmc.leads add constraint leads_stage_check check (stage in ('new','qualifying','qualified','assigned','quoted','sample','negotiating','won','lost','opted_out'));
alter table kmc.leads
  add column lead_score int check (lead_score between 0 and 100),
  add column score_breakdown jsonb not null default '{}',
  add column product_fit text[] not null default '{}',
  add column expected_value_vnd numeric(16,0),
  add column last_activity_at timestamptz,
  add column lost_reason text;

alter table kmc.companies drop constraint companies_category_check;
alter table kmc.companies add constraint companies_category_check check (category in
  ('dai_ly_vat_tu_dien','dai_ly_pccc','npp_tinh','nha_thau_pccc','nha_thau_me','nha_thau_bms','nha_thau_dien','doi_thi_cong','tu_van_thiet_ke','khac'));
alter table kmc.companies
  add column product_fit text[] not null default '{}',
  add column next_action text,
  add column next_action_at timestamptz;

-- Báo giá: do Sales (người) lập và gửi; hệ thống chỉ ghi nhận và nhắc theo dõi. Giá là quyền CEO/Sales.
create table kmc.quotes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  lead_id uuid not null references kmc.leads(id),
  quote_ref text not null,
  amount_vnd numeric(16,0),
  items jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft','sent','accepted','rejected','expired')),
  sent_at timestamptz,
  valid_until date,
  feedback text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, quote_ref)
);
create index quotes_lead_idx on kmc.quotes (lead_id);

create table kmc.samples (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  lead_id uuid not null references kmc.leads(id),
  product_code text not null,
  qty_m numeric(10,1),
  status text not null default 'requested' check (status in ('requested','sent','received','feedback','cancelled')),
  sent_at timestamptz,
  feedback text,
  result text check (result in ('positive','neutral','negative')),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index samples_lead_idx on kmc.samples (lead_id);

-- 5. Shared Intelligence: mảng + mức xác minh cho kho tri thức
alter table kmc.knowledge_docs drop constraint knowledge_docs_doc_type_check;
alter table kmc.knowledge_docs add constraint knowledge_docs_doc_type_check check (doc_type in
  ('catalogue','datasheet','guideline','policy','price_list','faq','web_snapshot','tech_note','material_note','market_note','competitor_note','sales_note','lesson'));
alter table kmc.knowledge_docs
  add column domain text not null default 'product' check (domain in ('product','technical','market','competitor','customer','sales','lesson','policy')),
  add column verification text not null default 'unverified' check (verification in ('verified','unverified','inferred'));
update kmc.knowledge_docs set domain = case
    when doc_type in ('tech_note','material_note','datasheet') then 'technical'
    when doc_type in ('policy','guideline','price_list') then 'policy'
    when doc_type = 'web_snapshot' then 'market'
    else 'product' end,
  verification = case when status = 'approved' then 'verified' else 'unverified' end;
create index knowledge_docs_domain_idx on kmc.knowledge_docs (org_id, domain, status);

-- 6. Bài học (tự cải tiến). Chỉ 'active' mới được đưa vào prompt; lên 'active' phải qua kiểm thử.
create table kmc.lessons (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  scope text not null,               -- vd: segment:nha_thau_pccc | workflow:W03 | agent:A04
  lesson text not null,
  source text not null check (source in ('won','lost','sample_feedback','quote_feedback','qa','ceo','sales')),
  evidence jsonb not null default '[]',
  support int not null default 1,    -- số trường hợp ủng hộ
  status text not null default 'candidate' check (status in ('candidate','active','retired')),
  test_score int,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, scope, lesson)
);

-- 7. Kiểm tra năng lực nghiệp vụ từng chức danh (đạt >= 85/100)
create table kmc.agent_evals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  agent_id text not null,
  suite_version text not null,
  score int not null check (score between 0 and 100),
  passed boolean not null,
  cases int not null,
  details jsonb not null default '[]',
  cost_vnd numeric(12,2) not null default 0,
  run_at timestamptz not null default now()
);
create index agent_evals_agent_idx on kmc.agent_evals (org_id, agent_id, run_at desc);

-- RLS + quyền cho mọi bảng mới
do $$ declare t text; begin
  foreach t in array array['goals','events','engine_runs','quotes','samples','lessons','agent_evals'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = ''kmc_definer'') with check (org_id = kmc.current_org() or current_user = ''kmc_definer'')', t);
    execute format('grant select, insert, update on kmc.%I to kmc_web, kmc_worker, kmc_definer', t);
  end loop;
end $$;
-- Nhật ký chạy engine và kết quả kiểm tra năng lực không sửa được
create trigger engine_runs_no_delete before delete on kmc.engine_runs for each row execute function kmc.block_mutation();
create trigger agent_evals_immutable before update or delete on kmc.agent_evals for each row execute function kmc.block_mutation();
