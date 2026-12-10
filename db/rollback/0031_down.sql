-- Rollback 0031 (V3.1). Xóa dữ liệu quảng cáo đồng bộ và các cột Lead-to-Deal mới; không đụng dữ liệu V3.0.
drop table if exists kmc.ad_actions;
drop table if exists kmc.ad_daily;
drop table if exists kmc.ad_entities;
drop index if exists kmc.leads_sla_open_idx;
update kmc.leads set lead_type = 'rfq' where lead_type = 'sample_request';
alter table kmc.leads drop constraint leads_lead_type_check;
alter table kmc.leads add constraint leads_lead_type_check check (lead_type in ('rfq','dealer_application','project','contact','manual'));
alter table kmc.leads
  drop column if exists segment, drop column if exists priority, drop column if exists ad_platform, drop column if exists ad_campaign_external_id,
  drop column if exists click_ids, drop column if exists project_name, drop column if exists qty_estimate, drop column if exists need_by,
  drop column if exists handoff_at, drop column if exists first_contact_at, drop column if exists sla_reminders;
delete from kmc_meta.migrations where name = '0031_v31_ads_lead_deal.sql';
