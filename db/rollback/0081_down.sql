-- Rollback 0081: đưa 2 loại mới về 'nha_thau' rồi khôi phục ràng buộc cũ. Sao lưu trước khi chạy:
--   create table kmc_meta.backup_leads_segment_0081 as select id, segment from kmc.leads where segment in ('nha_thau_pccc','nha_thau_me');
drop index if exists kmc.leads_score_idx;
update kmc.leads set segment = 'nha_thau' where segment in ('nha_thau_pccc','nha_thau_me');
alter table kmc.leads drop constraint leads_segment_check;
alter table kmc.leads add constraint leads_segment_check check (segment in ('nha_thau','dai_ly','npp','chu_dau_tu','tu_van','khac'));
