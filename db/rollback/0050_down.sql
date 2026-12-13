-- Quay lại cách cũ (gửi lại toàn bộ khi data đổi). Mã nguồn cũ không dùng bảng này.
drop table if exists kmc.ad_audience_synced;
update kmc.org_settings set value = value::jsonb #- '{audiences,sync,full_at}' #- '{audiences,sync,last}', updated_at = now() where key = 'meta_messages_plan';
delete from kmc_meta.migrations where name = '0050_ads_audience_delta_sync.sql';
