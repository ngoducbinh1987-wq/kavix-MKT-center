import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { buildKpiSnapshot } from "@/core/reports";
import { PROVINCES } from "@/core/dealer/provinces";
import { STAGE_LABEL } from "@/core/leads";
import { can } from "@/lib/rbac";
import { fmtVnd, fmtDateTime } from "@/lib/util";
import { Flash, PageHead, Empty, ModeChip } from "@/components/ui";
import { QuickTask } from "../tasks/QuickTask";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function SystemPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("ops.read");
  const period = sp.period === "7" || sp.period === "30" ? Number(sp.period) : 0; // 0 = this month
  const province = typeof sp.province === "string" && (PROVINCES as readonly string[]).includes(sp.province) ? sp.province : "";
  const data = await db(u, async (c) => {
    const snap = await buildKpiSnapshot(c);
    const since = period ? `now() - interval '${period} days'` : "date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'";
    const funnel = (await c.query(`select stage, count(*)::int n from kmc.leads where created_at >= ${since} and ($1 = '' or province = $1) group by stage`, [province])).rows;
    const byProv = (await c.query(`select coalesce(province,'(chưa rõ)') p, count(*)::int n, count(*) filter (where lead_type = 'rfq')::int rfq from kmc.leads where created_at >= ${since} group by 1 order by 2 desc limit 8`)).rows;
    const prospects = (await c.query(`select tier, count(*)::int n from kmc.companies where status not in ('merged','rejected') and ($1 = '' or province = $1) group by tier`, [province])).rows;
    const agents = (await c.query(`
      select a.agent_id, a.name, a.enabled, a.priority, a.provider, a.model,
        (select count(*)::int from kmc.agent_runs r where r.agent_id = a.agent_id and r.started_at > now() - interval '24 hours') runs24,
        (select count(*)::int from kmc.agent_runs r where r.agent_id = a.agent_id and r.status in ('failed','blocked') and r.started_at > now() - interval '24 hours') bad24,
        (select coalesce(sum(cost_vnd),0) from kmc.agent_runs r where r.agent_id = a.agent_id and r.started_at > now() - interval '24 hours') cost24,
        (select mode from kmc.agent_runs r where r.agent_id = a.agent_id order by started_at desc limit 1) last_mode,
        (select count(*)::int from kmc.tasks t where t.agent_id = a.agent_id and t.status in ('queued','running')) open
      from kmc.agent_configs a where a.is_current order by a.agent_id`)).rows;
    const alerts = (await c.query("select id, root_id, title, status, last_error, updated_at from kmc.tasks where status in ('blocked','failed','needs_review') order by updated_at desc limit 6")).rows;
    const report = (await c.query("select report_date, data_as_of, body from kmc.reports where report_type = 'ceo_daily' order by report_date desc limit 1")).rows[0];
    return { snap, funnel, byProv, prospects, agents, alerts, report };
  });
  const { snap } = data;
  const fn = Object.fromEntries(data.funnel.map((r) => [r.stage, r.n]));
  const pr = Object.fromEntries(data.prospects.map((r) => [r.tier ?? "?", r.n]));

  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Tình trạng hệ thống" sub={<>Số liệu tính đến {fmtDateTime(snap.data_as_of)} · {snap.period.label}</>}>
        <Link className="btn small" href="/reports">Báo cáo ngày</Link>
      </PageHead>

      <div className="grid kpi" style={{ marginBottom: 12 }}>
        {snap.kpis.map((k) => (
          <div className="kpi-card" key={k.key} title={k.note ?? k.source}>
            <div className="label">{k.label}</div>
            <div className={`value ${k.value === null ? "na" : ""}`}>{k.value === null ? "N/A" : k.unit === "vnd" ? fmtVnd(k.value) : k.value.toLocaleString("vi-VN")}</div>
            <div className="src">{k.note ?? k.source}</div>
          </div>
        ))}
      </div>

      {can(u.role, "task.create") && <QuickTask />}

      <div className="grid two">
        <section className="card">
          <form className="row" style={{ marginBottom: 10 }}>
            <select name="period" defaultValue={String(period)} aria-label="Thời gian" style={{ flex: "1 1 120px" }}>
              <option value="0">Tháng này</option><option value="7">7 ngày</option><option value="30">30 ngày</option>
            </select>
            <select name="province" defaultValue={province} aria-label="Tỉnh" style={{ flex: "1 1 140px" }}>
              <option value="">Tất cả tỉnh</option>
              {PROVINCES.map((p) => <option key={p}>{p}</option>)}
            </select>
            <button className="small">Lọc</button>
          </form>
          <h2>Phễu lead {province && `· ${province}`}</h2>
          <div className="table-wrap"><table><tbody>
            {["new", "assigned", "qualifying", "qualified", "quoted", "won", "lost", "opted_out"].map((s) => (
              <tr key={s}><td>{STAGE_LABEL[s]}</td><td className="num">{fn[s] ?? 0}</td></tr>
            ))}
          </tbody></table></div>
          <p className="muted" style={{ marginTop: 6 }}>Nguồn: CRM nội bộ (form website + Sales nhập). Đại lý tiềm năng: A {pr.A ?? 0} · B {pr.B ?? 0} · C {pr.C ?? 0} — là danh sách tìm được, không phải lead.</p>
          {data.byProv.length > 0 && (
            <>
              <h3 style={{ marginTop: 10 }}>Theo tỉnh</h3>
              <div className="table-wrap"><table><thead><tr><th>Tỉnh</th><th className="num">Lead</th><th className="num">RFQ</th></tr></thead><tbody>
                {data.byProv.map((r) => <tr key={r.p}><td>{r.p}</td><td className="num">{r.n}</td><td className="num">{r.rfq}</td></tr>)}
              </tbody></table></div>
            </>
          )}
        </section>

        <section className="card">
          <h2>Cảnh báo & việc cần xử lý</h2>
          {snap.risks.length === 0 && data.alerts.length === 0 && <Empty>Không có cảnh báo</Empty>}
          <ul className="list">
            {snap.risks.map((r, i) => <li key={"r" + i}><Link href={r.link}>{r.text}</Link> <span className="muted">· {r.owner} · hạn {r.due.split("-").reverse().join("/")}</span></li>)}
            {data.alerts.map((t) => (
              <li key={t.id}><Link href={`/tasks/${t.root_id}`}>{t.title}</Link> <span className={`chip ${t.status === "needs_review" ? "warn" : "bad"}`}>{t.status === "needs_review" ? "Cần xem" : t.status === "failed" ? "Thất bại" : "Bị chặn"}</span>
                {t.last_error && <div className="muted" style={{ wordBreak: "break-word" }}>{String(t.last_error).slice(0, 160)}</div>}</li>
            ))}
          </ul>
          {snap.opportunities.length > 0 && (<><div className="divider" /><h3>Cơ hội</h3><ul className="list">{snap.opportunities.map((o, i) => <li key={i}><Link href={o.link}>{o.text}</Link> <span className="muted">· {o.owner}</span></li>)}</ul></>)}
          {snap.suggestions.length > 0 && (<><div className="divider" /><h3>Đề xuất</h3><ul className="list">{snap.suggestions.map((o, i) => <li key={i}><Link href={o.link}>{o.text}</Link> <span className="muted">· {o.owner}</span></li>)}</ul></>)}
        </section>
      </div>

      <section className="card">
        <div className="row between"><h2>Đội Agent (24 giờ)</h2><Link href="/tasks" className="muted">Xem hàng đợi →</Link></div>
        <div className="table-wrap"><table>
          <thead><tr><th>Agent</th><th>Trạng thái</th><th>Model</th><th className="num">Đang mở</th><th className="num">Lượt chạy</th><th className="num">Lỗi/chặn</th><th className="num">Chi phí</th></tr></thead>
          <tbody>{data.agents.map((a) => (
            <tr key={a.agent_id}>
              <td><b>{a.agent_id}</b> {a.name}</td>
              <td>{a.enabled ? <span className="chip ok">Bật</span> : <span className="chip">Tắt ({a.priority})</span>}</td>
              <td>{a.provider ? <span className="mono">{a.provider}/{a.model}</span> : <ModeChip mode="rules" />}{a.last_mode === "mock" && <> <ModeChip mode="mock" /></>}</td>
              <td className="num">{a.open}</td><td className="num">{a.runs24}</td><td className="num">{a.bad24}</td><td className="num">{fmtVnd(a.cost24)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>

      <section className="card">
        <h2>Nguồn dữ liệu</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>Nguồn</th><th>Chế độ</th><th>Tình trạng</th><th>Đồng bộ lần cuối</th><th>Ghi chú</th></tr></thead>
          <tbody>{snap.sources.map((s) => (
            <tr key={s.provider}><td>{s.provider}</td><td>{s.mode}</td><td><span className={`chip ${s.health === "ok" ? "ok" : s.health === "error" ? "bad" : ""}`}>{s.health === "ok" ? "OK" : s.health === "error" ? "Lỗi" : "Chưa kết nối"}</span></td><td>{s.last_sync_at ? fmtDateTime(s.last_sync_at) : "—"}</td><td className="muted">{s.note}</td></tr>
          ))}</tbody>
        </table></div>
        {data.report && <p className="muted" style={{ marginTop: 8 }}>Báo cáo CEO gần nhất: {String(data.report.report_date).slice(0, 10)} (số liệu đến {fmtDateTime(data.report.data_as_of)}).</p>}
      </section>
    </>
  );
}
