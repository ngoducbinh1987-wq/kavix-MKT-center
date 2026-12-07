-- Đảo ngược 0020 (KMC V2). Chạy trong 1 transaction.
-- Dữ liệu mất: kế hoạch tuần (kmc.plans), gắn chiến dịch của lead/đơn, KPI mục tiêu chiến dịch. Export trước nếu cần.
begin;
drop view if exists kmc.v_campaign_funnel;
drop table if exists kmc.plans;
alter table kmc.tasks drop column if exists recoveries;

drop trigger if exists order_campaign_default on kmc.orders;
drop function if exists kmc.order_campaign_default();
drop index if exists kmc.orders_campaign_idx;
alter table kmc.orders drop column if exists campaign_id, drop column if exists order_date;

drop trigger if exists lead_campaign_default on kmc.leads;
drop function if exists kmc.lead_campaign_default();
update kmc.leads set stage = 'assigned' where stage = 'rfq';
alter table kmc.leads drop constraint leads_stage_check;
alter table kmc.leads add constraint leads_stage_check check (stage in ('new','qualifying','qualified','assigned','quoted','sample','negotiating','won','lost','opted_out'));
drop index if exists kmc.leads_campaign_idx;
alter table kmc.leads drop column if exists campaign_id;

drop index if exists kmc.campaigns_utm_uq;
alter table kmc.campaigns drop column if exists utm_campaign, drop column if exists product_line, drop column if exists target_leads,
  drop column if exists target_cpl_vnd, drop column if exists target_revenue_vnd, drop column if exists updated_at;

-- Tài liệu loại mới phải được đổi loại/xóa trước khi khôi phục ràng buộc cũ (lệnh dưới đổi về loại gần nhất)
update kmc.knowledge_docs set doc_type = case doc_type when 'brand_guideline' then 'guideline' when 'sales_policy' then 'policy' when 'dealer_policy' then 'policy'
  when 'customer_profile' then 'sales_note' when 'campaign_report' then 'market_note' when 'experiment' then 'market_note' when 'decision' then 'policy' else doc_type end;
update kmc.knowledge_docs set domain = case domain when 'brand' then 'policy' when 'campaign' then 'market' when 'decision' then 'policy' else domain end;
alter table kmc.knowledge_docs drop constraint knowledge_docs_doc_type_check;
alter table kmc.knowledge_docs add constraint knowledge_docs_doc_type_check check (doc_type in
  ('catalogue','datasheet','guideline','policy','price_list','faq','web_snapshot','tech_note','material_note','market_note','competitor_note','sales_note','lesson'));
alter table kmc.knowledge_docs drop constraint knowledge_docs_domain_check;
alter table kmc.knowledge_docs add constraint knowledge_docs_domain_check check (domain in ('product','technical','market','competitor','customer','sales','lesson','policy'));
-- Khôi phục hàm mặc định của 0019
create or replace function kmc.knowledge_defaults() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if tg_op = 'INSERT' and new.domain = 'product' then
    new.domain := case
      when new.doc_type in ('tech_note','material_note','datasheet') then 'technical'
      when new.doc_type in ('policy','guideline','price_list') then 'policy'
      when new.doc_type in ('web_snapshot','market_note') then 'market'
      when new.doc_type = 'competitor_note' then 'competitor'
      when new.doc_type = 'sales_note' then 'sales'
      when new.doc_type = 'lesson' then 'lesson'
      else 'product' end;
  end if;
  if new.status = 'approved' and new.verification = 'unverified' then new.verification := 'verified'; end if;
  if new.status in ('rejected','expired') then new.verification := 'unverified'; end if;
  return new;
end $$;
delete from kmc_meta.migrations where name = '0020_kmc_v2_revenue_loop.sql';
commit;
