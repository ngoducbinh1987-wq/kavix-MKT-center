-- Rollback 0071: trả acting_roles về như trước 15/12/2026 (chỉ CEO kiêm Sales), giữ các vai trò khác nếu CEO đã tự đổi sang người khác.
update kmc.org_settings
   set value = (value - 'admin' - 'marketing' - 'technical')
               || coalesce(jsonb_strip_nulls(jsonb_build_object(
                    'admin', nullif(value->>'admin', 'ceo'),
                    'marketing', nullif(value->>'marketing', 'ceo'),
                    'technical', nullif(value->>'technical', 'ceo'))), '{}'::jsonb)
 where key = 'acting_roles';
delete from kmc_meta.migrations where name = '0071_acting_roles_ceo.sql';
