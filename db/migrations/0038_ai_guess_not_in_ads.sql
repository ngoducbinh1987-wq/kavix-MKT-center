-- 0038 (11/12/2026) — Khách có nhóm do AI đoán (cột "Ngành nghề / mô tả" bắt đầu bằng "AI đoán") KHÔNG vào tệp quảng cáo Meta
-- cho tới khi Sales xác nhận (sửa/xóa chữ "AI đoán"). CEO duyệt AI đoán nhóm cho số danh bạ 11/12/2026 15:49.
-- Chỉ thay hàm kmc.ad_audience_hashes (thêm 1 điều kiện), chạy lại an toàn.
create or replace function kmc.ad_audience_hashes(p_key text) returns setof text
language sql stable set search_path = kmc, public as $$
  select encode(sha256(convert_to('84' || substr(m.phone, 2), 'UTF8')), 'hex')
  from kmc.customer_master m
  where p_key = 'seed' and m.fb_use = 'Có' and m.phone ~ '^0[35789][0-9]{8}$' and coalesce(m.potential, '') <> 'D - Loại'
    and m.customer_group in ('Nhà thầu / thương mại PCCC', 'Nhà thầu M&E / Cơ điện', 'Nhà thầu ELV / IT', 'Đại lý / thương mại vật tư')
    and coalesce(m.industry_note, '') not like 'AI đoán%'
    and not exists (select 1 from kmc.customer_exclusions e where e.phone = m.phone)
  union
  select encode(sha256(convert_to('84' || substr(e.phone, 2), 'UTF8')), 'hex')
  from kmc.customer_exclusions e
  where p_key = 'exclude' and e.phone ~ '^0[35789][0-9]{8}$'
  order by 1
$$;
revoke all on function kmc.ad_audience_hashes(text) from public;
grant execute on function kmc.ad_audience_hashes(text) to kmc_worker, kmc_definer, kmc_web;
