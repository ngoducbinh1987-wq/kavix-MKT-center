-- 0013: tăng trần token đầu ra (bài tiếng Việt 800–1200 từ trong JSON cần ~4–5k token; trần cũ 2500/800 làm cắt kết quả).
-- Phiên bản cấu hình mới cho Agent đang ở trần thấp hơn mức mới; chạy lại không tạo thêm phiên bản.
with target(agent_id, tok) as (values ('A04',6000),('A01',2000),('A03',2000),('A10',2000),('A02',3000),('A05',1500),('A06',1500),('A07',1500),('A08',1500),('A09',1500)),
old as (
  update kmc.agent_configs c set is_current = false from target t
   where c.is_current and c.agent_id = t.agent_id and c.max_tokens < t.tok
  returning c.*, t.tok
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  tok, daily_cap_vnd, enabled, true, 'migration:0013', start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed
from old;
