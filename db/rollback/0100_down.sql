-- Rollback 0100 — KMC V4.3 Creative Studio. Chạy SAU KHI sao lưu (scripts backup). Không đụng dữ liệu 0070 (tư liệu video).
-- Ảnh/tài liệu thiết kế tạo trong Creative Studio sẽ mất khi xóa bảng: xuất trước nếu cần (kmc.creative_blobs, creative_versions).
begin;
-- Kho Storage 'kmc-creative' được GIỮ NGUYÊN (không xóa ảnh); xóa thủ công trên Supabase nếu thật sự cần.
drop trigger if exists media_assets_review_guard on kmc.media_assets;
drop trigger if exists media_assets_no_delete on kmc.media_assets;
drop function if exists kmc.media_review_guard();
drop function if exists kmc.media_no_delete();
drop function if exists kmc.creative_claim_job(text,int,text[]);
drop function if exists kmc.creative_seed(uuid);
alter table kmc.media_assets drop constraint if exists media_assets_creative_doc_fk;
drop table if exists kmc.creative_playbook, kmc.creative_feedback, kmc.creative_asset_links, kmc.creative_jobs, kmc.creative_brand_versions,
  kmc.product_references, kmc.creative_reviews, kmc.creative_versions, kmc.creative_docs, kmc.creative_briefs, kmc.creative_blobs cascade;
drop function if exists kmc.creative_review_guard();
drop function if exists kmc.creative_version_guard();
-- Tư liệu do Creative Studio tạo (source creative/ai, storage db) không còn byte → lưu trữ, rồi khôi phục ràng buộc cũ.
update kmc.media_assets set status = 'archived' where source in ('creative','ai') or storage = 'db';
update kmc.media_assets set source = 'upload' where source in ('creative','ai');
update kmc.media_assets set storage = 'repo' where storage = 'db';
alter table kmc.media_assets drop constraint if exists media_assets_source_check;
alter table kmc.media_assets add constraint media_assets_source_check check (source in ('upload','drive','repo','brand_asset','tts','render'));
alter table kmc.media_assets drop constraint if exists media_assets_storage_check;
alter table kmc.media_assets add constraint media_assets_storage_check check (storage in ('vps','supabase','repo'));
drop index if exists kmc.media_assets_category_idx;
drop index if exists kmc.media_assets_phash_idx;
alter table kmc.media_assets
  drop column if exists category, drop column if exists origin, drop column if exists description, drop column if exists brand,
  drop column if exists campaign_id, drop column if exists audience, drop column if exists keywords, drop column if exists style_id,
  drop column if exists concept_id, drop column if exists template_id, drop column if exists provider, drop column if exists model,
  drop column if exists skill_versions, drop column if exists prompt_version, drop column if exists review_status, drop column if exists gpt_score,
  drop column if exists phash, drop column if exists parent_asset_id, drop column if exists original_asset_id, drop column if exists creative_doc_id,
  drop column if exists usage_count, drop column if exists last_used_at, drop column if exists performance, drop column if exists search_text;
-- A13/A14: tắt (không xóa lịch sử cấu hình). Ràng buộc mã agent giữ nguyên để không vỡ dòng đã có.
update kmc.agent_configs set enabled = false where agent_id in ('A13','A14');
delete from kmc.skills_registry where skill_id in ('creative-canvas-design','creative-commercial','creative-image-processing','creative-image-gen','kavix-brand-design','kavix-product-fidelity');
delete from kmc.org_settings where key = 'creative_studio';
insert into kmc.audit_logs (org_id, actor, action, target_type, detail)
select o.id, 'system:migration', 'migration.rollback', 'migration', jsonb_build_object('file', '0100_down.sql') from kmc.organizations o;
commit;
