-- Rollback 0120 (A01 quản trị web). Tắt nhanh không cần rollback: org_settings web_admin.mode = 'off' hoặc kill switch channel:wordpress.
-- Thay đổi đã áp lên kavix.vn KHÔNG tự hoàn tác khi gỡ bảng: hoàn tác từng dòng trước (công cụ hoan_tac_web) nếu cần.
-- Muốn giữ lịch sử, sao lưu trước:  create table kmc_meta.backup_web_changes_0120 as select * from kmc.web_changes;
delete from kmc.org_settings where key = 'web_admin';
drop table if exists kmc.web_changes;
