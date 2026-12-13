-- Rollback 0055 (Zalo cá nhân). Chỉ chạy khi CEO duyệt. XÓA dữ liệu Zalo đã đồng bộ → sao lưu trước:
--   pg_dump -t 'kmc.zalo_*' -t kmc.sales_message_files -t kmc.sales_file_blobs -t kmc.quote_files + tin/hội thoại channel='zalo'.
-- Hội thoại/tin Zalo trong sales_conversations/sales_messages được GIỮ (channel 'zalo' đã có từ 0044); chỉ bỏ cột/bảng mới.

drop view if exists kmc.v_zalo_waiting;
drop trigger if exists sales_messages_zalo_guard on kmc.sales_messages;
drop function if exists kmc.zalo_msg_guard();
alter table kmc.sales_message_files drop constraint if exists sales_msg_files_qf_fk;
drop table if exists kmc.quote_files;
drop table if exists kmc.sales_message_files;
drop table if exists kmc.sales_file_blobs;
drop function if exists kmc.quote_file_guard();
drop function if exists kmc.no_delete_guard();
alter table kmc.quotes drop column if exists customer_responded_at;
alter table kmc.sales_messages drop column if exists zalo_account_id, drop column if exists lead_id, drop column if exists msg_type;
alter table kmc.sales_conversations drop column if exists zalo_account_id, drop column if exists work_scope, drop column if exists insights, drop column if exists insights_upto;
drop table if exists kmc.zalo_gaps;
drop function if exists kmc.zalo_gap_guard();
drop table if exists kmc.zalo_accounts;
drop function if exists kmc.zalo_account_guard();
