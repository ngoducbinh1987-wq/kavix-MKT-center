import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { costSummary } from "@/core/ai/budget";
import { costBenefit } from "@/core/economics";
import { setBudgetAction } from "@/app/actions/domain";
import { Flash, PageHead, Empty, BackLink, When } from "@/components/ui";
import { fmtVnd } from "@/lib/util";

type SP = Promise<Record<string, string | string[] | undefined>>;
const n = (x: number) => new Intl.NumberFormat("vi-VN").format(Math.round(x));
const MODE: Record<string, string> = { real: "Gọi thật", batch: "Batch", cache_hit: "Dùng lại kết quả", blocked: "Bị chặn" };

export default async function CostPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("metrics.read");
  const days = [7, 30, 90].includes(Number(sp.days)) ? Number(sp.days) : 30;
  const d = await db(u, async (c) => ({
    s: await costSummary(c, days),
    cb: await costBenefit(c, days),
    econ: (await c.query("select created_at, action, reason from kmc.a01_decisions where action in ('cost_cut','cost_restore','escalate_ceo') order by created_at desc limit 5")).rows,
    budgets: (await c.query(`select scope, limit_amount, spent, reserved from kmc.budgets b where approved_by is not null and period_start = kmc.budget_period(scope)
       and scope in ('ai:day','ai:month') order by scope`)).rows,
    daily: (await c.query(`select (created_at at time zone 'Asia/Ho_Chi_Minh')::date d, coalesce(sum(cost_vnd),0)::float cost, count(*) filter (where mode in ('real','batch'))::int paid,
       count(*) filter (where mode = 'cache_hit')::int hits from kmc.llm_calls where created_at > now() - interval '14 days' group by 1 order by 1 desc`)).rows,
    recent: (await c.query(`select l.created_at, l.agent_id, l.purpose, l.provider, l.model, l.tier, l.mode, l.escalated, l.input_tokens, l.output_tokens, l.cache_read_tokens, l.cost_vnd, l.error_code, l.task_id
       from kmc.llm_calls l order by l.created_at desc limit 30`)).rows,
    batches: (await c.query("select provider, model, status, request_count, created_at, ended_at from kmc.llm_batches order by created_at desc limit 10")).rows,
    bench: (await c.query("select id, label, simulated, summary, recommendation, created_at from kmc.benchmark_runs order by created_at desc limit 5")).rows,
    campaigns: (await c.query("select id, name from kmc.campaigns order by created_at desc limit 20")).rows,
  }));
  const t = d.s.totals;
  const hitRate = t.calls ? (t.cache_hits / Math.max(1, t.calls - t.blocked)) * 100 : 0;
  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/analytics">Chiến dịch & số liệu</BackLink>
      <PageHead title="Token & chi phí AI" sub="Chi phí tính từ token nhà cung cấp trả về × bảng giá đã xác minh. Dùng lại kết quả (cache) không tốn tiền.">
        <span className="row">{[7, 30, 90].map((x) => <a key={x} className={`btn small${x === days ? " primary" : ""}`} href={`?days=${x}`}>{x} ngày</a>)}</span>
      </PageHead>

      <div className="grid two">
        <section className="card">
          <h2>Hạn mức đang áp dụng</h2>
          {d.budgets.length === 0 ? <Empty>Chưa có hạn mức được duyệt — AI trả phí bị chặn.</Empty> : d.budgets.map((b) => {
            const used = Number(b.spent) + Number(b.reserved);
            const pct = Number(b.limit_amount) ? Math.min(100, (used / Number(b.limit_amount)) * 100) : 100;
            return (
              <div key={b.scope} style={{ marginBottom: 10 }}>
                <div className="row between"><span>{b.scope === "ai:month" ? "Tháng này" : "Hôm nay"}</span><span className="mono">{fmtVnd(used)} / {fmtVnd(b.limit_amount)}</span></div>
                <div className="meter" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><span className={pct >= 100 ? "bad" : pct >= 80 ? "warn" : ""} style={{ width: `${pct}%` }} /></div>
                {pct >= 80 && <p className="muted">{pct >= 100 ? "Đã chạm hạn mức — các lượt gọi AI mới bị chặn." : "Đã dùng ≥ 80% — CEO đã nhận cảnh báo."}</p>}
              </div>
            );
          })}
        </section>
        <section className="card">
          <h2>{d.s.period}</h2>
          <div className="kpis">
            <div><b>{fmtVnd(t.cost_vnd)}</b><span>Đã chi</span></div>
            <div><b>{fmtVnd(t.saved_vnd)}</b><span>Tiết kiệm (cache, batch)</span></div>
            <div><b>{t.paid_calls}</b><span>Lượt gọi tính tiền</span></div>
            <div><b>{Math.round(hitRate)}%</b><span>Dùng lại kết quả</span></div>
            <div><b>{t.escalations}</b><span>Lần nâng model</span></div>
            <div><b>{t.blocked}</b><span>Lượt bị chặn</span></div>
          </div>
          <p className="muted">Token vào {n(t.input_tokens)} · ra {n(t.output_tokens)} · đọc cache {n(t.cache_read_tokens)}</p>
        </section>
      </div>

      <section className="card">
        <h2>Hiệu quả theo kênh (AI + quảng cáo)</h2>
        <p className="muted">A01 dùng bảng này để dồn nguồn lực vào kênh ra lead đủ điều kiện và cắt phần tốn mà không ra kết quả. Chưa có kết quả thì ghi N/A, không thay bằng 0.</p>
        {d.cb.channels.length === 0 ? <Empty>Chưa có chi phí hoặc lead trong kỳ</Empty> : (
          <div className="table-wrap"><table><thead><tr><th>Kênh</th><th className="num">AI</th><th className="num">Quảng cáo</th><th className="num">Lead</th><th className="num">Đủ ĐK</th><th className="num">đ/lead đủ ĐK</th></tr></thead>
            <tbody>{d.cb.channels.map((x) => <tr key={x.channel}><td>{x.label}</td><td className="num">{fmtVnd(x.ai_vnd)}</td><td className="num">{fmtVnd(x.ads_vnd)}</td><td className="num">{x.leads}</td><td className="num">{x.qualified}</td><td className="num">{x.cost_per_qualified === null ? "N/A" : fmtVnd(x.cost_per_qualified)}</td></tr>)}</tbody></table></div>
        )}
        {d.econ.length > 0 && <ul className="list" style={{ marginTop: 8 }}>{d.econ.map((e, i) => <li key={i}><span className="muted"><When d={e.created_at} /></span> — {e.reason}</li>)}</ul>}
      </section>

      <section className="card">
        <h2>Chi phí trên kết quả</h2>
        <div className="kpis">
          <div><b>{d.s.perOutcome.cost_per_succeeded_task === null ? "N/A" : fmtVnd(d.s.perOutcome.cost_per_succeeded_task)}</b><span>/ việc hoàn thành ({d.s.perOutcome.tasks_succeeded})</span></div>
          <div><b>{d.s.perOutcome.cost_per_qualified_lead === null ? "N/A" : fmtVnd(d.s.perOutcome.cost_per_qualified_lead)}</b><span>/ lead đủ điều kiện ({d.s.perOutcome.qualified_leads})</span></div>
        </div>
        <p className="muted">Lead đủ điều kiện = Sales chuyển sang “đủ điều kiện/báo giá/thắng”. Chưa có lead → N/A, không thay bằng 0.</p>
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Theo Agent</h2>
          {d.s.byAgent.length === 0 ? <Empty>Chưa có lượt gọi</Empty> : (
            <div className="table-wrap"><table><thead><tr><th>Agent</th><th className="num">Lượt</th><th className="num">Cache</th><th className="num">Nâng</th><th className="num">Chi phí</th></tr></thead>
              <tbody>{d.s.byAgent.map((a) => <tr key={a.agent_id}><td>{a.agent_id}</td><td className="num">{a.calls}</td><td className="num">{a.cache_hits}</td><td className="num">{a.escalations}</td><td className="num">{fmtVnd(a.cost_vnd)}</td></tr>)}</tbody></table></div>
          )}
        </section>
        <section className="card">
          <h2>Theo model</h2>
          {d.s.byModel.length === 0 ? <Empty>Chưa có lượt gọi</Empty> : (
            <div className="table-wrap"><table><thead><tr><th>Model</th><th>Tầng</th><th className="num">Lượt</th><th className="num">Token vào/ra</th><th className="num">Chi phí</th></tr></thead>
              <tbody>{d.s.byModel.map((m, i) => <tr key={i}><td className="mono">{m.provider}/{m.model}</td><td>{m.tier}</td><td className="num">{m.calls}</td><td className="num">{n(m.input_tokens ?? 0)}/{n(m.output_tokens ?? 0)}</td><td className="num">{fmtVnd(m.cost_vnd)}</td></tr>)}</tbody></table></div>
          )}
        </section>
      </div>

      <div className="grid two">
        <section className="card">
          <h2>Theo chiến dịch</h2>
          {d.s.byCampaign.length === 0 ? <Empty>Chưa có lượt gọi</Empty> : (
            <ul className="list">{d.s.byCampaign.map((x, i) => <li key={i} className="row between"><span>{x.name ?? "Không gắn chiến dịch"}</span><span className="mono">{fmtVnd(x.cost_vnd)} · {x.calls} lượt</span></li>)}</ul>
          )}
          {can(u.role, "budget.set") && d.campaigns.length > 0 && (
            <form action={setBudgetAction} className="row" style={{ marginTop: 8 }}>
              <select name="scope" aria-label="Chiến dịch" style={{ flex: "2 1 160px" }}>{d.campaigns.map((c) => <option key={c.id} value={`ai:campaign:${c.id}:month`}>{c.name}</option>)}</select>
              <input type="text" name="limit" inputMode="numeric" placeholder="Trần AI/tháng (đ)" required style={{ flex: "1 1 120px" }} />
              <button className="small primary">CEO duyệt trần</button>
            </form>
          )}
        </section>
        <section className="card">
          <h2>Việc tốn nhất</h2>
          {d.s.topTasks.length === 0 ? <Empty>Chưa có</Empty> : (
            <ul className="list">{d.s.topTasks.map((x) => <li key={x.task_id} className="row between"><a href={`/tasks/${x.root_id}`}>{x.title}</a><span className="mono">{fmtVnd(x.cost_vnd)} · {x.calls} lượt</span></li>)}</ul>
          )}
        </section>
      </div>

      <section className="card">
        <h2>14 ngày gần nhất</h2>
        {d.daily.length === 0 ? <Empty>Chưa có lượt gọi</Empty> : (
          <div className="table-wrap"><table><thead><tr><th>Ngày</th><th className="num">Gọi tính tiền</th><th className="num">Dùng lại</th><th className="num">Chi phí</th></tr></thead>
            <tbody>{d.daily.map((r) => <tr key={String(r.d)}><td>{new Date(r.d).toLocaleDateString("vi-VN")}</td><td className="num">{r.paid}</td><td className="num">{r.hits}</td><td className="num">{fmtVnd(r.cost)}</td></tr>)}</tbody></table></div>
        )}
      </section>

      <section className="card">
        <h2>Nhật ký gọi model (30 lượt gần nhất)</h2>
        {d.recent.length === 0 ? <Empty>Chưa có lượt gọi</Empty> : (
          <div className="table-wrap"><table><thead><tr><th>Lúc</th><th>Agent</th><th>Việc</th><th>Model</th><th>Kiểu</th><th className="num">Token vào/ra/cache</th><th className="num">Chi phí</th></tr></thead>
            <tbody>{d.recent.map((r, i) => <tr key={i}><td><When d={r.created_at} /></td><td>{r.agent_id}</td><td className="mono">{r.purpose}</td><td className="mono">{r.model ?? "—"}{r.escalated ? " ↑" : ""}</td>
              <td>{MODE[r.mode] ?? r.mode}{r.error_code ? ` (${r.error_code})` : ""}</td><td className="num">{n(r.input_tokens ?? 0)}/{n(r.output_tokens ?? 0)}/{n(r.cache_read_tokens ?? 0)}</td><td className="num">{fmtVnd(r.cost_vnd)}</td></tr>)}</tbody></table></div>
        )}
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Batch API</h2>
          <p className="muted">Việc không gấp (hạn &gt; 12 giờ) gom lại gửi Batch API, rẻ hơn theo hệ số nhập ở bảng giá.</p>
          {d.batches.length === 0 ? <Empty>Chưa có batch</Empty> : (
            <ul className="list">{d.batches.map((b, i) => <li key={i} className="row between"><span className="mono">{b.provider}/{b.model} · {b.request_count} yêu cầu</span><span>{b.status} · <When d={b.ended_at ?? b.created_at} /></span></li>)}</ul>
          )}
        </section>
        <section className="card" id="benchmark">
          <h2>Benchmark model</h2>
          {d.bench.length === 0 ? <Empty>Chưa chạy benchmark thật. Cần API key + giá model, sau đó chạy <span className="mono">npm run bench</span>.</Empty> : d.bench.map((b) => (
            <div key={b.id} style={{ marginBottom: 10 }}>
              <div className="row between"><span className="item-title">{b.label}</span>{b.simulated ? <span className="chip warn">Mô phỏng</span> : <span className="chip ok">Thật</span>}</div>
              <p className="muted"><When d={b.created_at} /> · {b.recommendation}</p>
              <div className="table-wrap"><table><thead><tr><th>Cấu hình</th><th className="num">Đạt</th><th className="num">Chi phí</th><th className="num">đ/ca đạt</th><th className="num">p50</th></tr></thead>
                <tbody>{(b.summary as { config: string; passed: number; cases: number; cost_vnd: number; cost_per_passed: number | null; p50_latency_ms: number }[]).map((s) => (
                  <tr key={s.config}><td>{s.config}</td><td className="num">{s.passed}/{s.cases}</td><td className="num">{fmtVnd(s.cost_vnd)}</td><td className="num">{s.cost_per_passed === null ? "N/A" : fmtVnd(s.cost_per_passed)}</td><td className="num">{s.p50_latency_ms} ms</td></tr>))}</tbody></table></div>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
