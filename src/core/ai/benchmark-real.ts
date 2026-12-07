/* Benchmark THẬT trước/sau KMC 2.0 cho quy trình viết bài (W03), tính từ log kmc.llm_calls + kmc.qa_checks.
   Không dùng mô phỏng. "Trước" = bài tạo trước mốc nâng cấp; "Sau" = bài benchmark (content_type = 'benchmark', chạy lại
   chủ đề cũ bằng model thật, không đăng) và bài tạo sau mốc. Vòng benchmark thử (giữa hai mốc) dùng để tìm lỗi, không tính. */
import type { PoolClient } from "pg";

/** Hết số liệu gốc (trước khi nâng cấp). */
export const BASELINE_END = "2026-12-07T00:20:00Z";
/** Bản code KMC 2.0 hoàn chỉnh (sau vòng benchmark thử 07:50–07:54 ICT phát hiện lỗi QA không hội tụ). */
export const KMC2_CUTOFF = "2026-12-07T01:09:00Z";

export interface BenchGroup { label: string; articles: number; tokens_per_article: number | null; cost_per_article: number | null; failed_call_share: number | null; output_tokens_per_article: number | null; qa_first_pass: number | null; revisions_per_article: number | null; final_pass: number | null }

export async function realBenchmark(c: PoolClient): Promise<{ before: BenchGroup; after: BenchGroup; reduction_tokens: number | null; reduction_cost: number | null }> {
  const rows = (await c.query(`
    with roots as (
      select t.root_id, min(t.created_at) started,
             bool_or(ci.content_type = 'benchmark') bench
        from kmc.tasks t left join kmc.content_items ci on ci.task_id in (select id from kmc.tasks x where x.root_id = t.root_id)
       where t.workflow_id = 'W03' group by t.root_id),
    calls as (
      select t.root_id, sum(l.input_tokens + l.output_tokens) tok, sum(l.output_tokens) outp, sum(l.cost_vnd) vnd,
             count(*) filter (where l.mode not in ('cache_hit','blocked')) n, count(*) filter (where l.quality_ok is false or (l.error_code is not null and l.mode <> 'blocked')) bad
        from kmc.llm_calls l join kmc.tasks t on t.id = l.task_id where t.workflow_id = 'W03' group by t.root_id),
    qa as (
      select t.root_id, count(*) filter (where t.step_key = 'revise' and t.status = 'succeeded') revs,
             bool_or(t.step_key = 'qa' and t.qa_rounds = 0 and t.status = 'succeeded' and t.output_json->>'summary' like 'QA PASS%') first_pass,
             bool_or(t.step_key = 'approval' and t.status = 'succeeded') done
        from kmc.tasks t where t.workflow_id = 'W03' group by t.root_id)
    select r.root_id, (r.started >= $1::timestamptz) as after, coalesce(c.tok,0)::float tok, coalesce(c.outp,0)::float outp, coalesce(c.vnd,0)::float vnd,
           coalesce(c.n,0)::int n, coalesce(c.bad,0)::int bad, q.revs::int revs, coalesce(q.first_pass,false) first_pass, coalesce(q.done,false) done
      from roots r left join calls c using (root_id) left join qa q using (root_id)
     where coalesce(c.n,0) > 0 and (r.started >= $1::timestamptz or (r.started < $2::timestamptz and not coalesce(r.bench,false)))`, [KMC2_CUTOFF, BASELINE_END])).rows as { after: boolean; tok: number; outp: number; vnd: number; n: number; bad: number; revs: number; first_pass: boolean; done: boolean }[];
  const agg = (label: string, xs: typeof rows): BenchGroup => {
    const k = xs.length;
    const sum = (f: (x: (typeof rows)[number]) => number) => xs.reduce((s, x) => s + f(x), 0);
    return {
      label, articles: k,
      tokens_per_article: k ? Math.round(sum((x) => x.tok) / k) : null,
      output_tokens_per_article: k ? Math.round(sum((x) => x.outp) / k) : null,
      cost_per_article: k ? Math.round(sum((x) => x.vnd) / k) : null,
      failed_call_share: sum((x) => x.n) ? sum((x) => x.bad) / sum((x) => x.n) : null,
      qa_first_pass: k ? xs.filter((x) => x.first_pass).length / k : null,
      revisions_per_article: k ? sum((x) => x.revs) / k : null,
      final_pass: k ? xs.filter((x) => x.done).length / k : null,
    };
  };
  const before = agg("Trước KMC 2.0", rows.filter((r) => !r.after));
  const after = agg("Sau KMC 2.0", rows.filter((r) => r.after));
  const red = (a: number | null, b: number | null) => (a && b != null ? 1 - b / a : null);
  return { before, after, reduction_tokens: red(before.tokens_per_article, after.tokens_per_article), reduction_cost: red(before.cost_per_article, after.cost_per_article) };
}
