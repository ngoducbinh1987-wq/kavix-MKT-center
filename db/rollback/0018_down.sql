-- Đảo ngược 0018 (KMC 2.0). Chạy trong 1 transaction. Bước 1 tắt engine trước:
--   update kmc.org_settings set value = jsonb_set(value,'{enabled}','false') where key = 'autonomy_engine';
-- Dữ liệu ở bảng mới (goals, events, quotes, samples, lessons, agent_evals, engine_runs) sẽ mất: export trước nếu cần.
begin;
drop table if exists kmc.agent_evals, kmc.lessons, kmc.samples, kmc.quotes, kmc.engine_runs, kmc.events, kmc.goals;

update kmc.leads set stage = 'quoted' where stage in ('sample','negotiating');
alter table kmc.leads drop constraint leads_stage_check;
alter table kmc.leads add constraint leads_stage_check check (stage in ('new','qualifying','qualified','assigned','quoted','won','lost','opted_out'));
alter table kmc.leads drop column lead_score, drop column score_breakdown, drop column product_fit, drop column expected_value_vnd,
  drop column last_activity_at, drop column lost_reason;

update kmc.companies set category = 'khac' where category in ('nha_thau_bms','nha_thau_dien');
alter table kmc.companies drop constraint companies_category_check;
alter table kmc.companies add constraint companies_category_check check (category in
  ('dai_ly_vat_tu_dien','dai_ly_pccc','npp_tinh','nha_thau_pccc','nha_thau_me','doi_thi_cong','tu_van_thiet_ke','khac'));
alter table kmc.companies drop column product_fit, drop column next_action, drop column next_action_at;

drop index if exists kmc.knowledge_docs_domain_idx;
alter table kmc.knowledge_docs drop column domain, drop column verification;
-- doc_type mới (market_note, competitor_note, sales_note, lesson) phải được xóa/đổi trước khi khôi phục ràng buộc cũ
alter table kmc.knowledge_docs drop constraint knowledge_docs_doc_type_check;
alter table kmc.knowledge_docs add constraint knowledge_docs_doc_type_check check (doc_type in
  ('catalogue','datasheet','guideline','policy','price_list','faq','web_snapshot','tech_note','material_note'));

delete from kmc.org_settings where key in ('autonomy_engine');
delete from kmc_meta.migrations where name = '0018_kmc2_engine_crm.sql';
commit;
