-- Rollback 0125. Báo cáo 'sales_daily' đã có sẽ làm ràng buộc cũ thất bại: chép sang bảng sao lưu trước, KHÔNG xóa khi CEO chưa duyệt.
create table if not exists kmc_meta.backup_reports_sales_daily as select * from kmc.reports where report_type = 'sales_daily';
-- Sau khi CEO duyệt xóa: delete from kmc.reports where report_type = 'sales_daily';
alter table kmc.reports drop constraint reports_report_type_check;
alter table kmc.reports add constraint reports_report_type_check
  check (report_type in ('ceo_daily','ceo_weekly','market','kpi','ads_weekly','ads_monthly','content_monthly'));
