-- 0012: chuỗi chuyển cấp — vướng mắc Agent không tự giải quyết được thành yêu cầu duyệt "escalation" (CEO quyết).
alter table kmc.approvals drop constraint if exists approvals_action_type_check;
alter table kmc.approvals add constraint approvals_action_type_check check (action_type in
  ('publish_website','publish_social','outreach','claim_new','seo_change','ads_change','price_commit','send_external','run_plan','escalation'));
