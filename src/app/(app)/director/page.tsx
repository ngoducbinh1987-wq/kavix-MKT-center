/* KMC V2.3 — Trang Điều hành của A01: chiến lược 90 ngày, kế hoạch tháng/ngày, chẩn đoán KPI, bản đồ thị trường,
   tín hiệu thị trường đã giao việc, sổ mâu thuẫn Catalogue ↔ MES, năng lực thực chiến 11 chức danh. Chỉ đọc DB, không gọi AI. */
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { PageHead, Empty, Hidden } from "@/components/ui";
import { fmtDateTime } from "@/lib/util";
import { marketMap, type DirItem, type Diagnosis } from "@/core/engine/director";
import { ictDate } from "@/core/engine/goals";
import { specConflictDecideAction, signalStatusAction } from "@/app/actions/domain";

const KIND: Record<string, string> = { project: "Dự án", tender: "Gói thầu", contractor: "Nhà thầu", distributor: "Nhà phân phối", competitor: "Đối thủ", price: "Giá", regulation: "Quy chuẩn", demand: "Nhu cầu" };
const d2 = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

function Items({ items }: { items: DirItem[] }) {
  if (!items.length) return <Empty>Không có việc.</Empty>;
  return (
    <table className="table"><thead><tr><th>Việc</th><th>Phụ trách</th><th>Hạn</th><th>Nguồn</th></tr></thead>
      <tbody>{items.map((i, k) => <tr key={k}><td>{i.task}{i.auto ? <span className="muted"> · AI tự làm</span> : null}</td><td>{i.role === "ceo" ? <b>CEO</b> : i.agent}</td><td>{d2(i.due)}</td><td className="muted">{i.source}</td></tr>)}</tbody>
    </table>
  );
}

export default async function DirectorPage() {
  const u = await requirePage("ops.read");
  const today = ictDate();
  const d = await db(u, async (c) => {
    const quarter = (await c.query("select period_start::text s, items, narrative, created_at from kmc.plans where period = 'quarter' order by period_start desc limit 1")).rows[0] as { s: string; items: DirItem[]; narrative: string | null; created_at: Date } | undefined;
    const month = (await c.query("select period_start::text s, items from kmc.plans where period = 'month' order by period_start desc limit 1")).rows[0] as { s: string; items: DirItem[] } | undefined;
    const day = (await c.query("select period_start::text s, items, inputs from kmc.plans where period = 'day' order by period_start desc limit 1")).rows[0] as { s: string; items: DirItem[]; inputs: { diagnoses?: Diagnosis[] } } | undefined;
    const map = await marketMap(c);
    const signals = (await c.query(`select id, kind, title, summary, province, source_url, source_host, published_on::text pub, confidence::float conf, confidence_basis, action, route_agent, due_at, status
                                      from kmc.market_signals where status in ('new','in_progress') order by due_at limit 30`)).rows;
    const sigStats = (await c.query("select route_agent, count(*)::int n, count(*) filter (where status in ('done'))::int done from kmc.market_signals where created_at > now() - interval '30 days' group by 1 order by 1")).rows as { route_agent: string; n: number; done: number }[];
    const conflicts = (await c.query("select id, sku, field, catalog_value, mes_value, mes_ref, severity, note, status, decided_value, decided_source from kmc.spec_conflicts order by status, severity, sku, field")).rows;
    const exams = (await c.query(`select distinct on (agent_id) agent_id, score, passed, cost_vnd, run_at from kmc.agent_evals where kind = 'practical' order by agent_id, run_at desc`)).rows as { agent_id: string; score: number; passed: boolean; cost_vnd: number; run_at: Date }[];
    return { quarter, month, day, map, signals, sigStats, conflicts, exams };
  });
  const canDecide = can(u.role, "claim.review");
  const canSignal = can(u.role, "task.review");
  const openConf = d.conflicts.filter((x) => x.status === "open");

  return (
    <>
      <PageHead title="Điều hành A01" sub={<>Chiến lược → kế hoạch tháng → tuần → ngày; mỗi việc có người phụ trách và hạn. Hôm nay {d2(today)}.</>} />

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Chiến lược 90 ngày {d.quarter ? `(từ ${d2(d.quarter.s)})` : ""}</h2>
        {d.quarter?.narrative ? <div style={{ whiteSpace: "pre-wrap" }}>{d.quarter.narrative}</div> : <p className="muted">{d.quarter ? "Văn bản chiến lược đang được A01 viết (W22). Khung việc bên dưới đã có hiệu lực." : "Chưa có kỳ 90 ngày."}</p>}
        {d.quarter ? <details style={{ marginTop: 8 }}><summary>Khung việc 90 ngày ({d.quarter.items.length})</summary><Items items={d.quarter.items} /></details> : null}
      </section>

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Hôm nay {d.day ? d2(d.day.s) : ""}</h2>
        {d.day ? <Items items={d.day.items} /> : <Empty>Kế hoạch ngày lập sau 06:00.</Empty>}
        {d.day?.inputs?.diagnoses?.length ? (
          <><h3 style={{ marginTop: 12 }}>Chẩn đoán KPI chậm nhịp</h3>
            <ul>{d.day.inputs.diagnoses.map((x, k) => <li key={k}><b>{x.metric}</b>: {x.cause} → {x.action} ({x.agent}{x.needs_ceo ? ", cần CEO" : ""})</li>)}</ul></>
        ) : null}
      </section>

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Kế hoạch tháng {d.month ? d.month.s.slice(5, 7) + "/" + d.month.s.slice(0, 4) : ""}</h2>
        {d.month ? <Items items={d.month.items} /> : <Empty>Chưa có.</Empty>}
      </section>

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Bản đồ thị trường (tỉnh × nhóm khách)</h2>
        <p className="muted">Xếp theo điểm ưu tiên = ưu tiên nhóm khách + tín hiệu đang mở − độ phủ đã xác minh. Hồ sơ → đã xác minh → cơ hội (A/B có Sales) → lead → báo giá → đơn.</p>
        <div className="table-wrap"><table className="table"><thead><tr><th>Tỉnh</th><th>Nhóm</th><th>Hồ sơ</th><th>Xác minh</th><th>Cơ hội</th><th>Lead</th><th>Báo giá</th><th>Đơn</th><th>Tín hiệu</th><th>Dòng SP</th><th>Việc cần làm</th></tr></thead>
          <tbody>{d.map.cells.slice(0, 15).map((x) => <tr key={x.province + x.segment}><td>{x.province}</td><td>{x.label}</td><td>{x.profiles}</td><td>{x.verified}</td><td>{x.with_owner}</td><td>{x.leads}</td><td>{x.quotes}</td><td>{x.orders}</td><td>{x.signals_open}</td><td>{x.lines.join(", ")}</td><td className="muted">{x.gap}</td></tr>)}</tbody>
        </table></div>
      </section>

      <section className="card" style={{ marginBottom: 12 }} id="signals">
        <h2>Tín hiệu thị trường đang xử lý ({d.signals.length})</h2>
        <p className="muted">30 ngày: {d.sigStats.map((s) => `${s.route_agent} ${s.done}/${s.n} xong`).join(" · ") || "chưa có"}</p>
        {d.signals.length ? <ul className="list">{d.signals.map((s) => (
          <li key={s.id}>
            <div className="item-title">[{KIND[s.kind] ?? s.kind}] {s.title}{s.province ? ` — ${s.province}` : ""}</div>
            <div>{s.summary}</div>
            <div className="muted">Nguồn: <a href={s.source_url} target="_blank" rel="noopener noreferrer">{s.source_host}</a>{s.pub ? ` (${d2(s.pub)})` : ""} · độ tin cậy {Math.round(s.conf * 100)}% ({s.confidence_basis})</div>
            <div><b>{s.route_agent}</b>, hạn {fmtDateTime(s.due_at)}: {s.action}</div>
            {canSignal ? <form action={signalStatusAction} style={{ display: "flex", gap: 6, marginTop: 4 }}><Hidden name="id" value={s.id} />
              <input name="outcome" placeholder="Kết quả (không bắt buộc)" maxLength={300} />
              <button name="status" value="done" className="btn">Đã xử lý</button><button name="status" value="dismissed" className="btn ghost">Bỏ qua</button></form> : null}
          </li>))}</ul> : <Empty>Chưa có tín hiệu mở.</Empty>}
      </section>

      <section className="card" style={{ marginBottom: 12 }} id="conflicts">
        <h2>Mâu thuẫn thông số Catalogue 2026 v3 ↔ MES ({openConf.length} chưa chốt)</h2>
        <p className="muted">Khi còn mở, QA chặn mọi bài nêu một trong hai giá trị. Kỹ thuật/CEO chốt giá trị đúng; hệ thống không tự chọn.</p>
        {d.conflicts.length ? <div className="table-wrap"><table className="table"><thead><tr><th>Mã</th><th>Thông số</th><th>Catalogue</th><th>MES</th><th>Mức</th><th>Chốt</th></tr></thead>
          <tbody>{d.conflicts.map((x) => <tr key={x.id}><td>{x.sku}</td><td>{x.note ?? x.field}</td><td>{x.catalog_value}</td><td>{x.mes_value}<div className="muted">{x.mes_ref}</div></td><td>{x.severity}</td>
            <td>{x.status === "resolved" ? <>Đã chốt: <b>{x.decided_value}</b> ({x.decided_source})</> : canDecide ? (
              <form action={specConflictDecideAction} style={{ display: "flex", gap: 4, flexWrap: "wrap" }}><Hidden name="id" value={x.id} />
                <select name="source" defaultValue=""><option value="" disabled>Chọn…</option><option value="catalog">Theo catalogue</option><option value="mes">Theo MES</option><option value="other">Giá trị khác</option></select>
                <input name="value" placeholder="Giá trị khác" maxLength={60} style={{ width: 90 }} /><input name="note" placeholder="Căn cứ" maxLength={500} style={{ width: 120 }} />
                <button className="btn">Chốt</button></form>) : <span className="muted">Chờ Kỹ thuật/CEO</span>}</td></tr>)}</tbody></table></div> : <Empty>Chưa phát hiện mâu thuẫn (hoặc chưa có dữ liệu MES).</Empty>}
      </section>

      <section className="card">
        <h2>Năng lực thực chiến 11 chức danh (đầu ra AI thật, giám khảo mù)</h2>
        {d.exams.length ? <table className="table"><thead><tr><th>Chức danh</th><th>Điểm</th><th>Kết quả</th><th>Chi phí</th><th>Ngày</th></tr></thead>
          <tbody>{d.exams.map((e) => <tr key={e.agent_id}><td>{e.agent_id}</td><td>{e.score}/100</td><td>{e.passed ? "Đạt (≥ 85)" : "Chưa đạt"}</td><td>{Math.round(Number(e.cost_vnd)).toLocaleString("vi-VN")} đ</td><td>{fmtDateTime(e.run_at)}</td></tr>)}</tbody></table>
          : <Empty>Chưa chạy đề thực chiến (W23).</Empty>}
      </section>
    </>
  );
}
