-- Gỡ 0038: dùng lại kmc.ad_audience_hashes như trong 0035 (không lọc "AI đoán").
create or replace function kmc.ad_audience_hashes(p_key text) returns setof text
language sql stable set search_path = kmc, public as $$
  select encode(sha256(convert_to('84' || substr(m.phone, 2), 'UTF8')), 'hex')
  from kmc.customer_master m
  where p_key = 'seed' and m.fb_use = 'Có' and m.phone ~ '^0[35789][0-9]{8}$' and coalesce(m.potential, '') <> 'D - Loại'
    and m.customer_group in ('Nhà thầu / thương mại PCCC', 'Nhà thầu M&E / Cơ điện', 'Nhà thầu ELV / IT', 'Đại lý / thương mại vật tư')
    and not exists (select 1 from kmc.customer_exclusions e where e.phone = m.phone)
  union
  select encode(sha256(convert_to('84' || substr(e.phone, 2), 'UTF8')), 'hex')
  from kmc.customer_exclusions e
  where p_key = 'exclude' and e.phone ~ '^0[35789][0-9]{8}$'
  order by 1
$$;
delete from kmc_meta.migrations where name = '0038_ai_guess_not_in_ads.sql';
