delete from kmc.reports where report_type in ('ads_weekly','ads_monthly');
alter table kmc.reports drop constraint reports_report_type_check;
alter table kmc.reports add constraint reports_report_type_check check (report_type in ('ceo_daily','ceo_weekly','market','kpi'));
delete from kmc_meta.migrations where name = '0036_ads_reports.sql';
