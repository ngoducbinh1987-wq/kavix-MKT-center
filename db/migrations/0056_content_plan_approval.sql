-- 0056 — Kế hoạch chủ đề web tháng (CEO duyệt 14/12/2026 13:22: hàng rào trụ cột 60/20/20, chủ đề tháng do A01 lập, CEO duyệt).
-- Chỉ thêm loại phiếu duyệt 'content_plan'. Kế hoạch lưu ở kmc.org_settings (key content_plan:YYYY-MM).
alter table kmc.approvals drop constraint approvals_action_type_check;
alter table kmc.approvals add constraint approvals_action_type_check check (action_type in
  ('publish_website','publish_social','outreach','claim_new','seo_change','ads_change','price_commit','send_external','run_plan','escalation','tech_proposal','content_plan'));
