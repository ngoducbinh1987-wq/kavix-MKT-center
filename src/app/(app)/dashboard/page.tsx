/* Dashboard CEO (KMC V2, mobile-first): việc cần CEO, rủi ro, doanh thu từ marketing theo chiến dịch, kế hoạch tuần,
   hiệu quả từng Agent, mục tiêu, phễu, chi phí. Chỉ đọc DB, không gọi AI. Chưa đo → N/A. */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { ensureGoals, goalStatus, METRICS, ictDate, monthStart } from "@/core/engine/goals";
import { costBenefit } from "@/core/economics";
import { realBenchmark } from "@/core/ai/benchmark-real";
import { STAGE_LABEL } from "@/core/leads";
import { fmtVnd, fmtDateTime } from "@/lib/util";
import { PageHead, Empty } from "@/components/ui";
import { campaignFunnels, marketingTotals } from "@/core/crm/funnel";
import { CHARTERS, agentPerformance } from "@/agents/charter";
import { pilotStatus } from "@/core/engine/pilot";

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const num = (x: number | null, unit?: string) => (x == null ? "—" : unit === "vnd" ? fmtVnd(x) : Math.round(x).toLocaleString("vi-VN"));

function kpiText(key: string, v: number | null | undefined): string {
  if (v === null || v === undefined) return "N/A";
  if (["self_handled", "qa_first_pass", "qa_fail_rate"].includes(key)) return pct(v);
  if (key.endsWith("_30d") && key.startsWith("spend")) return fmtVnd(v);
  return Math.round(v).toLocaleString("vi-VN");
}

function riskText(r: { kind: string; payload: Record<string, unknown> }): string {
  const p = r.payload;
  switch (r.kind) {
    case "health_issue": return `Vận hành: ${p.text}`;
    case "campaign_underperforming": return `Chiến dịch "${p.name}": ${p.text} → A01 đã giao việc tối ưu (W13)`;
    case "goal_behind": return `Chậm nhịp ${METRICS[p.metric as keyof typeof METRICS] ?? p.metric}: ${Math.round(Number(p.actual))}/${Math.round(Number(p.target))}`;
    case "lead_sla_overdue": return `Lead quá hạn liên hệ: ${p.label}`;
    default: return r.kind;
  }
}

export default async function Dashboard() {
  const u = await requirePage("ops.read");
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
    const ceo = (await c.query(`select id, summary, action_type, created_at from kmc.approvals where status = 'pending' and action_type in ('tech_proposal','escalation','price_commit','ads_change','outreach','send_external','run_plan','claim_new','publish_website','publish_social') order by created_at limit 8`)).rows as { id: string; summary: string; action_type: string; created_at: Date }[];
    const engine = (await c.query("select started_at, detected, new_events, workflows_created, llm_calls from kmc.engine_runs order by started_at desc limit 1")).rows[0];
    const idle = (await c.query("select count(*)::int runs, count(*) filter (where new_events = 0)::int idle, coalesce(sum(llm_calls) filter (where new_events = 0),0)::int idle_llm from kmc.engine_runs where started_at > now() - interval '7 days'")).rows[0];
    const evals = (await c.query("select distinct on (agent_id) agent_id, score, passed from kmc.agent_evals where kind = 'rule' order by agent_id, run_at desc")).rows as { agent_id: string; score: number; passed: boolean }[];
    const bench = await realBenchmark(c);
    const camps = await campaignFunnels(c);
    const mkt = await marketingTotals(c);
    const plan = (await c.query("select period_start::text week, items from kmc.plans where period = 'week' order by period_start desc limit 1")).rows[0] as { week: string; items: { role: string; agent: string; task: string; due: string; auto: boolean }[] } | undefined;
    const risks = (await c.query(`select kind, payload, detected_at from kmc.events where ((kind = 'health_issue' and needs_ceo) or kind in ('campaign_underperforming','goal_behind','lead_sla_overdue'))
                                    and detected_at > now() - interval '7 days' order by needs_ceo desc, priority desc, detected_at desc limit 8`)).rows as { kind: string; payload: Record<string, unknown>; detected_at: Date }[];
    const perf = await agentPerformance(c);
    const pilot = await pilotStatus(c);
    return { goals, funnel, prospects, byProv, money, cb, ai, auto, a01, ceo, engine, idle, evals, bench, camps, mkt, plan, risks, perf, pilot };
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
        <h2>Việc cần CEO quyết ({d.ceo.length})</h2>
        {d.ceo.length ? <ul>{d.ceo.map((a) => <li key={a.id}><Link href={`/approvals/${a.id}`}>{a.summary}</Link> <span className="muted">({fmtDateTime(a.created_at)})</span></li>)}</ul> : <Empty>Không có việc nào cần CEO quyết.</Empty>}
      </section>

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Vận hành thử 30 ngày ({d.pilot.start.split("-").reverse().join("/")} → {d.pilot.end.split("-").reverse().join("/")}, đã qua {Math.round(d.pilot.elapsed * 100)}%)</h2>
        <table className="table"><thead><tr><th>Chỉ tiêu</th><th>Mục tiêu</th><th>Thực tế</th><th></th></tr></thead><tbody>
          {d.pilot.rows.map((r) => <tr key={r.key}><td>{r.label}</td><td>{r.dir === "max" ? "≤ " : r.unit === "pct" ? "≥ " : ""}{r.target}{r.unit === "pct" ? "%" : ""}</td>
            <td>{r.actual === null ? "N/A" : `${r.actual.toLocaleString("vi-VN")}${r.unit === "pct" ? "%" : ""}`}</td>
            <td>{r.on_track === null ? "" : <span className={`chip ${r.on_track ? "ok" : "warn"}`}>{r.on_track ? "đúng nhịp" : "chưa đạt"}</span>}</td></tr>)}
        </tbody></table>
        <p className="muted">Mục tiêu: {d.pilot.source}. Thực tế đo từ dữ liệu thật; lead thử và bài benchmark không tính.</p>
      </section>

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Rủi ro và đề xuất xử lý (7 ngày)</h2>
        {d.risks.length ? <ul>{d.risks.map((r, i) => <li key={i}>{riskText(r)} <span className="muted">({fmtDateTime(r.detected_at)})</span></li>)}</ul> : <Empty>Không có rủi ro mới.</Empty>}
      </section>

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Doanh thu từ marketing</h2>
        <table className="table"><tbody>
          <tr><td>Lead → đủ điều kiện → RFQ → cơ hội → đơn</td><td>{d.mkt.leads} → {d.mkt.qualified} → {d.mkt.rfq} → {d.mkt.opportunities} → {d.mkt.orders}</td></tr>
          <tr><td>Doanh thu đơn xác nhận</td><td>{d.mkt.revenue_vnd === null ? "N/A" : fmtVnd(d.mkt.revenue_vnd)}</td></tr>
          <tr><td>Chi tiêu marketing có nguồn</td><td>{d.mkt.spend_vnd === null ? "N/A (chưa nhập)" : fmtVnd(d.mkt.spend_vnd)}</td></tr>
          <tr><td>Đại lý phát sinh đơn</td><td>{d.mkt.dealers_with_orders}</td></tr>
          <tr><td>Lead chưa gắn chiến dịch</td><td>{d.mkt.unattributed_leads}</td></tr>
        </tbody></table>
        {d.camps.length === 0 ? <Empty>Chưa có chiến dịch. Tạo ở Phân tích → Chiến dịch để đo CPL, CAC, ROAS.</Empty> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>Chiến dịch</th><th>Lead</th><th>Đơn</th><th>Doanh thu</th><th>CPL</th><th>ROAS</th></tr></thead><tbody>
            {d.camps.filter((f) => f.status === "active" || f.orders > 0).slice(0, 6).map((f) => <tr key={f.campaign_id}><td>{f.name}</td><td>{f.leads}{f.target_leads ? `/${f.target_leads}` : ""}</td><td>{f.orders}</td>
              <td>{f.revenue_vnd === null ? "N/A" : fmtVnd(f.revenue_vnd)}</td><td>{f.cpl_vnd === null ? "N/A" : fmtVnd(f.cpl_vnd)}</td><td>{f.roas === null ? "N/A" : `${f.roas}×`}</td></tr>)}
          </tbody></table></div>
        )}
        <Link className="btn small" href="/analytics#campaigns">Chiến dịch</Link>
      </section>

      <section className="card" id="plan" style={{ marginBottom: 12 }}>
        <h2>Kế hoạch tuần {d.plan ? `${d.plan.week.slice(8, 10)}/${d.plan.week.slice(5, 7)}` : ""}</h2>
        {d.plan ? <ol>{d.plan.items.map((x, i) => <li key={i}>{x.task} <span className="muted">— {x.agent}, hạn {x.due.slice(8, 10)}/{x.due.slice(5, 7)}{x.auto ? ", AI tự làm" : ""}</span></li>)}</ol> : <Empty>Kế hoạch tuần được A01 lập ở lượt chạy đầu tuần.</Empty>}
      </section>

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Hiệu quả từng Agent (30 ngày)</h2>
        <div className="table-wrap"><table className="table"><thead><tr><th>Agent</th><th>Năng lực</th><th>Việc xong / lỗi</th><th>Chi AI</th><th>KPI</th><th>Kiểm tra</th></tr></thead><tbody>
          {CHARTERS.map((a) => { const p = d.perf[a.id]; return (
            <tr key={a.id}><td>{a.id} {a.role}{p && !p.enabled ? <span className="chip">tắt</span> : null}</td><td className="muted">{a.capability}</td>
              <td>{p ? `${p.tasks_ok} / ${p.tasks_failed}` : "—"}</td><td>{p ? fmtVnd(p.ai_vnd) : "—"}</td>
              <td>{a.kpi.length ? a.kpi.map((k) => `${k.label}: ${kpiText(k.key, p?.kpi[k.key])}`).join(" · ") : <span className="muted">{a.status_note}</span>}</td>
              <td>{p?.eval == null ? "—" : p.eval}</td></tr>); })}
        </tbody></table></div>
      </section>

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
            {["new", "qualified", "assigned", "rfq", "quoted", "sample", "negotiating", "won", "lost"].map((s) => <tr key={s}><td>Lead: {STAGE_LABEL[s] ?? s}</td><td>{fn[s] ?? 0}</td></tr>)}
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

    </>
  );
}
