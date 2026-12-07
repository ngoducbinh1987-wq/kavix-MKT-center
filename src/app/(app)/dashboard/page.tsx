/* Dashboard CEO (KMC 2.0): chỉ số kinh doanh, phễu khách, doanh thu, chi phí, tỷ lệ tự xử lý, việc cần CEO duyệt. Không AI. */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { ensureGoals, goalStatus, METRICS, ictDate, monthStart } from "@/core/engine/goals";
import { costBenefit } from "@/core/economics";
import { realBenchmark } from "@/core/ai/benchmark-real";
import { STAGE_LABEL } from "@/core/leads";
import { fmtVnd, fmtDateTime } from "@/lib/util";
import { PageHead, Empty } from "@/components/ui";

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const num = (x: number | null, unit?: string) => (x == null ? "—" : unit === "vnd" ? fmtVnd(x) : Math.round(x).toLocaleString("vi-VN"));

export default async function Dashboard() {
  const u = await requirePage();
  const d = await db(u, async (c) => {
    const goals = await Promise.all((await ensureGoals(c, u.orgId)).map((g) => goalStatus(c, g)));
    const funnel = (await c.query("select stage, count(*)::int n, coalesce(sum(expected_value_vnd),0)::float v from kmc.leads group by stage")).rows as { stage: string; n: number; v: number }[];
    const prospects = (await c.query(`select coalesce(tier,'?') tier, count(*)::int n, count(*) filter (where not needs_verification)::int verified, count(*) filter (where outreach_approved)::int approved
                                        from kmc.companies where status not in ('merged','rejected') group by 1 order by 1`)).rows as { tier: string; n: number; verified: number; approved: number }[];
    const byProv = (await c.query(`select coalesce(province,'(chưa rõ)') p, count(*)::int n, count(*) filter (where tier = 'A')::int a from kmc.companies where status not in ('merged','rejected') group by 1 order by 2 desc`)).rows as { p: string; n: number; a: number }[];
    const money = (await c.query(`select coalesce(sum(actual_revenue) filter (where status='confirmed'),0)::float rev, count(*) filter (where status='confirmed')::int orders,
                                         (select count(*) from kmc.quotes where status = 'sent')::int quotes_open, (select count(*) from kmc.samples where status = 'sent')::int samples_open
                                    from kmc.orders where confirmed_at >= date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'`)).rows[0];
    const cb = await costBenefit(c, 30);
    const ai = (await c.query("select limit_amount::float lim, (spent+reserved)::float used from kmc.budgets where scope = 'ai:month' and period_start = kmc.budget_period('ai:month')")).rows[0];
    const auto = (await c.query(`select count(*)::int total, count(*) filter (where not needs_ceo)::int self, count(*) filter (where action = 'workflow')::int launched
                                   from kmc.events where detected_at > now() - interval '7 days'`)).rows[0];
    const a01 = (await c.query(`select count(*)::int total, count(*) filter (where action <> 'escalate_ceo')::int self from kmc.a01_decisions where created_at > now() - interval '7 days'`)).rows[0];
    const ceo = (await c.query(`select id, summary, action_type, created_at from kmc.approvals where status = 'pending' and action_type in ('tech_proposal','escalation','price_commit','ads_change','outreach','send_external','run_plan','claim_new','publish_website') order by created_at limit 8`)).rows as { id: string; summary: string; action_type: string; created_at: Date }[];
    const engine = (await c.query("select started_at, detected, new_events, workflows_created, llm_calls from kmc.engine_runs order by started_at desc limit 1")).rows[0];
    const idle = (await c.query("select count(*)::int runs, count(*) filter (where new_events = 0)::int idle, coalesce(sum(llm_calls) filter (where new_events = 0),0)::int idle_llm from kmc.engine_runs where started_at > now() - interval '7 days'")).rows[0];
    const evals = (await c.query("select distinct on (agent_id) agent_id, score, passed from kmc.agent_evals order by agent_id, run_at desc")).rows as { agent_id: string; score: number; passed: boolean }[];
    const bench = await realBenchmark(c);
    return { goals, funnel, prospects, byProv, money, cb, ai, auto, a01, ceo, engine, idle, evals, bench };
  });
  const m = monthStart(ictDate());
  const monthGoals = d.goals.filter((g) => g.period === "month" && g.period_start === m);
  const weekGoals = d.goals.filter((g) => g.period === "week");
  const fn = Object.fromEntries(d.funnel.map((r) => [r.stage, r.n]));
  const selfRate = (d.auto.total + d.a01.total) ? (d.auto.self + d.a01.self) / (d.auto.total + d.a01.total) : null;

  return (
    <>
      <PageHead title="Dashboard kinh doanh" sub={<>Engine chạy lần cuối {d.engine ? fmtDateTime(d.engine.started_at) : "chưa chạy"} · dữ liệu thật từ CRM, đơn hàng, nhật ký AI</>} />

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Mục tiêu tháng và tuần</h2>
        <table className="table"><thead><tr><th>Chỉ số</th><th>Tháng: thực tế / mục tiêu</th><th>Tuần: thực tế / mục tiêu</th><th>Trạng thái</th></tr></thead><tbody>
          {monthGoals.map((g) => { const w = weekGoals.find((x) => x.metric === g.metric); const unit = g.metric.endsWith("_vnd") ? "vnd" : undefined; const behind = g.behind || w?.behind;
            return <tr key={g.id}><td>{METRICS[g.metric]}</td><td>{num(g.actual, unit)} / {g.target == null ? "đo nền" : num(g.target, unit)}</td>
              <td>{w ? `${num(w.actual, unit)} / ${num(w.target, unit)}` : "—"}</td>
              <td><span className={`chip ${behind ? "warn" : g.target == null ? "" : "ok"}`}>{g.target == null ? "đo nền" : behind ? (g.direction === "max" ? "vượt nhịp chi" : "chậm nhịp") : "đúng nhịp"}</span></td></tr>; })}
        </tbody></table>
        <p className="muted">Mục tiêu lấy từ kế hoạch marketing; A01 tự chia theo tuần. Chậm nhịp thì engine tự mở việc hoặc nhắc người phụ trách.</p>
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Phễu khách hàng</h2>
          <table className="table"><tbody>
            <tr><td>Doanh nghiệp tiềm năng (có nguồn)</td><td>{d.prospects.reduce((s, r) => s + r.n, 0)} — {d.prospects.map((r) => `hạng ${r.tier}: ${r.n}`).join(", ") || "0"}</td></tr>
            <tr><td>Đã xác minh / được duyệt liên hệ</td><td>{d.prospects.reduce((s, r) => s + r.verified, 0)} / {d.prospects.reduce((s, r) => s + r.approved, 0)}</td></tr>
            {["new", "qualified", "assigned", "quoted", "sample", "negotiating", "won", "lost"].map((s) => <tr key={s}><td>Lead: {STAGE_LABEL[s] ?? (s === "sample" ? "Đã gửi mẫu" : s === "negotiating" ? "Đàm phán" : s)}</td><td>{fn[s] ?? 0}</td></tr>)}
            <tr><td>Báo giá đang chờ / mẫu đang chờ phản hồi</td><td>{d.money.quotes_open} / {d.money.samples_open}</td></tr>
          </tbody></table>
          <p className="muted">Theo tỉnh: {d.byProv.map((r) => `${r.p} ${r.n}${r.a ? ` (A: ${r.a})` : ""}`).join(" · ") || "chưa có"}</p>
          <Link className="btn small" href="/crm">Mở CRM</Link>
        </section>

        <section className="card">
          <h2>Doanh thu và chi phí (tháng này)</h2>
          <table className="table"><tbody>
            <tr><td>Đơn hàng xác nhận / doanh thu</td><td>{d.money.orders} / {fmtVnd(d.money.rev)}</td></tr>
            <tr><td>Chi phí AI tháng</td><td>{d.ai ? `${fmtVnd(d.ai.used)} / ${fmtVnd(d.ai.lim)}` : "chưa có hạn mức"}</td></tr>
            <tr><td>Chi phí (AI + quảng cáo) 30 ngày</td><td>{fmtVnd(d.cb.total.cost_vnd)}</td></tr>
            <tr><td>Chi phí / lead đủ điều kiện</td><td>{d.cb.total.cost_per_qualified == null ? "chưa có lead đủ điều kiện" : fmtVnd(d.cb.total.cost_per_qualified)}</td></tr>
          </tbody></table>
          <Link className="btn small" href="/analytics/cost">Chi tiết chi phí</Link>
        </section>
      </div>

      <div className="grid two">
        <section className="card">
          <h2>Tự chủ của phòng Marketing AI (7 ngày)</h2>
          <table className="table"><tbody>
            <tr><td>Tỷ lệ tự xử lý (không cần CEO)</td><td>{pct(selfRate)}</td></tr>
            <tr><td>Sự kiện engine tự phát hiện / tự mở việc</td><td>{d.auto.total} / {d.auto.launched}</td></tr>
            <tr><td>Lượt engine chạy / lượt không có việc / gọi AI khi không có việc</td><td>{d.idle.runs} / {d.idle.idle} / {d.idle.idle_llm}</td></tr>
            <tr><td>Kiểm tra năng lực (đạt ≥ 85)</td><td>{d.evals.map((e) => `${e.agent_id} ${e.score}${e.passed ? "" : " ✗"}`).join(" · ") || "chưa chạy"}</td></tr>
          </tbody></table>
        </section>

        <section className="card">
          <h2>Token và chất lượng viết bài: trước / sau KMC 2.0</h2>
          {d.bench.after.articles === 0 ? <Empty>Chưa có bài chạy sau nâng cấp để so sánh.</Empty> : null}
          <table className="table"><thead><tr><th></th><th>Trước ({d.bench.before.articles} bài)</th><th>Sau ({d.bench.after.articles} bài)</th></tr></thead><tbody>
            <tr><td>Token / bài</td><td>{num(d.bench.before.tokens_per_article)}</td><td>{num(d.bench.after.tokens_per_article)}</td></tr>
            <tr><td>Chi phí / bài</td><td>{num(d.bench.before.cost_per_article, "vnd")}</td><td>{num(d.bench.after.cost_per_article, "vnd")}</td></tr>
            <tr><td>Lần gọi AI hỏng</td><td>{pct(d.bench.before.failed_call_share)}</td><td>{pct(d.bench.after.failed_call_share)}</td></tr>
            <tr><td>Đạt QA ngay lần đầu</td><td>{pct(d.bench.before.qa_first_pass)}</td><td>{pct(d.bench.after.qa_first_pass)}</td></tr>
            <tr><td>Hoàn thành (qua QA, tới bước duyệt)</td><td>{pct(d.bench.before.final_pass)}</td><td>{pct(d.bench.after.final_pass)}</td></tr>
          </tbody></table>
          <p className="muted">Giảm token/bài: {pct(d.bench.reduction_tokens)} · giảm chi phí/bài: {pct(d.bench.reduction_cost)}. Nguồn: nhật ký gọi AI thật.</p>
        </section>
      </div>

      <section className="card">
        <h2>Việc cần CEO quyết</h2>
        {d.ceo.length ? <ul>{d.ceo.map((a) => <li key={a.id}><Link href={`/approvals/${a.id}`}>{a.summary}</Link> <span className="muted">({fmtDateTime(a.created_at)})</span></li>)}</ul> : <Empty>Không có việc nào cần CEO quyết.</Empty>}
      </section>
    </>
  );
}
