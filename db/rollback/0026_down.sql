-- Đảo ngược 0026: thêm phiên bản mới TẮT A06/A09 (bảng cấu hình có phiên bản, không sửa/xóa bản cũ).
begin;
with cur as (
  update kmc.agent_configs c set is_current = false where c.is_current and c.agent_id in ('A06','A09') and c.created_by = 'migration:0026' returning c.*
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, false, true, 'rollback:0026', start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed
from cur;
delete from kmc_meta.migrations where name = '0026_v21_enable_a06_a09_drafts.sql';
commit;
