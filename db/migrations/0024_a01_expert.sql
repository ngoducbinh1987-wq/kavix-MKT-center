-- 0024 (CEO 07/12/2026): A01 trả lời CEO bằng kiến thức chuyên gia marketing ngành cáp → cho A01 dùng model mạnh khi trả lời CEO
-- (việc thường ngày vẫn bắt đầu ở model rẻ), đủ chỗ cho kiến thức chuyên gia + số liệu. KHÔNG đổi ngân sách ngày (30.000 đ).
with old as (
  update kmc.agent_configs c set is_current = false
   where c.is_current and c.agent_id = 'A01' and (c.max_tier <> 'strong' or c.max_tokens < 3500 or c.max_input_tokens < 20000)
  returning c.*
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  greatest(max_tokens, 3500), daily_cap_vnd, enabled, true, 'migration:0024', start_tier, 'strong', greatest(max_input_tokens, 20000), greatest(max_llm_calls, 2), max_escalations, cache_ttl_hours, batch_allowed
from old;
