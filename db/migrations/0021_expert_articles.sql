-- 0021: bài viết trình độ chuyên gia (CEO 07/12/2026). Chỉ tăng độ dài đầu vào/đầu ra và cho A02 dùng model mạnh ở bước nghiên cứu bài;
-- KHÔNG đổi ngân sách. Chạy lại không tạo thêm phiên bản.
with target(agent_id, out_tok, in_tok, top) as (values ('A02', 7000, 8000, 'strong'), ('A04', 14000, 24000, 'strong'), ('A10', 4000, 24000, 'strong')),
old as (
  update kmc.agent_configs c set is_current = false from target t
   where c.is_current and c.agent_id = t.agent_id and (c.max_tokens < t.out_tok or c.max_input_tokens < t.in_tok or c.max_tier <> t.top)
  returning c.*, t.out_tok, t.in_tok, t.top
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  greatest(max_tokens, out_tok), daily_cap_vnd, enabled, true, 'migration:0021', start_tier, top, greatest(max_input_tokens, in_tok), max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed
from old;
