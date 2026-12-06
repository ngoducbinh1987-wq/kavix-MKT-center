-- 0011: đề xuất của Giám đốc AI (A01) đi vào hộp Phê duyệt; CEO duyệt → hệ thống tự tạo chuỗi việc và chạy tới kết quả.
alter table kmc.approvals drop constraint if exists approvals_action_type_check;
alter table kmc.approvals add constraint approvals_action_type_check check (action_type in
  ('publish_website','publish_social','outreach','claim_new','seo_change','ads_change','price_commit','send_external','run_plan'));
