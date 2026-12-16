-- Rollback 0090 (V4.2). Sao lưu trước khi chạy:
--   create table kmc_meta.backup_lessons_0090 as select * from kmc.lessons where source in ('failure','exam') or status in ('proposal','rejected');
-- Bài học nguồn mới/trạng thái mới phải được dời đi trước khi khôi phục ràng buộc cũ (không xóa dữ liệu khác).
delete from kmc.lessons where source in ('failure','exam');
update kmc.lessons set status = 'candidate' where status in ('proposal','rejected');
drop view if exists kmc.v42_ceo_decisions;
delete from kmc.org_settings where key = 'v42' and updated_by = 'migration:0090';
alter table kmc.lessons drop constraint if exists lessons_high_risk_approved;
alter table kmc.lessons drop constraint if exists lessons_status_check;
alter table kmc.lessons add constraint lessons_status_check check (status in ('candidate','active','retired'));
alter table kmc.lessons drop constraint if exists lessons_source_check;
alter table kmc.lessons add constraint lessons_source_check check (source in ('won','lost','sample_feedback','quote_feedback','qa','ceo','sales','performance'));
drop index if exists kmc.lessons_agent_status_idx;
alter table kmc.lessons
  drop column if exists supersedes, drop column if exists approved_at, drop column if exists approver, drop column if exists version,
  drop column if exists review_due, drop column if exists valid_until, drop column if exists risk_class, drop column if exists confidence,
  drop column if exists failure_class, drop column if exists expected_outcome, drop column if exists action, drop column if exists root_cause,
  drop column if exists right_behavior, drop column if exists wrong_behavior, drop column if exists trigger_text, drop column if exists agent_id;
