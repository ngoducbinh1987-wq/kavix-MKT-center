-- 0081 — Phân loại khách chi tiết hơn cho CRM (CEO 15/12/2026: "chưa có chấm điểm, phân loại khách hàng").
-- Thêm 2 giá trị cho leads.segment: nhà thầu PCCC, nhà thầu M&E. Giữ 'nha_thau' (phân loại tự động chưa tách được) — không đổi dữ liệu cũ.
-- Điểm khách (lead_score, score_breakdown) dùng cột sẵn có từ 0018, quy tắc lead-v2 tính bằng code (0 đ AI).
-- Rollback: db/rollback/0081_down.sql
alter table kmc.leads drop constraint leads_segment_check;
alter table kmc.leads add constraint leads_segment_check
  check (segment in ('nha_thau','nha_thau_pccc','nha_thau_me','dai_ly','npp','chu_dau_tu','tu_van','khac'));
create index if not exists leads_score_idx on kmc.leads (org_id, lead_score desc nulls last) where merged_into is null;

insert into kmc.audit_logs (org_id, actor, action, target_type, detail)
  select id, 'system:migration', 'crm.migration', 'schema', '{"migration":"0081_crm_customer_type"}'::jsonb from kmc.organizations;
