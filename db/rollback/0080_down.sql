-- Rollback 0080 (CRM + AI Customer Care). Chỉ chạy khi CEO duyệt. XÓA nhật ký/việc chăm sóc và các cột hồ sơ mới → sao lưu trước:
--   pg_dump -t kmc.care_tasks ; copy (select id, contact_title, potential, care_mode, care_segment, care_interval_days, next_care_at, zalo_state,
--   zalo_consent_at, phone_verified_at, ai_summary, merged_into from kmc.leads) to stdout.
-- Hồ sơ gộp (merged_into) sẽ hiện lại như hồ sơ riêng; không mất lead, tin nhắn, báo giá, đơn hàng.
drop trigger if exists care_tasks_guard on kmc.care_tasks;
drop table if exists kmc.care_tasks;
drop function if exists kmc.care_task_guard();
drop trigger if exists leads_care_guard on kmc.leads;
drop function if exists kmc.lead_care_guard();
drop index if exists kmc.leads_care_due_idx;
drop index if exists kmc.leads_owner_idx;
drop index if exists kmc.leads_phone_idx;
drop index if exists kmc.leads_merged_idx;
alter table kmc.leads
  drop column if exists contact_title, drop column if exists potential, drop column if exists care_mode, drop column if exists care_segment,
  drop column if exists care_interval_days, drop column if exists next_care_at, drop column if exists care_note, drop column if exists care_stop_reason,
  drop column if exists care_touches, drop column if exists last_contact_at, drop column if exists last_contact_channel,
  drop column if exists last_customer_reply_at, drop column if exists phone_asked_at, drop column if exists phone_ask_count,
  drop column if exists phone_declined_at, drop column if exists zalo_state, drop column if exists zalo_state_at, drop column if exists zalo_consent_at,
  drop column if exists phone_verified_at, drop column if exists ai_summary, drop column if exists ai_next_action, drop column if exists ai_summary_at,
  drop column if exists merged_into, drop column if exists merged_at, drop column if exists merged_by;
