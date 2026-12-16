-- KMC AI Resource Manager (chỉ THÊM, tương thích ngược). Xem docs/rm/README.md.
-- Không đổi bảng/hàm hiện có: ngân sách vẫn giữ chỗ nguyên tử qua kmc.reserve_budget_v2; hạn mức nền ngày là dòng kmc.budgets
-- phạm vi 'ai:bg:<nguồn>:day' (approved_by 'system:rm', chỉ CHẶT hơn trần CEO đã duyệt), chỉ truyền vào giữ chỗ khi bật ENFORCE.
-- Cờ org_settings 'resource_manager': mặc định SHADOW (chỉ ghi quyết định dự kiến, không đổi luồng thật).

create table kmc.rm_quota_snapshots (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  source text not null default 'claude_max' check (source in ('claude_max')),
  account_ref text not null check (account_ref ~ '^[0-9a-f]{16}$'),   -- băm ẩn danh, không lưu email
  quota_window text not null check (quota_window in ('five_hour','seven_day')),
  used_pct numeric(5,2) not null check (used_pct between 0 and 100),
  resets_at timestamptz not null,
  measured_at timestamptz not null,
  origin text not null check (origin in ('VERIFIED','MANUAL','ESTIMATED')),
  valid_until timestamptz,                                             -- MANUAL: hạn dùng
  entered_by text not null,
  created_at timestamptz not null default now()
);
create index rm_quota_latest_idx on kmc.rm_quota_snapshots (org_id, source, quota_window, measured_at desc);

-- Chống phát lại cho kênh đồng bộ statusLine (nonce dùng một lần).
create table kmc.rm_ingest_nonces (
  org_id uuid not null references kmc.organizations(id),
  nonce text not null check (length(nonce) between 16 and 64),
  seen_at timestamptz not null default now(),
  primary key (org_id, nonce)
);

-- Sổ quyết định (chỉ thêm; chỉ cột reservation_id được cập nhật sau khi giữ chỗ).
create table kmc.rm_decisions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  job_id text not null,
  idempotency_key text not null,
  agent_id text not null,
  purpose text not null,
  task_type text not null,
  priority text not null check (priority in ('P0','P1','P2','P3','P4','P5')),
  pool text not null,
  source text not null,
  provider text,
  model text,
  weight text not null check (weight in ('heavy','light')),
  est_cost_vnd numeric(14,2) not null default 0,
  decision text not null check (decision in ('RUN','DEFER','BLOCK','HUMAN_HANDOFF')),
  reason_code text not null,
  explanation text not null,
  next_check_at timestamptz,
  mode text not null check (mode in ('shadow','enforce')),
  applied boolean not null,                 -- true = quyết định đã được thực thi (ENFORCE), false = chỉ ghi (SHADOW)
  policy_version text not null,
  checks jsonb not null default '[]',
  reservation_id uuid,
  task_id uuid,
  created_at timestamptz not null default now()
);
create index rm_decisions_org_time_idx on kmc.rm_decisions (org_id, created_at desc);
create index rm_decisions_key_idx on kmc.rm_decisions (org_id, idempotency_key, created_at desc);
create index rm_decisions_agent_idx on kmc.rm_decisions (org_id, agent_id, created_at desc);

-- Báo cáo 06:30 (code tổng hợp, không LLM). Một dòng/ngày.
create table kmc.rm_reports (
  org_id uuid not null references kmc.organizations(id),
  day date not null,
  body jsonb not null,
  created_at timestamptz not null default now(),
  primary key (org_id, day)
);

do $$
declare t text;
begin
  foreach t in array array['rm_quota_snapshots','rm_ingest_nonces','rm_decisions','rm_reports'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = ''kmc_definer'') with check (org_id = kmc.current_org() or current_user = ''kmc_definer'')', t);
    execute format('grant select, insert on kmc.%I to kmc_web, kmc_worker, kmc_definer', t);
  end loop;
end $$;
grant update (reservation_id) on kmc.rm_decisions to kmc_web, kmc_worker;
grant delete on kmc.rm_ingest_nonces to kmc_worker, kmc_definer;
grant update (body, created_at) on kmc.rm_reports to kmc_web, kmc_worker;

insert into kmc.org_settings (org_id, key, value, status, updated_by)
select id, 'resource_manager', '{"mode":"shadow","operator":"auto","enforce":[],"config":{}}'::jsonb, 'approved', 'migration:0110'
  from kmc.organizations
on conflict (org_id, key) do nothing;
