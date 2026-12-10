-- 0031 (KMC V3.1) — Performance Marketing: dữ liệu quảng cáo theo chiến dịch/nhóm/quảng cáo/từ khóa, hàng đợi thay đổi quảng cáo
-- có duyệt + trần cứng, và các trường Lead-to-Deal. Chỉ THÊM; V3.0 chạy bình thường trên schema này. Rollback: db/rollback/0031_down.sql.

-- 1) Thực thể quảng cáo đồng bộ từ Google Ads / Meta (chỉ đọc, ghi đè theo lần đồng bộ mới nhất).
create table kmc.ad_entities (
  org_id uuid not null references kmc.organizations(id),
  platform text not null check (platform in ('google','meta')),
  level text not null check (level in ('campaign','adgroup','ad','keyword','search_term')),
  external_id text not null check (length(external_id) between 1 and 200),
  parent_external_id text, campaign_external_id text,
  name text not null default '', status text not null default 'UNKNOWN',
  meta jsonb not null default '{}', synced_at timestamptz not null default now(),
  primary key (org_id, platform, level, external_id)
);
create index ad_entities_campaign_idx on kmc.ad_entities (org_id, platform, campaign_external_id);

-- 2) Số liệu theo ngày (VND). Mỗi lần đồng bộ ghi đè đúng ngày đó (nền tảng sửa số trong vài ngày gần nhất).
create table kmc.ad_daily (
  org_id uuid not null references kmc.organizations(id),
  platform text not null check (platform in ('google','meta')),
  level text not null check (level in ('campaign','adgroup','ad','keyword','search_term')),
  external_id text not null, date date not null,
  spend_vnd numeric(14,2) not null default 0 check (spend_vnd >= 0),
  impressions bigint not null default 0, clicks bigint not null default 0,
  conversions numeric(12,2) not null default 0, platform_leads int not null default 0,
  synced_at timestamptz not null default now(),
  primary key (org_id, platform, level, external_id, date)
);

-- 3) Thay đổi quảng cáo: mọi thao tác ghi lên nền tảng đi qua bảng này (đề xuất → duyệt → thực hiện → kết quả).
--    Tạm dừng (giảm chi) được làm ngay trong quyền; tạo mới / bật / tăng ngân sách phải có approval 'ads_change' của CEO.
create table kmc.ad_actions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  platform text not null check (platform in ('google','meta')),
  kind text not null check (kind in ('create_campaign','pause','enable','set_daily_budget','add_negative_keyword')),
  target_external_id text, payload jsonb not null default '{}', reason text not null check (length(reason) between 5 and 1000),
  status text not null default 'proposed' check (status in ('proposed','approved','executed','failed','rejected','blocked')),
  approval_id uuid references kmc.approvals(id), requested_by text not null,
  daily_budget_vnd numeric(14,2) check (daily_budget_vnd is null or daily_budget_vnd >= 0),
  result jsonb, error text, idempotency_key text not null,
  created_at timestamptz not null default now(), executed_at timestamptz, updated_at timestamptz not null default now(),
  unique (org_id, idempotency_key)
);
create index ad_actions_status_idx on kmc.ad_actions (org_id, status, created_at desc);

-- 4) Lead-to-Deal: nhóm khách, mức ưu tiên, nguồn quảng cáo, nhu cầu, mốc chuyển Sales và liên hệ lần đầu.
alter table kmc.leads
  add column segment text check (segment in ('nha_thau','dai_ly','npp','chu_dau_tu','tu_van','khac')),
  add column priority text check (priority in ('hot','warm','cold')),
  add column ad_platform text check (ad_platform in ('google','meta')),
  add column ad_campaign_external_id text,
  add column click_ids jsonb not null default '{}',
  add column project_name text check (length(project_name) <= 300),
  add column qty_estimate text check (length(qty_estimate) <= 200),
  add column need_by text check (length(need_by) <= 100),
  add column handoff_at timestamptz,
  add column first_contact_at timestamptz,
  add column sla_reminders int not null default 0;
create index leads_sla_open_idx on kmc.leads (org_id, sla_due_at) where stage in ('new','qualifying','qualified','assigned') and first_contact_at is null;

alter table kmc.leads drop constraint leads_lead_type_check;
alter table kmc.leads add constraint leads_lead_type_check check (lead_type in ('rfq','dealer_application','project','contact','manual','sample_request'));

-- 5) RLS, quyền, chặn xóa.
do $$ declare t text; begin
  foreach t in array array['ad_entities','ad_daily','ad_actions'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format($p$create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer')$p$, t);
    execute format('grant select, insert, update on kmc.%I to kmc_web, kmc_worker, kmc_definer', t);
  end loop;
end $$;
create trigger ad_actions_no_delete before delete on kmc.ad_actions for each row execute function kmc.block_mutation();
