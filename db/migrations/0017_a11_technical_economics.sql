-- 0017 (CEO 06/12/2026): AI Kỹ thuật KAVIX (A11) đọc dữ liệu sản phẩm MES BMT; A01 tự duyệt đăng bài, quản trị chi phí – lợi ích.

-- A11 là Agent thứ 11
alter table kmc.agent_configs drop constraint if exists agent_configs_agent_id_check;
alter table kmc.agent_configs add constraint agent_configs_agent_id_check check (agent_id ~ '^A(0[1-9]|1[01])$');
alter table kmc.tasks drop constraint if exists tasks_agent_id_check;
alter table kmc.tasks add constraint tasks_agent_id_check check (agent_id ~ '^A(0[1-9]|1[01])$|^SYS$');

-- Ghi chú kỹ thuật / vật liệu do A11 lập
alter table kmc.knowledge_docs drop constraint if exists knowledge_docs_doc_type_check;
alter table kmc.knowledge_docs add constraint knowledge_docs_doc_type_check
  check (doc_type in ('catalogue','datasheet','guideline','policy','price_list','faq','web_snapshot','tech_note','material_note'));

-- Đề xuất kỹ thuật cho CEO (chỉ khi MES không có dữ liệu)
alter table kmc.approvals drop constraint if exists approvals_action_type_check;
alter table kmc.approvals add constraint approvals_action_type_check check (action_type in
  ('publish_website','publish_social','outreach','claim_new','seo_change','ads_change','price_commit','send_external','run_plan','escalation','tech_proposal'));

-- Quyết định mới của A01
alter table kmc.a01_decisions drop constraint if exists a01_decisions_action_check;
alter table kmc.a01_decisions add constraint a01_decisions_action_check
  check (action in ('retry','launch','assign','accept','escalate_ceo','handoff','publish','cost_cut','cost_restore','delegate'));

-- Bản sao dữ liệu sản phẩm từ MES BMT (chỉ đọc; nguồn ghi ở source_ref, thời điểm ở synced_at)
create table kmc.mes_products (
  org_id uuid not null references kmc.organizations(id),
  code text not null,
  group_code text,
  group_name text,
  sales_name text,
  description text,
  brand text,
  spec_version int,
  spec_status text,
  released_at timestamptz,
  spec jsonb not null default '{}',
  results jsonb not null default '{}',
  source_ref text not null,
  synced_at timestamptz not null default now(),
  primary key (org_id, code)
);
create table kmc.mes_materials (
  org_id uuid not null references kmc.organizations(id),
  code text not null,
  name text not null,
  group_code text,
  purchase_spec text,
  uom text,
  density numeric,
  data_note text,
  source_ref text not null,
  synced_at timestamptz not null default now(),
  primary key (org_id, code)
);
create index mes_products_search_idx on kmc.mes_products using gin (to_tsvector('simple', code || ' ' || coalesce(group_name,'') || ' ' || coalesce(sales_name,'') || ' ' || coalesce(description,'')));

do $$
declare t text;
begin
  foreach t in array array['mes_products','mes_materials'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = ''kmc_definer'') with check (org_id = kmc.current_org() or current_user = ''kmc_definer'')', t);
    execute format('grant select, insert, update, delete on kmc.%I to kmc_worker, kmc_definer', t);
    execute format('grant select on kmc.%I to kmc_web', t);
  end loop;
end $$;

-- A11 được tự duyệt claim CẤU TẠO lấy nguyên văn từ spec MES đã phát hành (claim_type = 'spec').
-- Tiêu chuẩn, chứng nhận, kết quả thử nghiệm vẫn cần người duyệt.
alter table kmc.claims add column if not exists reviewed_by_agent text check (reviewed_by_agent is null or reviewed_by_agent = 'A11');
do $$
declare cn text;
begin
  for cn in select conname from pg_constraint where conrelid = 'kmc.claims'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%reviewer_id%' loop
    execute format('alter table kmc.claims drop constraint %I', cn);
  end loop;
end $$;
alter table kmc.claims add constraint claims_approved_reviewer_check check (
  status <> 'approved' or (reviewed_at is not null and (reviewer_id is not null or (reviewed_by_agent = 'A11' and claim_type = 'spec'))));
