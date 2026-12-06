-- 0010: nguyên tắc "chủ động đề xuất" cho cả 10 Agent (CEO yêu cầu 06/12/2026).
-- Cấu hình Agent là bản ghi bất biến theo phiên bản: tạo phiên bản mới, bản cũ is_current = false.
-- Chỉ áp cho bản hiện hành chưa có nguyên tắc này (chạy lại không tạo thêm phiên bản). DB trống (test) => không làm gì;
-- khi seed, src/agents/configs.ts (BASE) đã có sẵn câu này.

with old as (
  update kmc.agent_configs set is_current = false
   where is_current and position('Chủ động:' in system_prompt) = 0 and position('không chi tiền.' in system_prompt) > 0
  returning *
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission,
  replace(system_prompt, 'không chi tiền.', 'không chi tiền.' || chr(10) ||
    'Chủ động: thiếu đầu vào thì trước hết tự tìm trong dữ liệu hệ thống (Search Console, Kho kiến thức, claim đã duyệt, danh mục trang, tỉnh mục tiêu, CRM) để làm tiếp. Vẫn thiếu thì làm phần làm được và đưa 2–3 phương án cụ thể (việc gì, ai làm, link) để CEO chọn. Không bao giờ chỉ trả lời "không làm được" hay điền giá trị giữ chỗ. Chỉ dừng ở ranh giới an toàn ở trên, và khi dừng luôn nêu cách gỡ.'),
  'v2-2026-12-06-chu-dong', model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, true, 'migration:0010', start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed
from old;
