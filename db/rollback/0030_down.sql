-- Rollback 0030 (V3.0). Chạy sau khi đã tắt V3 (npm run v3 -- off). Dữ liệu nghiệp vụ V2.3 không bị đụng tới;
-- chỉ mất dữ liệu riêng của V3 (nhịp Paperclip, nhật ký n8n, trang theo dõi, bộ nhớ dùng chung). Xuất trước nếu cần.
drop view if exists kmc.v3_position_performance;
drop function if exists kmc.v3_seed_positions(uuid);
drop function if exists kmc.claim_next_task_for(text,int,text[]);
update kmc.companies set verify_method = 'registry_web' where verify_method = 'registry_api';
alter table kmc.companies drop constraint companies_verify_method_check;
alter table kmc.companies add constraint companies_verify_method_check check (verify_method in ('registry_web','manual','import_verified'));
delete from kmc.goals where metric in ('dealers_sourced','contractors_sourced','opportunities','market_reports');
alter table kmc.goals drop constraint goals_metric_check;
alter table kmc.goals add constraint goals_metric_check check (metric in ('companies_verified','leads_new','leads_qualified','quotes_sent','samples_sent','orders_won','revenue_vnd','articles_published','ai_cost_vnd'));
drop table if exists kmc.shared_findings, kmc.watched_pages, kmc.automation_runs, kmc.orchestrator_heartbeats, kmc.external_links, kmc.position_members, kmc.positions;
delete from kmc_meta.migrations where name = '0030_v3_foundation.sql';
