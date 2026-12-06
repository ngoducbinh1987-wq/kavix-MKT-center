import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { createTaskAction } from "@/app/actions/core";
import { PageHead, Empty, Flash, Hidden, ModeChip } from "@/components/ui";
import { fmtVnd, fmtDateTime } from "@/lib/util";
import type { KpiSnapshot } from "@/core/reports";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function ReportsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("report.read");
  const reports = await db(u, async (c) => (await c.query("select * from kmc.reports where report_type = 'ceo_daily' order by report_date desc limit 14")).rows);
  const r = reports[0];
  const b = r?.body as (KpiSnapshot & { narrative: { headline: string; notes: string[] } | null; narrative_mode: string; email: { status: string; note: string } }) | undefined;
  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Báo cáo CEO" sub={r ? `Ngày ${new Date(r.report_date).toLocaleDateString("vi-VN")} · số liệu đến ${fmtDateTime(r.data_as_of)}` : "Tự lập lúc 07:00 mỗi ngày và 17:00 thứ Sáu"}>
        {can(u.role, "task.create") && <form action={createTaskAction}><Hidden name="workflow" value="W09" /><button className="small">Lập báo cáo ngay</button></form>}
      </PageHead>
      {!b ? <Empty>Chưa có báo cáo. Worker sẽ lập lúc 07:00, hoặc bấm “Lập báo cáo ngay”.</Empty> : (
        <>
          {b.narrative && <div className="card"><b>{b.narrative.headline}</b> <ModeChip mode={b.narrative_mode} />{b.narrative.notes.map((n, i) => <p key={i} className="muted">{n}</p>)}</div>}
          <section className="card"><h2>5 chỉ tiêu ({b.period.label})</h2>
            <div className="table-wrap"><table><tbody>{b.kpis.map((k) => <tr key={k.key}><td>{k.label}<div className="muted">{k.source}{k.note ? ` — ${k.note}` : ""}</div></td><td className="num"><b>{k.value === null ? "N/A" : k.unit === "vnd" ? fmtVnd(k.value) : k.value}</b></td></tr>)}</tbody></table></div>
          </section>
          <div className="grid two">
            <section className="card"><h2>3 cơ hội</h2>{b.opportunities.length ? <ul className="list">{b.opportunities.map((o, i) => <li key={i}><Link href={o.link}>{o.text}</Link><div className="muted">{o.owner} · hạn {o.due.split("-").reverse().join("/")}</div></li>)}</ul> : <p className="muted">Chưa phát hiện từ dữ liệu hiện có.</p>}</section>
            <section className="card"><h2>3 rủi ro</h2>{b.risks.length ? <ul className="list">{b.risks.map((o, i) => <li key={i}><Link href={o.link}>{o.text}</Link><div className="muted">{o.owner} · hạn {o.due.split("-").reverse().join("/")}</div></li>)}</ul> : <p className="muted">Không có.</p>}</section>
          </div>
          <section className="card"><h2>Phê duyệt chờ · việc quá hạn · đề xuất</h2>
            <ul className="list">
              {b.pending_approvals.map((p) => <li key={p.id}><Link href={`/approvals/${p.id}`}>{p.summary}</Link></li>)}
              {b.overdue_tasks.map((t) => <li key={t.id}><Link href={`/tasks/${t.id}`}>{t.title}</Link> <span className="chip bad">Quá hạn</span></li>)}
              {b.suggestions.map((s, i) => <li key={i}><Link href={s.link}>{s.text}</Link><div className="muted">{s.owner}</div></li>)}
            </ul>
          </section>
          <section className="card"><h2>Nguồn đã/chưa đồng bộ</h2><ul className="list">{b.sources.map((s) => <li key={s.provider}>{s.provider}: {s.health === "ok" ? "OK" : "chưa kết nối"}{s.last_sync_at ? ` · ${fmtDateTime(s.last_sync_at)}` : ""}</li>)}</ul>
            <p className="muted">Email: {b.email?.note}</p></section>
        </>
      )}
      {reports.length > 1 && <section className="card"><h2>Lưu trữ</h2><ul className="list">{reports.slice(1).map((x) => <li key={x.id}>{new Date(x.report_date).toLocaleDateString("vi-VN")}</li>)}</ul></section>}
    </>
  );
}
