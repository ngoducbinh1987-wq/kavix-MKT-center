-- 0029 KMC V2.3: hồ sơ năng lực chuyên sâu (src/agents/configs.ts: ROLE_EXPERTISE, INDUSTRY_BASICS) làm system prompt dài thêm ~250–700 token.
-- Chức danh đang có trần ngữ cảnh 4.000 token (A03, A05, A07, A08) nâng lên 6.000 để không phải cắt dữ liệu đầu vào. Không đổi model, trần chi, quyền.
-- Bảng cấu hình có phiên bản: thêm phiên bản mới, không sửa bản cũ. Đảo ngược: db/rollback/0029_down.sql
with old as (
  update kmc.agent_configs c set is_current = false where c.is_current and c.agent_id in ('A03','A05','A07','A08') and c.max_input_tokens < 6000 returning c.*
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, true, 'migration:0029', start_tier, max_tier, 6000, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed
from old;
