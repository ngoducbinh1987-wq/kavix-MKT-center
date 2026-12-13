-- Rollback 0044 (KMC 4.1 Sales AI). CHÚ Ý: bảng hội thoại/tin nhắn/chính sách giá/Playbook là dữ liệu nghiệp vụ.
-- Trước khi chạy: sao lưu (pg_dump -t kmc.sales_conversations -t kmc.sales_messages -t kmc.price_policies -t kmc.sales_playbooks).
-- Chỉ chạy khi CEO duyệt rollback. Bảng quotes giữ dữ liệu, chỉ bỏ cột/ràng buộc mới.
drop view if exists kmc.v41_sales_followups;
drop trigger if exists sales_messages_send_check on kmc.sales_messages;
drop trigger if exists org_settings_sales_guard on kmc.org_settings;
drop trigger if exists quotes_guard on kmc.quotes;
drop function if exists kmc.sales_msg_send_check();
drop function if exists kmc.sales_settings_guard();
drop function if exists kmc.quote_guard();
drop table if exists kmc.sales_messages;
drop function if exists kmc.sales_assert_sendable(uuid);
drop function if exists kmc.sales_msg_guard();
drop function if exists kmc.sales_text_is_commercial(text);
alter table kmc.quotes drop column if exists conversation_id, drop column if exists computed_by, drop column if exists pricing_snapshot,
  drop column if exists approval_id, drop column if exists required_role, drop column if exists price_route;
update kmc.quotes set status = 'draft' where status in ('pending_approval','approved','superseded');
alter table kmc.quotes drop constraint if exists quotes_status_check;
alter table kmc.quotes add constraint quotes_status_check check (status in ('draft','sent','accepted','rejected','expired'));
drop table if exists kmc.sales_conversations;
drop function if exists kmc.sales_conv_guard();
drop function if exists kmc.sales_check_pricing_route(uuid, text, text, text);
drop function if exists kmc.norm_company(text);
drop function if exists kmc.quote_hash(uuid, jsonb, numeric, date);
drop table if exists kmc.price_policies;
drop function if exists kmc.price_policy_guard();
drop table if exists kmc.sales_playbooks;
drop function if exists kmc.sales_playbook_guard();
delete from kmc.org_settings where key in ('sales_channels','sales_ai');
