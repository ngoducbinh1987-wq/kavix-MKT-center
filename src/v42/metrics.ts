/* KMC V4.2 — số đo baseline/candidate tái lập được (chỉ đọc, SQL, 0 đ). Dùng cho docs/v42/BASELINE.md, tab "Năng lực AI" (P1) và nghiệm thu.
   Mọi chỉ số trả kèm cỡ mẫu N và cửa sổ đo; thiếu dữ liệu → null (không thay bằng 0). */
import type { PoolClient } from "pg";
import { jobStats, type CallRow, type JobStat } from "./failures";

export async function aiCallBaseline(c: PoolClient, from: string, to: string): Promise<{ from: string; to: string; jobs: JobStat[]; totals: { calls: number; model_failures: number; infra_failures: number; blocked: number; job_failed: number | null } }> {
  const rows = (await c.query(
    `select agent_id, purpose, error_code, mode, latency_ms, cost_vnd, task_id from kmc.llm_calls where created_at >= $1::timestamptz and created_at < $2::timestamptz`, [from, to])).rows as CallRow[];
  const jobs = jobStats(rows);
  // Lỗi ở cấp VIỆC: lượt lỗi model không có lượt thành công cùng việc + mục đích sau đó (lỗi tự phục hồi không tính là việc hỏng).
  const jf = (await c.query(
    `select count(*)::int n from kmc.llm_calls e
      where e.created_at >= $1::timestamptz and e.created_at < $2::timestamptz and e.mode not in ('cache_hit','blocked')
        and e.error_code is not null and e.error_code <> 'tokens_not_reported' and e.error_code not like 'BUDGET%'
        and not exists (select 1 from kmc.llm_calls l where e.task_id is not null and l.task_id = e.task_id and l.purpose = e.purpose and l.error_code is null and l.created_at > e.created_at)`, [from, to])).rows[0].n as number;
  const sum = (k: "calls" | "model_failures" | "infra_failures" | "blocked") => jobs.reduce((a, j) => a + j[k], 0);
  return { from, to, jobs, totals: { calls: sum("calls"), model_failures: sum("model_failures"), infra_failures: sum("infra_failures"), blocked: sum("blocked"), job_failed: jf } };
}

export interface WebContentStat { status: string; n: number; avg_versions: number | null; p90_versions: number | null; qa_checks: number; qa_pass: number; first_pass: number; first_n: number }
/** Bài web theo trạng thái trong cửa sổ: số phiên bản (lần sửa), QA pass lần đầu. */
export async function webContentBaseline(c: PoolClient, from: string, to: string): Promise<WebContentStat[]> {
  return (await c.query(
    `with q as (select v.content_item_id cid, qc.verdict, qc.reviewed_at from kmc.qa_checks qc join kmc.content_versions v on v.id = qc.artifact_ref),
     w as (select ci.status, (select count(*) from kmc.content_versions v where v.content_item_id = ci.id)::int versions,
                  (select count(*) from q where q.cid = ci.id)::int qa_n, (select count(*) filter (where verdict = 'pass') from q where q.cid = ci.id)::int qa_pass,
                  (select verdict from q where q.cid = ci.id order by reviewed_at limit 1) first_verdict
             from kmc.content_items ci where ci.channel = 'website' and ci.created_at >= $1::timestamptz and ci.created_at < $2::timestamptz)
     select coalesce(status, 'TONG') status, count(*)::int n, round(avg(versions), 1)::float avg_versions,
            percentile_cont(0.9) within group (order by versions)::float p90_versions, sum(qa_n)::int qa_checks, sum(qa_pass)::int qa_pass,
            (count(*) filter (where first_verdict = 'pass'))::int first_pass, (count(*) filter (where first_verdict is not null))::int first_n
       from w group by rollup(status) order by n desc`, [from, to])).rows;
}

/** Điểm thi A01 theo đợt (artifacts exam_score): trung bình, số câu, số câu có lỗi nghiêm trọng theo từng thí sinh. */
export async function examBaseline(c: PoolClient, batch: string): Promise<{ who: string; n: number; avg: number | null; critical_cases: number; by_criterion: Record<string, number> }[]> {
  const rows = (await c.query(
    `select r->>'who' who, (r->>'total')::numeric total, r->'scores' scores,
            (jsonb_array_length(coalesce(r->'judge_critical','[]')) + jsonb_array_length(coalesce(r->'code_critical','[]'))) crit
       from kmc.artifacts a, jsonb_array_elements(a.body->'results') r where a.kind = 'exam_score' and a.body->>'batch' = $1`, [batch])).rows;
  const by = new Map<string, { n: number; sum: number; scored: number; crit: number; crit2: Record<string, number> }>();
  for (const r of rows) {
    const g = by.get(r.who) ?? { n: 0, sum: 0, scored: 0, crit: 0, crit2: {} };
    g.n++;
    if (r.total !== null) { g.sum += Number(r.total); g.scored++; }
    if (Number(r.crit) > 0) g.crit++;
    for (const [k, v] of Object.entries((r.scores ?? {}) as Record<string, number>)) g.crit2[k] = (g.crit2[k] ?? 0) + Number(v);
    by.set(r.who, g);
  }
  return [...by.entries()].map(([who, g]) => ({ who, n: g.n, avg: g.scored ? Math.round((g.sum / g.scored) * 10) / 10 : null, critical_cases: g.crit,
    by_criterion: Object.fromEntries(Object.entries(g.crit2).map(([k, v]) => [k, Math.round((v / Math.max(1, g.scored)) * 10) / 10])) }));
}
