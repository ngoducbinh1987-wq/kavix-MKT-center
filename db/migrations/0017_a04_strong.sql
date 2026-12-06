-- 0017: A04 viết bài bằng model mạnh ngay từ đầu (CEO 06/12/2026: "Bài viết chung chung", "Viết bài cho nó tốt vào").
-- Vẫn nằm trong hạn mức đã duyệt (A04/ngày, phòng/ngày, tháng). Chạy lại không tạo thêm phiên bản.
with old as (
  update kmc.agent_configs c set is_current = false
   where c.is_current and c.agent_id = 'A04' and c.start_tier = 'cheap'
  returning c.*
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, true, 'migration:0017', 'strong', 'strong', max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed
from old;
