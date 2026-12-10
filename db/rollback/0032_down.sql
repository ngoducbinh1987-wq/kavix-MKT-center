alter table kmc.leads drop column if exists gads_conversion;
delete from kmc_meta.migrations where name = '0032_v31_gads_conversions.sql';
