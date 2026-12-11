-- Gỡ 0037 (điểm chất lượng + hạng). Không mất data khách: chỉ bỏ 3 cột tính toán, trigger và hàm.
drop trigger if exists customer_master_quality on kmc.customer_master;
drop trigger if exists customer_exclusions_quality on kmc.customer_exclusions;
drop function if exists public.kmc_sheet_quality(text);
drop function if exists kmc.customer_quality_refresh();
drop function if exists kmc.customer_exclusions_quality_trg();
drop function if exists kmc.customer_master_quality_trg();
drop function if exists kmc.customer_quality(kmc.customer_master, boolean);
-- kmc_sheet_pull: chạy lại bản trong 0035 (không trả quality_*) trước khi bỏ cột.
drop index if exists kmc.customer_master_quality_idx;
alter table kmc.customer_master drop column if exists quality_score, drop column if exists quality_tier, drop column if exists quality_reason;
delete from kmc_meta.migrations where name = '0037_customer_quality_score.sql';
