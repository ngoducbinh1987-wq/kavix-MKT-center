-- Rollback 0041 (V4 governance). Chỉ xóa phần 0041 thêm; dữ liệu V3 không bị đụng.
-- CẢNH BÁO: xóa nhiệm vụ V4, nhật ký, phát hiện kiểm toán. Sao lưu trước: pg_dump -t 'kmc.work_*' -t kmc.audit_findings -t kmc.sops -t kmc.skills_registry
drop table if exists kmc.audit_findings;
drop table if exists kmc.work_item_log;
drop table if exists kmc.work_items;
drop table if exists kmc.skills_registry;
drop table if exists kmc.sops;
drop function if exists kmc.v4_finding_guard();
drop function if exists kmc.v4_work_item_guard();
drop function if exists kmc.v4_transition_ok(text, text);
drop function if exists kmc.v4_registry_guard();
drop function if exists kmc.v4_actor();
delete from kmc.agent_configs where agent_id = 'A12';
alter table kmc.agent_configs drop constraint if exists agent_configs_agent_id_check;
alter table kmc.agent_configs add constraint agent_configs_agent_id_check check (agent_id ~ '^A(0[1-9]|1[01])$');
alter table kmc.tasks drop constraint if exists tasks_agent_id_check;
alter table kmc.tasks add constraint tasks_agent_id_check check (agent_id ~ '^A(0[1-9]|1[01])$|^SYS$');
-- Giữ dòng subscription làm lịch sử: đổi sang 'real' với chi phí 0 trước khi trả ràng buộc cũ
update kmc.llm_calls set mode = 'real' where mode = 'subscription';
alter table kmc.llm_calls drop constraint if exists llm_calls_mode_check;
alter table kmc.llm_calls add constraint llm_calls_mode_check check (mode in ('real','batch','cache_hit','mock','blocked'));
delete from kmc_meta.migrations where name = '0041_v4_governance.sql';
