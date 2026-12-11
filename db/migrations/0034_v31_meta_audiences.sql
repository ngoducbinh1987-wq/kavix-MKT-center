-- 0034 (KMC V3.1, 11/12/2026) — Tệp đối tượng quảng cáo Meta cho chiến dịch tin nhắn nhà thầu & NCC PCCC (CEO giao 11/12 11:40). Chỉ THÊM.
-- Chỉ lưu MÃ BĂM SHA-256 số điện thoại đã chuẩn hóa (84xxxxxxxxx), không lưu số gốc. Nguồn: sheet "Data kavix _Marketing"
-- (seed = nhà thầu PCCC, M&E, ELV, đại lý vật tư, bỏ mức D và khách đã mua Heizka; exclude = tab DA_MUA_HEIZKA).
create table kmc.ad_audience_members (
  org_id uuid not null references kmc.organizations(id),
  audience_key text not null check (audience_key in ('seed','exclude')),
  member_hash text not null check (member_hash ~ '^[0-9a-f]{64}$'),
  source text not null default 'sheet:Data kavix _Marketing',
  added_at timestamptz not null default now(),
  primary key (org_id, audience_key, member_hash)
);
alter table kmc.ad_audience_members enable row level security;
alter table kmc.ad_audience_members force row level security;
create policy org_isolation on kmc.ad_audience_members using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert, delete on kmc.ad_audience_members to kmc_worker, kmc_definer;
grant select on kmc.ad_audience_members to kmc_web;
