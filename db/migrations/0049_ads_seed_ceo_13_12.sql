-- 0049 — Tệp nguồn quảng cáo Meta theo quyết định CEO 13/12/2026 21:49. Chỉ thay hàm kmc.ad_audience_hashes, chạy lại an toàn.
-- CEO: (1) chạy hạng Vàng, Bạc, Đồng, Lạnh; vẫn loại khách đã mua Heizka và số sai.
--      (2) thêm số "Loại" vì từ chối liên hệ, không nghe máy lần 3, data học viên PCCC.
--      (3) tệp Tương tự 1% làm từ tệp này (Meta tự làm mới theo tệp nguồn).
--      (5) số do AI đoán nhóm cũng chạy; số lỗi loại khỏi tệp.  (6) số ghi mức D cũng chạy.
-- Bỏ lọc theo nhóm khách (trước chỉ 4 nhóm nhà thầu/đại lý). Vẫn loại: đã mua Heizka, đã mua Kavix, số sai/không phải di động,
-- và số CEO/Sales đánh "Dùng cho Facebook = Không" (trừ khi lý do là khách từ chối liên hệ).
-- Chưa đưa vào (CEO chưa nhắc tới): "Kavix: Không phù hợp", "Heizka ghi: Bỏ/Không có nhu cầu/Không làm pccc/Tạm dừng".
create or replace function kmc.ad_audience_hashes(p_key text) returns setof text
language sql stable set search_path = kmc, public as $$
  select encode(sha256(convert_to('84' || substr(m.phone, 2), 'UTF8')), 'hex')
  from kmc.customer_master m
  where p_key = 'seed'
    and m.phone ~ '^0[35789][0-9]{8}$'
    and coalesce(m.phone_type, 'Di động') = 'Di động'
    and coalesce(m.kavix_status, '') <> 'Sai số'
    and (m.fb_use = 'Có' or coalesce(m.fb_exclude_reason, '') = 'Khách từ chối liên hệ')
    and not exists (select 1 from kmc.customer_exclusions e where e.phone = m.phone)
    and (m.quality_tier in ('Vàng', 'Bạc', 'Đồng', 'Lạnh')
         or (m.quality_tier = 'Loại' and m.quality_reason in (
               'Kavix: Từ chối liên hệ', 'Gọi 3 lần không nghe máy', 'Data học viên (không dùng bán hàng)', 'Mức tiềm năng D')))
  union
  select encode(sha256(convert_to('84' || substr(e.phone, 2), 'UTF8')), 'hex')
  from kmc.customer_exclusions e
  where p_key = 'exclude' and e.phone ~ '^0[35789][0-9]{8}$'
  order by 1
$$;
revoke all on function kmc.ad_audience_hashes(text) from public;
grant execute on function kmc.ad_audience_hashes(text) to kmc_worker, kmc_definer, kmc_web;
