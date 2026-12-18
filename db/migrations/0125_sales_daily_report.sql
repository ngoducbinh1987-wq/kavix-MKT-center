-- 0125 — Báo cáo Sales ngày (D41-24, CEO 18/12/2026): thêm loại báo cáo 'sales_daily' (A01 viết bằng Claude Max ban đêm).
-- Chỉ nới ràng buộc, không đổi dữ liệu. Rollback: db/rollback/0125_down.sql.
alter table kmc.reports drop constraint reports_report_type_check;
alter table kmc.reports add constraint reports_report_type_check
  check (report_type in ('ceo_daily','ceo_weekly','market','kpi','ads_weekly','ads_monthly','content_monthly','sales_daily'));
