-- Đảo ngược 0025. Mất: số lượt tìm web từng lần gọi, kết quả đo hiệu quả bài học. Tiêu chí đã điền cho việc cũ được giữ (vô hại).
begin;
-- quyết định 'retire' đã ghi giữ lại dưới nhãn 'accept' (bảng nhật ký không xóa)
alter table kmc.a01_decisions drop constraint if exists a01_decisions_action_check;
alter table kmc.a01_decisions disable trigger a01_decisions_immutable;
update kmc.a01_decisions set action = 'accept' where action = 'retire';
alter table kmc.a01_decisions enable trigger a01_decisions_immutable;
alter table kmc.a01_decisions add constraint a01_decisions_action_check
  check (action in ('retry','launch','assign','accept','escalate_ceo','handoff','publish','cost_cut','cost_restore','delegate'));
alter table kmc.lessons drop column if exists effect, drop column if exists activated_at;
drop trigger if exists task_acceptance_default on kmc.tasks;
drop function if exists kmc.task_acceptance_default();
alter table kmc.llm_calls drop column if exists web_searches;
delete from kmc_meta.migrations where name = '0025_v21_metering_accountability.sql';
commit;
