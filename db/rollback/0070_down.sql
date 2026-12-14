-- Rollback 0070 (KMC AI Video Studio). Chỉ chạy khi CEO duyệt.
-- XÓA metadata Media Library và lịch sử việc render → sao lưu trước:
--   pg_dump -t kmc.media_assets -t kmc.media_shots -t kmc.video_jobs
-- Tệp tư liệu/video trên đĩa VPS KHÔNG bị xóa. content_items (content_type = 'video') và approvals được GIỮ.
delete from kmc.org_settings where key = 'video_studio';
drop function if exists kmc.video_reap_leases();
drop function if exists kmc.video_claim_job(text, int, text[]);
drop table if exists kmc.video_jobs;
drop function if exists kmc.video_job_guard();
drop table if exists kmc.media_shots;
drop table if exists kmc.media_assets;
