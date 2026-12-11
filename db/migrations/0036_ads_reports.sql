-- 0036 — báo cáo quảng cáo định kỳ (CEO 11/12/2026 13:34): thêm loại báo cáo tuần / tháng cho Google + Facebook. Chỉ nới ràng buộc.
alter table kmc.reports drop constraint reports_report_type_check;
alter table kmc.reports add constraint reports_report_type_check check (report_type in ('ceo_daily','ceo_weekly','market','kpi','ads_weekly','ads_monthly'));
