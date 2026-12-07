-- Đảo ngược 0029: phiên bản mới trả trần ngữ cảnh 4.000 cho A03, A05, A07, A08.
begin;
with cur as (
  update kmc.agent_configs c set is_current = false where c.is_current and c.agent_id in ('A03','A05','A07','A08') and c.created_by = 'migration:0029' returning c.*
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, true, 'rollback:0029', start_tier, max_tier, 4000, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed
from cur;
delete from kmc_meta.migrations where name = '0029_v23_expertise_context.sql';
commit;
