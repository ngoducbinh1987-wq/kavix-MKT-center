-- 0050 — Đồng bộ tệp quảng cáo Meta theo PHẦN THAY ĐỔI (CEO duyệt 13/12/2026 22:57).
-- Trước: data chung đổi dù 1 khách → KMC gửi lại toàn bộ tệp (usersreplace) → Meta đối chiếu lại từ đầu, tệp ở "Đang tải" mãi.
-- Nay: bảng này giữ danh sách mã băm ĐANG có trên Meta; mỗi nhịp KMC chỉ thêm số mới (POST users) và gỡ số bị loại (DELETE users).
-- Gửi lại toàn bộ chỉ khi bảng rỗng hoặc đã quá 7 ngày (kiểm tra đối chiếu). Chỉ lưu mã băm SHA-256, không lưu số gốc.
create table if not exists kmc.ad_audience_synced (
  org_id uuid not null references kmc.organizations(id),
  audience_key text not null check (audience_key in ('seed','exclude')),
  member_hash text not null check (member_hash ~ '^[0-9a-f]{64}$'),
  synced_at timestamptz not null default now(),
  primary key (org_id, audience_key, member_hash)
);
alter table kmc.ad_audience_synced enable row level security;
alter table kmc.ad_audience_synced force row level security;
drop policy if exists org_isolation on kmc.ad_audience_synced;
create policy org_isolation on kmc.ad_audience_synced using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert, delete on kmc.ad_audience_synced to kmc_worker, kmc_definer;
grant select on kmc.ad_audience_synced to kmc_web;

-- Hệ thống thật: nếu lần gửi toàn bộ gần nhất (audiences.sync.sig) khớp đúng data hiện tại thì Meta đang có đúng danh sách này
-- → ghi vào bảng và đặt full_at = lúc gửi đó, để lần chạy đầu KHÔNG gửi lại cả tệp. Không khớp → để trống, KMC gửi toàn bộ một lần.
do $$
declare st jsonb; o uuid; cur text;
begin
  select value::jsonb, org_id into st, o from kmc.org_settings where key = 'meta_messages_plan';
  if st is null or st->'audiences'->'sync'->>'sig' is null then return; end if;
  cur := md5(coalesce((select string_agg(h, ',') from kmc.ad_audience_hashes('seed') h), '') || '|' || coalesce((select string_agg(h, ',') from kmc.ad_audience_hashes('exclude') h), ''));
  if cur <> st->'audiences'->'sync'->>'sig' then return; end if;
  insert into kmc.ad_audience_synced (org_id, audience_key, member_hash, synced_at)
  select o, k.key, h, (st->'audiences'->'sync'->>'at')::timestamptz
    from (values ('seed'), ('exclude')) k(key) cross join lateral kmc.ad_audience_hashes(k.key) h
  on conflict do nothing;
  update kmc.org_settings
     set value = jsonb_set(value::jsonb, '{audiences,sync,full_at}', to_jsonb(st->'audiences'->'sync'->>'at')), updated_at = now()
   where key = 'meta_messages_plan';
end $$;
