-- Lùi 0035: bỏ data chung (CHỈ dùng khi CEO yêu cầu; mất data chung và nhật ký).
drop trigger if exists leads_to_customer_master on kmc.leads;
drop trigger if exists companies_to_customer_master on kmc.companies;
drop trigger if exists customer_master_merge_company on kmc.customer_master;
drop function if exists public.kmc_sheet_push(text, jsonb, text), public.kmc_sheet_pull(text, timestamptz, int, boolean),
  public.kmc_sheet_push_exclusions(text, jsonb), public.kmc_sheet_companies(text), kmc.ad_audience_hashes(text),
  kmc.customer_master_from_lead(), kmc.customer_master_from_company(), kmc.customer_master_merge_company(),
  kmc.master_upsert_company(kmc.companies), kmc.sheet_token_ok(text), kmc.company_category_label(text), kmc.kavix_stage_label(text),
  kmc.segment_label(text), kmc.region_of(text), kmc.phone_type(text), kmc.next_ma_kh();
drop table if exists kmc.customer_master_log, kmc.customer_master, kmc.customer_exclusions, kmc.sheet_sync_tokens;
drop sequence if exists kmc.customer_ma_kh_seq;
drop function if exists kmc.norm_phone(text);
