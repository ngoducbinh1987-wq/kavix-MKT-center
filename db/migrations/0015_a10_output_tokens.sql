-- 0015: QA (A10) liệt kê lỗi theo từng câu của bài dài → 2000 token vẫn bị cắt (OUTPUT_TRUNCATED 06/12). Nâng lên 4000.
-- Chạy lại không tạo thêm phiên bản.
with target(agent_id, tok) as (values ('A10',4000)),
old as (
  update kmc.agent_configs c set is_current = false from target t
   where c.is_current and c.agent_id = t.agent_id and c.max_tokens < t.tok
  returning c.*, t.tok
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  tok, daily_cap_vnd, enabled, true, 'migration:0015', start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed
from old;
