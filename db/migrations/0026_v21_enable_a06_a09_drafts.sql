-- 0026 KMC V2.1: bật A06 (nội dung đa kênh) và A09 (phương án tư vấn lead) ở chế độ CHỈ SOẠN NHÁP, model rẻ, trần nhỏ.
-- Không cấp quyền đăng mạng xã hội hay gửi khách. Đảo ngược: db/rollback/0026_down.sql
with old as (
  update kmc.agent_configs c set is_current = false where c.is_current and c.agent_id in ('A06','A09') and not c.enabled returning c.*
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  greatest(max_tokens, 2500), 15000, true, true, 'migration:0026', 'cheap', 'cheap', greatest(max_input_tokens, 6000), 2, 0, cache_ttl_hours, false
from old;
