/* KMC V3 — Workflow tự động: n8n (thu thập, 0 đồng AI) + nhịp điều phối. */
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { WORKFLOW_LABEL, type SeoIssue } from "@/v3/automation";
import { v3Config } from "@/v3/config";
import { positionById } from "@/v3/positions";
import { addWatchAction, toggleWatchAction } from "@/app/actions/v3";
import { fmtDateTime } from "@/lib/util";
import { Flash, PageHead, Empty, Hidden } from "@/components/ui";

const ST: Record<string, [string, string]> = { success: ["Đạt", "ok"], partial: ["Một phần", "warn"], error: ["Lỗi", "bad"] };
export default async function AutomationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("ops.read");
  const d = await db(u, async (c) => {
    const q = async (s: string) => (await c.query(s)).rows;
    return {
      cfg: await v3Config(c),
      wf: await q(`select workflow_key k, count(*)::int runs, count(*) filter (where status = 'error')::int err, sum(items_new)::int fresh, sum(items_dup)::int dup, max(created_at) last, (array_agg(status order by created_at desc))[1] st, (array_agg(error order by created_at desc))[1] e
                     from kmc.automation_runs where created_at > now() - interval '7 days' group by 1`),
      hb: await q("select position_id, status, tasks_run, started_at, detail from kmc.orchestrator_heartbeats order by started_at desc limit 12"),
      watch: await q("select id, url, label, kind, enabled, last_checked_at, last_changed_at, last_error, fail_count from kmc.watched_pages order by kind, label"),
      seo: (await q("select detail, created_at from kmc.automation_runs where workflow_key = 'N05' and status = 'success' order by created_at desc limit 1"))[0] as { detail: { issues?: SeoIssue[] }; created_at: Date } | undefined,
      eng: (await q("select max(started_at) t from kmc.engine_runs"))[0]?.t as Date | null,
    };
  });
  const manage = can(u.role, "integration.manage");
  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Workflow tự động" sub={<>Điều phối: <b>{d.cfg.orchestrator === "paperclip" ? "Paperclip" : "KMC"}</b> · vòng tự chủ gần nhất {fmtDateTime(d.eng)}</>} />
      <section className="card">
        <h2>Quy trình n8n (7 ngày)</h2>
        <div className="table-wrap"><table><thead><tr><th>Quy trình</th><th>Lần gần nhất</th><th className="num">Lần chạy</th><th className="num">Mới</th><th className="num">Trùng</th><th className="num">Lỗi</th><th>Trạng thái</th></tr></thead>
          <tbody>{Object.entries(WORKFLOW_LABEL).map(([k, label]) => { const r = d.wf.find((x) => x.k === k); const [t, cls] = r ? ST[r.st] : k === "N00" || k === "N01" ? ["Không có lỗi", "ok"] : ["Chưa chạy", ""]; return (
            <tr key={k}><td>{label} <span className="muted">{k}</span>{r?.st === "error" && r.e && <div className="muted">{r.e}</div>}</td><td>{r ? fmtDateTime(r.last) : "—"}</td><td className="num">{r?.runs ?? 0}</td><td className="num">{r?.fresh ?? 0}</td><td className="num">{r?.dup ?? 0}</td><td className="num">{r?.err ?? 0}</td><td><span className={`chip ${cls}`}>{t}</span></td></tr>); })}</tbody></table></div>
      </section>
      <section className="card">
        <h2>Nhịp Paperclip</h2>
        {d.hb.length ? <div className="table-wrap"><table><thead><tr><th>Lúc</th><th>Vị trí</th><th>Kết quả</th><th className="num">Việc chạy</th><th>Ghi chú</th></tr></thead><tbody>{d.hb.map((h, i) => <tr key={i}><td>{fmtDateTime(h.started_at)}</td><td>{positionById(h.position_id ?? "")?.name ?? "—"}</td><td><span className={`chip ${h.status === "done" ? "ok" : h.status === "failed" ? "bad" : ""}`}>{h.status === "done" ? "Xong" : h.status === "failed" ? "Lỗi" : h.status === "ignored" ? "Bỏ qua" : "Đang chạy"}</span></td><td className="num">{h.tasks_run}</td><td className="muted">{h.detail?.error ?? (h.detail?.notes ?? []).join("; ")}</td></tr>)}</tbody></table></div>
          : <Empty>Chưa có. KMC đang tự điều phối.</Empty>}
      </section>
      <section className="card">
        <h2>Kiểm tra website {d.seo && <span className="muted">({fmtDateTime(d.seo.created_at)})</span>}</h2>
        {d.seo?.detail.issues?.length ? <ul className="list">{d.seo.detail.issues.slice(0, 20).map((i, k) => <li key={k}><span className={`chip ${i.level === "cao" ? "bad" : i.level === "vừa" ? "warn" : ""}`}>{i.level}</span> {i.text} <a href={i.url} target="_blank" rel="noopener noreferrer" className="muted">{i.url.replace(/^https?:\/\/(www\.)?kavix\.vn/, "") || "/"}</a></li>)}</ul> : <Empty>{d.seo ? "Không có lỗi." : "Chưa chạy lần nào."}</Empty>}
      </section>
      <section className="card">
        <h2>Trang đang theo dõi</h2>
        {d.watch.length ? <ul className="list">{d.watch.map((w) => <li key={w.id}><span className="item-title">{w.label}</span> <span className="chip">{{ competitor: "Đối thủ", regulation: "Quy chuẩn", feed: "Tin RSS", own_site: "KAVIX" }[w.kind as string]}</span>{w.fail_count >= 3 && <span className="chip bad">Lỗi {w.fail_count} lần</span>}<div className="muted"><a href={w.url} target="_blank" rel="noopener noreferrer">{w.url}</a> · xem lần cuối {w.last_checked_at ? fmtDateTime(w.last_checked_at) : "chưa"}{w.last_changed_at ? ` · đổi ${fmtDateTime(w.last_changed_at)}` : ""}</div>
          {manage && <form action={toggleWatchAction}><Hidden name="id" value={w.id} /><button className="small">{w.enabled ? "Tạm dừng" : "Bật lại"}</button></form>}</li>)}</ul> : <Empty>Chưa có trang nào.</Empty>}
        {manage && <form action={addWatchAction} className="row" style={{ marginTop: 10 }}>
          <input type="url" name="url" required placeholder="https://…" aria-label="Địa chỉ trang" style={{ flex: "2 1 200px" }} /><input type="text" name="label" required maxLength={80} placeholder="Tên gọi" aria-label="Tên gọi" style={{ flex: "1 1 120px" }} />
          <select name="kind" aria-label="Loại" style={{ flex: "1 1 110px" }}><option value="competitor">Đối thủ</option><option value="regulation">Quy chuẩn</option><option value="feed">Tin RSS</option></select><button className="small primary">Theo dõi</button></form>}
      </section>
    </>
  );
}
