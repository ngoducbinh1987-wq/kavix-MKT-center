/* KMC V3 — Chất lượng & hiệu quả: QA, tiền lãng phí, chi phí trên mỗi kết quả, bộ nhớ dùng chung. */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { unitCosts } from "@/v3/ceo";
import { fmtVnd, fmtDateTime } from "@/lib/util";
import { PageHead, Empty } from "@/components/ui";

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "N/A");
export default async function QualityPage() {
  const u = await requirePage("ops.read");
  const d = await db(u, async (c) => {
    const q = async (s: string) => (await c.query(s)).rows;
    return {
      u: await unitCosts(c, 30),
      qa: (await q("select count(*)::int n, count(*) filter (where output_json->>'summary' like 'QA PASS%')::int ok from kmc.tasks where step_key = 'qa' and qa_rounds = 0 and status = 'succeeded' and created_at > now() - interval '30 days'"))[0] as { n: number; ok: number },
      ai: (await q("select count(*) filter (where mode not in ('cache_hit','blocked'))::int n, count(*) filter (where error_code is not null and error_code <> 'tokens_not_reported' and mode <> 'blocked')::int bad, count(*) filter (where mode = 'cache_hit')::int hit from kmc.llm_calls where created_at > now() - interval '7 days'"))[0] as { n: number; bad: number; hit: number },
      err: await q("select purpose, split_part(error_code, ':', 1) code, count(*)::int n, sum(cost_vnd)::float v, max(created_at) t from kmc.llm_calls where error_code is not null and error_code <> 'tokens_not_reported' and created_at > now() - interval '30 days' group by 1,2 order by 4 desc limit 12"),
      rules: await q("select f->>'rule' rule, count(*)::int n from kmc.qa_checks k cross join lateral jsonb_array_elements(case when jsonb_typeof(to_jsonb(k)->'findings') = 'array' then to_jsonb(k)->'findings' else '[]'::jsonb end) f where f->>'severity' = 'fail' group by 1 order by 2 desc limit 10"),
      mem: (await q("select count(*)::int n, coalesce(sum(reuse_count),0)::int used, count(*) filter (where verification = 'verified')::int ok from kmc.shared_findings where expires_at > now()"))[0] as { n: number; used: number; ok: number },
      conflicts: (await q("select count(*)::int n from kmc.spec_conflicts where status = 'open'"))[0].n as number,
    };
  });
  const x = d.u;
  return (
    <>
      <PageHead title="Chất lượng & hiệu quả" sub="30 ngày gần nhất, đếm từ sổ chi phí và nhật ký thật." />
      <section className="card"><h2>Tiền AI đi đâu</h2>
        <div className="kpis">
          <div><b>{fmtVnd(x.total)}</b><span>tổng chi</span></div><div><b>{fmtVnd(x.productive)}</b><span>ra việc kinh doanh ({pct(x.productive, x.total)})</span></div>
          <div><b>{fmtVnd(x.waste)}</b><span>lượt gọi lỗi ({pct(x.waste, x.total)})</span></div><div><b>{fmtVnd(x.evals)}</b><span>tự kiểm tra ({pct(x.evals, x.total)})</span></div>
        </div></section>
      <section className="card"><h2>Chi phí trên mỗi kết quả</h2>
        <div className="table-wrap"><table><thead><tr><th>Kết quả</th><th className="num">Số lượng</th><th className="num">Chi phí mỗi đơn vị</th></tr></thead><tbody>
          {([["Lead đủ điều kiện", x.counts.qualified, x.per_qualified_lead], ["Bài đã đăng (đạt QA)", x.counts.articles, x.per_article], ["Hồ sơ doanh nghiệp có nguồn", x.counts.companies, x.per_company], ["Doanh nghiệp đã xác minh", x.counts.verified, x.per_verified], ["Việc hoàn thành", x.counts.tasks, x.per_task]] as [string, number, number | null][]).map(([l, n, v]) => <tr key={l}><td>{l}</td><td className="num">{n}</td><td className="num">{v === null ? "N/A" : fmtVnd(v)}</td></tr>)}
        </tbody></table></div></section>
      <div className="grid two">
        <section className="card"><h2>Chất lượng</h2><dl className="kv">
          <dt>Đạt QA lần đầu</dt><dd>{pct(d.qa.ok, d.qa.n)} ({d.qa.ok}/{d.qa.n}) — mục tiêu 90%</dd>
          <dt>Lỗi gọi AI, 7 ngày</dt><dd>{pct(d.ai.bad, d.ai.n)} ({d.ai.bad}/{d.ai.n}) — mục tiêu dưới 5%</dd>
          <dt>Dùng lại kết quả cũ</dt><dd>{d.ai.hit} lượt không tốn tiền</dd>
          <dt>Bộ nhớ dùng chung</dt><dd>{d.mem.n} dữ kiện có nguồn, dùng lại {d.mem.used} lần</dd>
          <dt>Thông số lệch chưa chốt</dt><dd><Link href="/director#conflicts">{d.conflicts}</Link></dd></dl></section>
        <section className="card"><h2>Lỗi QA hay gặp</h2>{d.rules.length ? <ul className="list">{d.rules.map((r) => <li key={r.rule}>{r.rule} <b>{r.n}</b></li>)}</ul> : <Empty>Chưa có lỗi.</Empty>}</section>
      </div>
      <section className="card"><h2>Lượt gọi AI lỗi (tốn tiền nhất)</h2>
        {d.err.length ? <div className="table-wrap"><table><thead><tr><th>Bước</th><th>Lỗi</th><th className="num">Số lần</th><th className="num">Mất</th><th>Gần nhất</th></tr></thead><tbody>{d.err.map((e, i) => <tr key={i}><td>{e.purpose}</td><td>{e.code}</td><td className="num">{e.n}</td><td className="num">{fmtVnd(e.v)}</td><td>{fmtDateTime(e.t)}</td></tr>)}</tbody></table></div> : <Empty>Không có.</Empty>}</section>
    </>
  );
}
