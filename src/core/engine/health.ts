/* KMC V2 — Giám sát sức khỏe + tự phục hồi có giới hạn (code, không gọi AI).
   Tự sửa: lease hết hạn mà còn "running" (gọi lại reaper); việc lỗi tạm thời (timeout, 429, 5xx, mạng) → chạy lại tối đa 2 lần/việc.
   Không tự sửa được → sự kiện health_issue cần CEO (báo theo ngoại lệ). */
import type { PoolClient } from "pg";

export const HEALTH_RULE_VERSION = "health-v1-2026-12-07";
export const MAX_RECOVERIES = 2;
const TRANSIENT = "(timeout|timed out|etimedout|econnreset|econnrefused|socket hang up|fetch failed|429|rate.?limit|overloaded|http 5\\d\\d|\\b50[234]\\b|temporar)";

export interface HealthIssue { check: string; key: string; text: string; fixed: number; needs_ceo: boolean }

export async function checkHealth(c: PoolClient, now: Date): Promise<HealthIssue[]> {
  const out: HealthIssue[] = [];
  const day = new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

  // 1. Vòng tự chủ bị gián đoạn (tick/cron ngừng): khoảng cách giữa 2 lượt engine > 60 phút.
  const last = (await c.query("select max(started_at) t from kmc.engine_runs where started_at < $1", [now])).rows[0].t as Date | null;
  if (last) {
    const gap = Math.round((now.getTime() - new Date(last).getTime()) / 60_000);
    if (gap > 60) out.push({ check: "engine_gap", key: `health:engine_gap:${day}`, text: `Vòng tự chủ ngừng ${gap} phút (cron/tick gián đoạn), nay đã chạy lại`, fixed: 1, needs_ceo: gap > 360 });
  }

  // 2. Việc "running" mà lease đã hết > 30 phút: reaper chưa chạy → gọi lại.
  const stale = Number((await c.query("select count(*) n from kmc.tasks where status = 'running' and lease_expires_at < now() - interval '30 minutes'")).rows[0].n);
  if (stale > 0) {
    const fixed = Number((await c.query("select kmc.reap_expired_leases() n")).rows[0].n ?? 0);
    out.push({ check: "stale_lease", key: `health:stale_lease:${day}`, text: `${stale} việc kẹt ở trạng thái đang chạy; đã trả lại hàng đợi ${fixed}`, fixed, needs_ceo: fixed < stale });
  }

  // 3. Việc lỗi tạm thời trong 24h → chạy lại (tối đa MAX_RECOVERIES lần/việc, giãn cách 10/20 phút).
  const retry = await c.query(
    `update kmc.tasks set status = 'queued', recoveries = recoveries + 1, attempts = greatest(0, max_attempts - 1),
            next_run_at = now() + make_interval(mins => 10 * (recoveries + 1)), lease_owner = null, lease_expires_at = null
      where status = 'failed' and finished_at > now() - interval '24 hours' and recoveries < $1 and cancel_requested is not true
        and last_error ~* $2 returning id`, [MAX_RECOVERIES, TRANSIENT]);
  // Các bước phía sau đã bị chặn vì việc này lỗi → trả lại hàng đợi theo.
  for (const r of retry.rows)
    await c.query(`with recursive down(id) as (select task_id from kmc.task_dependencies where depends_on_id = $1
        union select x.task_id from kmc.task_dependencies x join down on x.depends_on_id = down.id)
      update kmc.tasks set status = 'queued', last_error = null where id in (select id from down) and status = 'blocked'`, [r.id]);
  if (retry.rowCount) out.push({ check: "transient_retry", key: `health:transient_retry:${day}:${now.toISOString().slice(11, 13)}`, text: `${retry.rowCount} việc lỗi tạm thời (mạng/AI quá tải) → tự chạy lại`, fixed: retry.rowCount, needs_ceo: false });
  const exhausted = Number((await c.query(`select count(*) n from kmc.tasks where status = 'failed' and finished_at > now() - interval '24 hours' and recoveries >= $1 and last_error ~* $2`, [MAX_RECOVERIES, TRANSIENT])).rows[0].n);
  if (exhausted > 0) out.push({ check: "retry_exhausted", key: `health:retry_exhausted:${day}`, text: `${exhausted} việc vẫn lỗi sau ${MAX_RECOVERIES} lần tự chạy lại — cần kiểm tra kết nối/nhà cung cấp`, fixed: 0, needs_ceo: true });

  // 4. Việc chờ trong hàng đợi quá 2 giờ (worker không lấy được).
  const waiting = Number((await c.query("select count(*) n from kmc.tasks where status = 'queued' and coalesce(next_run_at, created_at) < now() - interval '2 hours'")).rows[0].n);
  if (waiting > 0) out.push({ check: "queue_stuck", key: `health:queue_stuck:${day}`, text: `${waiting} việc chờ trong hàng đợi quá 2 giờ`, fixed: 0, needs_ceo: waiting >= 3 });

  // 5. Dead letter mới (việc/outbox/webhook bỏ cuộc).
  const dl = (await c.query("select count(*)::int n, string_agg(distinct source_type, ', ') src from kmc.dead_letters where created_at > now() - interval '24 hours' and replayed_at is null")).rows[0];
  if (dl.n > 0) out.push({ check: "dead_letter", key: `health:dead_letter:${day}`, text: `${dl.n} mục thất bại hẳn trong 24h (${dl.src}) — xem Cài đặt → Hàng lỗi để chạy lại`, fixed: 0, needs_ceo: true });

  // 6. Tỉ lệ lỗi gọi AI 24h > 20% (ít nhất 5 lần gọi thật). 'tokens_not_reported' = lượt gói Max chạy xong nhưng không báo token, KHÔNG phải lỗi
  //    (dòng cũ trước 15/12/2026; sổ append-only nên không sửa dữ liệu). Báo nhầm thật: "Lỗi gọi AI 24/72" ngày 15/12/2026.
  const ai = (await c.query(`select count(*) filter (where mode not in ('cache_hit','blocked'))::int n,
                                    count(*) filter (where error_code is not null and error_code <> 'tokens_not_reported' and mode <> 'blocked')::int bad
                               from kmc.llm_calls where created_at > now() - interval '24 hours'`)).rows[0];
  if (ai.n >= 5 && ai.bad / ai.n > 0.2) out.push({ check: "ai_errors", key: `health:ai_errors:${day}`, text: `Lỗi gọi AI ${ai.bad}/${ai.n} lần trong 24h (> 20%)`, fixed: 0, needs_ceo: true });

  // 7. Tích hợp đang bật mà báo lỗi.
  for (const r of (await c.query("select provider, last_error from kmc.integrations where health = 'error' and mode <> 'disabled'")).rows)
    out.push({ check: "integration", key: `health:integration:${r.provider}:${day}`, text: `Kết nối ${r.provider} lỗi: ${String(r.last_error ?? "").slice(0, 160)}`, fixed: 0, needs_ceo: true });

  return out;
}
