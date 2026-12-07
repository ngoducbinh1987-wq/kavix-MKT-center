-- 0020 KMC V2: chuỗi doanh thu chiến dịch (Campaign → Lead → Qualified → RFQ → Opportunity → Order → Revenue),
-- kế hoạch tuần tự lập, bộ nhớ doanh nghiệp, đếm tự phục hồi. Đảo ngược: db/rollback/0020_down.sql

-- 1. Chiến dịch: khóa ghép UTM + KPI mục tiêu (NULL = chưa đặt mục tiêu)
alter table kmc.campaigns
  add column utm_campaign text check (utm_campaign is null or length(utm_campaign) between 2 and 100),
  add column product_line text,
  add column target_leads int check (target_leads >= 0),
  add column target_cpl_vnd numeric(14,0) check (target_cpl_vnd >= 0),
  add column target_revenue_vnd numeric(16,0) check (target_revenue_vnd >= 0),
  add column updated_at timestamptz not null default now();
create unique index campaigns_utm_uq on kmc.campaigns (org_id, lower(utm_campaign)) where utm_campaign is not null;

-- 2. Lead gắn chiến dịch + giai đoạn RFQ (khách yêu cầu báo giá)
alter table kmc.leads add column campaign_id uuid references kmc.campaigns(id);
create index leads_campaign_idx on kmc.leads (org_id, campaign_id) where campaign_id is not null;
alter table kmc.leads drop constraint leads_stage_check;
alter table kmc.leads add constraint leads_stage_check check (stage in
  ('new','qualifying','qualified','assigned','rfq','quoted','sample','negotiating','won','lost','opted_out'));

-- Lead mới tự gắn chiến dịch theo utm_campaign (không khớp → để trống, không đoán)
create or replace function kmc.lead_campaign_default() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare k text;
begin
  if new.campaign_id is null and new.utm is not null then
    k := lower(coalesce(new.utm->>'utm_campaign', new.utm->>'campaign'));
    if k is not null and k <> '' then
      select c.id into new.campaign_id from kmc.campaigns c where c.org_id = new.org_id and lower(c.utm_campaign) = k limit 1;
    end if;
  end if;
  return new;
end $$;
create trigger lead_campaign_default before insert on kmc.leads for each row execute function kmc.lead_campaign_default();

-- 3. Đơn hàng gắn chiến dịch (kế thừa từ lead) + ngày đơn
alter table kmc.orders
  add column campaign_id uuid references kmc.campaigns(id),
  add column order_date date;
create index orders_campaign_idx on kmc.orders (org_id, campaign_id) where campaign_id is not null;
create or replace function kmc.order_campaign_default() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if new.campaign_id is null and new.lead_id is not null then
    select l.campaign_id into new.campaign_id from kmc.leads l where l.id = new.lead_id;
  end if;
  if new.order_date is null then new.order_date := (coalesce(new.confirmed_at, now()) at time zone 'Asia/Ho_Chi_Minh')::date; end if;
  return new;
end $$;
create trigger order_campaign_default before insert or update of lead_id on kmc.orders for each row execute function kmc.order_campaign_default();
update kmc.orders o set campaign_id = l.campaign_id from kmc.leads l where o.lead_id = l.id and o.campaign_id is null and l.campaign_id is not null;
update kmc.orders set order_date = (coalesce(confirmed_at, created_at) at time zone 'Asia/Ho_Chi_Minh')::date where order_date is null;

-- 4. Phễu chiến dịch. Chi phí = metrics_daily 'ad_spend_vnd' (quảng cáo) + 'spend' (chi phí khác: sự kiện, in ấn…). Không có dòng = chưa đo → NULL, không phải 0.
create view kmc.v_campaign_funnel with (security_invoker = true) as
with sp as (
  select campaign_id, sum(value) spend_vnd, max(synced_at) spend_synced_at, string_agg(distinct source_ref, ', ') spend_sources
    from kmc.metrics_daily where metric_name in ('ad_spend_vnd','spend') and campaign_id is not null and value is not null group by campaign_id),
ld as (
  select l.campaign_id,
         count(*) leads,
         count(*) filter (where l.stage in ('qualified','assigned','rfq','quoted','sample','negotiating','won')) qualified,
         count(*) filter (where l.stage in ('rfq','quoted','sample','negotiating','won') or exists (select 1 from kmc.quotes q where q.lead_id = l.id)) rfq,
         count(*) filter (where l.stage in ('quoted','sample','negotiating','won') or exists (select 1 from kmc.quotes q where q.lead_id = l.id)) opportunities
    from kmc.leads l where l.campaign_id is not null and l.stage <> 'opted_out' group by l.campaign_id),
od as (
  select o.campaign_id,
         count(*) orders,
         sum(o.actual_revenue) revenue_vnd,
         count(distinct coalesce(o.company_id::text, o.lead_id::text)) customers,
         count(distinct o.company_id) filter (where co.category in ('dai_ly_vat_tu_dien','dai_ly_pccc','npp_tinh')) dealers_with_orders
    from kmc.orders o left join kmc.companies co on co.id = o.company_id
   where o.status = 'confirmed' and o.campaign_id is not null group by o.campaign_id)
select c.id campaign_id, c.org_id, c.name, c.channel, c.status, c.start_date, c.end_date, c.budget_vnd,
       c.target_leads, c.target_cpl_vnd, c.target_revenue_vnd,
       sp.spend_vnd, sp.spend_synced_at, sp.spend_sources,
       coalesce(ld.leads, 0) leads, coalesce(ld.qualified, 0) qualified, coalesce(ld.rfq, 0) rfq, coalesce(ld.opportunities, 0) opportunities,
       coalesce(od.orders, 0) orders, od.revenue_vnd, coalesce(od.customers, 0) customers, coalesce(od.dealers_with_orders, 0) dealers_with_orders,
       case when sp.spend_vnd is not null and coalesce(ld.leads, 0) > 0 then round(sp.spend_vnd / ld.leads) end cpl_vnd,
       case when sp.spend_vnd is not null and coalesce(od.customers, 0) > 0 then round(sp.spend_vnd / od.customers) end cac_vnd,
       case when sp.spend_vnd > 0 and od.revenue_vnd is not null then round(od.revenue_vnd / sp.spend_vnd, 2) end roas,
       case when coalesce(ld.leads, 0) > 0 then round(ld.qualified::numeric / ld.leads, 3) end lead_to_qualified,
       case when coalesce(ld.qualified, 0) > 0 then round(ld.rfq::numeric / ld.qualified, 3) end qualified_to_rfq,
       case when coalesce(ld.rfq, 0) > 0 then round(coalesce(od.orders, 0)::numeric / ld.rfq, 3) end rfq_to_order
  from kmc.campaigns c left join sp on sp.campaign_id = c.id left join ld on ld.campaign_id = c.id left join od on od.campaign_id = c.id;
grant select on kmc.v_campaign_funnel to kmc_web, kmc_worker, kmc_definer;

-- 5. Kế hoạch tuần do A01 tự lập (rule, không gọi AI)
create table kmc.plans (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  period text not null default 'week' check (period in ('week')),
  period_start date not null,
  rule_version text not null,
  items jsonb not null default '[]',
  inputs jsonb not null default '{}',
  status text not null default 'active' check (status in ('active','superseded')),
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (org_id, period, period_start)
);

-- 6. Đếm số lần tự phục hồi của mỗi việc (giới hạn requeue)
alter table kmc.tasks add column recoveries int not null default 0 check (recoveries >= 0);

-- 7. Bộ nhớ doanh nghiệp: lịch sử chiến dịch, kết quả thử nghiệm marketing, quyết định đã duyệt
alter table kmc.knowledge_docs drop constraint knowledge_docs_doc_type_check;
alter table kmc.knowledge_docs add constraint knowledge_docs_doc_type_check check (doc_type in
  ('catalogue','datasheet','guideline','policy','price_list','faq','web_snapshot','tech_note','material_note','market_note','competitor_note','sales_note','lesson',
   'brand_guideline','sales_policy','dealer_policy','customer_profile','campaign_report','experiment','decision'));
alter table kmc.knowledge_docs drop constraint knowledge_docs_domain_check;
alter table kmc.knowledge_docs add constraint knowledge_docs_domain_check check (domain in
  ('product','technical','market','competitor','customer','sales','lesson','policy','brand','campaign','decision'));
create or replace function kmc.knowledge_defaults() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if tg_op = 'INSERT' and new.domain = 'product' then
    new.domain := case
      when new.doc_type in ('tech_note','material_note','datasheet') then 'technical'
      when new.doc_type in ('policy','guideline','price_list','sales_policy','dealer_policy') then 'policy'
      when new.doc_type in ('web_snapshot','market_note') then 'market'
      when new.doc_type = 'competitor_note' then 'competitor'
      when new.doc_type = 'sales_note' then 'sales'
      when new.doc_type = 'customer_profile' then 'customer'
      when new.doc_type = 'lesson' then 'lesson'
      when new.doc_type = 'brand_guideline' then 'brand'
      when new.doc_type in ('campaign_report','experiment') then 'campaign'
      when new.doc_type = 'decision' then 'decision'
      else 'product' end;
  end if;
  if new.status = 'approved' and new.verification = 'unverified' then new.verification := 'verified'; end if;
  if new.status in ('rejected','expired') then new.verification := 'unverified'; end if;
  return new;
end $$;

-- RLS + quyền cho bảng mới
alter table kmc.plans enable row level security;
alter table kmc.plans force row level security;
create policy org_isolation on kmc.plans using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert, update on kmc.plans to kmc_web, kmc_worker, kmc_definer;
create trigger plans_no_delete before delete on kmc.plans for each row execute function kmc.block_mutation();
