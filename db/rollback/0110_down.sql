-- Rollback 0110 (AI Resource Manager). Tắt module KHÔNG mất sổ chi phí: kmc.llm_calls, kmc.budgets (ai:day/month/agent),
-- kmc.cost_reservations không bị đụng. Chỉ gỡ bảng riêng của RM. Muốn giữ lịch sử quyết định, sao lưu trước:
--   create table kmc_meta.backup_rm_decisions_0110 as select * from kmc.rm_decisions;
--   create table kmc_meta.backup_rm_quota_0110 as select * from kmc.rm_quota_snapshots;
-- Cách tắt nhanh không cần rollback: org_settings resource_manager.mode = 'off' (giao diện /ai-resources).
-- Dòng hạn mức nền 'ai:bg:%' chỉ CHẶT hơn trần đã duyệt; giữ lại để đối soát (không xóa sổ chi phí).
-- Chỉ thu hồi duyệt để không còn được dùng làm trần:
update kmc.budgets set approved_by = null where scope like 'ai:bg:%' and approved_by = 'system:rm' and reserved = 0;
delete from kmc.org_settings where key = 'resource_manager';
drop table if exists kmc.rm_reports;
drop table if exists kmc.rm_decisions;
drop table if exists kmc.rm_ingest_nonces;
drop table if exists kmc.rm_quota_snapshots;
