/* KMC V3 — Tổng quan CEO: trả lời ngay 7 câu hỏi (kết quả, cơ hội, nhân sự, hôm nay, chi phí, việc cần quyết, kế hoạch). Chỉ SQL, không gọi AI. */
import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { homeFor } from "@/lib/menu";
import { ceoView } from "@/v3/ceo";
import { fmtVnd, fmtDateTime } from "@/lib/util";
import { Flash, PageHead, Empty, ACTION_LABEL } from "@/components/ui";
import { Meter, SIGNAL_KIND, daysLeft } from "@/components/v3";
import { positionOf } from "@/v3/positions";
import { QuickTask } from "./tasks/QuickTask";

type SP = Promise<Record<string, string | string[] | undefined>>;
const num = (n: number) => Math.round(n).toLocaleString("vi-VN");

export default async function CeoHome({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage();
  const home = homeFor(u.role);   // vai trò không có Tổng quan (Sales, Kỹ thuật) → trang chính của vai trò, giữ thông báo từ chối
  if (home !== "/") redirect(typeof sp.denied === "string" ? `${home}?denied=${encodeURIComponent(sp.denied)}` : home);
  const d = await db(u, async (c) => ((await c.query("select to_regclass('kmc.positions') t")).rows[0].t ? ceoView(c) : null));
  if (!d) redirect("/system");   // database chưa lên 0030 → giữ màn hình V2.3
  const m = d.money, un = m.units;
  const wastePct = un.total > 0 ? Math.round(((un.waste + un.evals) / un.total) * 100) : 0;
  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Tổng quan" sub="Marketing KAVIX đang tạo ra gì, tốn bao nhiêu, anh cần quyết gì.">
        <Link className="btn small" href="/reports">Báo cáo</Link>
      </PageHead>

      <div className="grid kpi" style={{ marginBottom: 12 }}>
        {d.results.map((k) => (
          <Link href={k.link} className="kpi-card link" key={k.label}>
            <div className="label">{k.label}</div>
            <div className={`value ${k.value === null ? "na" : ""}`}>{k.value === null ? "N/A" : k.unit === "vnd" ? fmtVnd(k.value) : num(k.value)}</div>
            <div className="src">{k.note}</div>
          </Link>
        ))}
      </div>

      <div className="grid two">
        <section className={`card ${d.decisions.length ? "attention" : ""}`}>
          <div className="row between"><h2>Cần anh quyết ({d.decisions.length})</h2><Link href="/approvals" className="muted">Tất cả →</Link></div>
          {d.decisions.length ? <ul className="list">{d.decisions.slice(0, 5).map((a) => (
            <li key={a.id}><Link href={`/approvals/${a.id}`} className="item-title">{a.summary}</Link><div className="muted">{ACTION_LABEL[a.action_type] ?? a.action_type} · còn {daysLeft(a.expires_at)}</div></li>
          ))}</ul> : <Empty>Không có việc nào chờ anh.</Empty>}
        </section>
        <section className="card">
          <div className="row between"><h2>Mục tiêu tuần này</h2><Link href="/goals" className="muted">Chi tiết →</Link></div>
          {d.kpi.map((k) => (
            <div key={k.key} style={{ marginBottom: 8 }}>
              <div className="row between"><Link href={k.link}>{k.label}</Link><b>{num(k.actual)} / {num(k.target)}</b></div>
              <Meter value={k.actual} max={k.target} good />
              {k.note && <small className="muted">{k.note}</small>}
            </div>
          ))}
        </section>
      </div>

      <section className="card">
        <div className="row between"><h2>Cơ hội kinh doanh mới</h2><Link href="/director#signals" className="muted">Xem hết →</Link></div>
        {d.opportunities.length ? <ul className="list">{d.opportunities.map((o) => (
          <li key={o.id}><div className="item-title"><span className="chip info">{SIGNAL_KIND[o.kind] ?? o.kind}</span> {o.title}{o.province ? ` — ${o.province}` : ""}</div>
            <div>{o.action}</div>
            <div className="muted">{positionOf(o.route_agent)?.name ?? o.route_agent} · hạn {fmtDateTime(o.due_at)} · tin cậy {Math.round(o.confidence * 100)}% · <a href={o.source_url} target="_blank" rel="noopener noreferrer">nguồn</a></div></li>
        ))}</ul> : <Empty>Chưa có cơ hội mới đủ tin cậy (từ 50%).</Empty>}
      </section>

      <div className="grid two">
        <section className="card">
          <div className="row between"><h2>Hôm nay đã xong ({d.today_count})</h2><Link href="/tasks" className="muted">Việc →</Link></div>
          {d.today.length ? <ul className="list">{d.today.slice(0, 5).map((t, i) => (
            <li key={i}><Link href={`/tasks/${t.root_id}`} className="item-title">{t.title}</Link><div className="muted">{positionOf(t.agent_id)?.name ?? t.agent_id}{t.summary ? ` · ${t.summary.slice(0, 160)}` : ""}</div></li>
          ))}</ul> : <Empty>Hôm nay chưa có việc nào hoàn thành.</Empty>}
        </section>
        <section className="card">
          <h2>Kế hoạch tiếp theo {d.next_label && <span className="muted">({d.next_label})</span>}</h2>
          {d.next.length ? <ul className="list">{d.next.map((p, i) => (
            <li key={i}>{p.task}<div className="muted">{p.role === "ceo" ? <b>Anh</b> : p.agent}{p.due ? ` · hạn ${p.due.slice(8, 10)}/${p.due.slice(5, 7)}` : ""}{p.auto ? " · AI tự làm" : ""}</div></li>
          ))}</ul> : <Empty>CMO AI lập kế hoạch ngày sau 06:00.</Empty>}
        </section>
      </div>

      <section className="card">
        <div className="row between"><h2>Chi phí AI</h2><Link href="/analytics/cost" className="muted">Chi tiết →</Link></div>
        <div className="kpis">
          <div><b>{fmtVnd(m.month)}</b><span>tháng này{m.month_cap ? ` / ${fmtVnd(m.month_cap)}` : ""}</span></div>
          <div><b>{fmtVnd(m.day)}</b><span>hôm nay{m.day_cap ? ` / ${fmtVnd(m.day_cap)}` : ""}</span></div>
          <div><b>{un.per_qualified_lead === null ? "N/A" : fmtVnd(un.per_qualified_lead)}</b><span>mỗi lead đủ điều kiện</span></div>
          <div><b>{un.per_article === null ? "N/A" : fmtVnd(un.per_article)}</b><span>mỗi bài đã đăng</span></div>
          <div><b>{un.per_task === null ? "N/A" : fmtVnd(un.per_task)}</b><span>mỗi việc hoàn thành</span></div>
          <div><b className={wastePct > 20 ? "bad-text" : ""}>{wastePct}%</b><span>không ra kết quả (lỗi + tự kiểm tra)</span></div>
        </div>
        {m.month_cap ? <Meter value={m.month} max={m.month_cap} /> : null}
      </section>

      <section className="card">
        <div className="row between"><h2>Nhân sự AI</h2><Link href="/team" className="muted">Chi tiết →</Link></div>
        <div className="table-wrap"><table>
          <thead><tr><th>Vị trí</th><th className="num">Việc xong (30 ngày)</th><th className="num">Đang vướng</th><th className="num">Chi tháng</th><th>Hạn mức vị trí</th></tr></thead>
          <tbody>{d.team.map((t) => (
            <tr key={t.position_id}><td><Link href={`/team#${t.position_id}`}><b>{t.name}</b></Link></td><td className="num">{t.done_30d}</td><td className="num">{t.stuck_30d}</td><td className="num">{fmtVnd(t.cost_month)}</td><td style={{ minWidth: 90 }}><Meter value={t.cost_month} max={t.month_cap_vnd} /></td></tr>
          ))}</tbody>
        </table></div>
      </section>

      {can(u.role, "task.create") && <QuickTask />}
      <p className="muted"><Link href="/system">Tình trạng hệ thống và nguồn dữ liệu →</Link></p>
    </>
  );
}
