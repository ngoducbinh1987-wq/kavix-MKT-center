-- Quay lại trước 0051: bỏ số liệu từng bài và bài học từ số liệu. Bài học từ lỗi QA, bán hàng giữ nguyên.
delete from kmc.lessons where source = 'performance';
alter table kmc.lessons drop constraint lessons_source_check;
alter table kmc.lessons add constraint lessons_source_check check (source in ('won','lost','sample_feedback','quote_feedback','qa','ceo','sales'));
delete from kmc.reports where report_type = 'content_monthly';
alter table kmc.reports drop constraint reports_report_type_check;
alter table kmc.reports add constraint reports_report_type_check check (report_type in ('ceo_daily','ceo_weekly','market','kpi','ads_weekly','ads_monthly'));
delete from kmc.org_settings where key = 'content_perf';
drop table if exists kmc.content_scores;
drop table if exists kmc.content_metrics;
drop table if exists kmc.content_units;
delete from kmc_meta.migrations where name = '0051_content_performance.sql';
