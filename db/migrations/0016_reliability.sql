-- 0016: độ ổn định (CEO 06/12/2026: "rà soát lại hết các AI"). Chạy lại không tạo thêm phiên bản cấu hình.
-- 1) Giữ chỗ chi phí của lô Batch API đang chờ kết quả (có thể tới 24 giờ) KHÔNG phải "chi phí không rõ":
--    trước đây quá 30 phút là bị gắn 'unknown' và khóa toàn bộ lệnh gọi AI.
create or replace function kmc.flag_stale_reservations(p_minutes int default 30) returns int
language plpgsql security definer set search_path = kmc, pg_temp as $$
declare n int;
begin
  update kmc.cost_reservations r set status = 'unknown'
   where r.status = 'reserved' and r.created_at < now() - make_interval(mins => p_minutes)
     and not exists (select 1 from kmc.llm_batches b where b.reservation_id = r.id and b.status = 'submitted'
                       and b.external_id is not null and b.created_at > now() - interval '26 hours');
  get diagnostics n = row_count;
  return n;
end $$;

-- 2) A10 (QA): 2000 token đầu ra không đủ cho danh sách lỗi tiếng Việt → cắt giữa chừng. A10/A04 đọc nguyên bài khi QA/sửa
--    (trần đầu vào cũ có thể cắt bài trước khi gửi model).
with target(agent_id, out_tok, in_tok) as (values ('A10', 4000, 10000), ('A04', 6000, 10000)),
old as (
  update kmc.agent_configs c set is_current = false from target t
   where c.is_current and c.agent_id = t.agent_id and (c.max_tokens < t.out_tok or c.max_input_tokens < t.in_tok)
  returning c.*, t.out_tok, t.in_tok
)
insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  max_tokens, daily_cap_vnd, enabled, is_current, created_by, start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
select org_id, agent_id, version + 1, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools,
  greatest(max_tokens, out_tok), daily_cap_vnd, enabled, true, 'migration:0016', start_tier, max_tier, greatest(max_input_tokens, in_tok), max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed
from old;
