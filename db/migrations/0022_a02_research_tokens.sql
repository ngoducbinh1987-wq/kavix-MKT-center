-- 0022: bước nghiên cứu bài (A02) chạm trần 7.000 token đầu ra ngay lần chạy thật đầu tiên (07/12/2026) → 12.000. Không đổi ngân sách.
with old as (
  update kmc.agent_configs c set is_current = false where c.is_current and c.agent_id = 'A02' and c.max_tokens < 12000 returning c.*
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  12000, daily_cap_vnd, enabled, true, 'migration:0022', start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed
from old;
