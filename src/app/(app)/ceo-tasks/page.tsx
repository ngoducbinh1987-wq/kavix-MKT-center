import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { Flash, PageHead, When, Empty } from "@/components/ui";
import { Linkify } from "@/components/Linkify";
import { AutoRefresh } from "@/components/AutoRefresh";
import { QuickTask } from "../tasks/QuickTask";
import { listAssignments, type AssignmentRow as Row } from "@/core/ceo-assignments";

type SP = Promise<Record<string, string | string[] | undefined>>;
type State = "doing" | "waiting" | "overdue" | "done" | "partial" | "closed" | "cancelled" | "none";
const STATE: Record<State, { label: string; cls: string }> = {
  doing: { label: "Đang làm", cls: "info" },
  waiting: { label: "Chờ anh", cls: "warn" },
  overdue: { label: "Quá hẹn", cls: "bad" },
  done: { label: "Đã xong", cls: "ok" },
  partial: { label: "Xong một phần", cls: "warn" },
  closed: { label: "Đã đóng, không có việc chạy", cls: "" },
  cancelled: { label: "Đã hủy", cls: "" },
  none: { label: "Chưa có kết quả", cls: "bad" },
};
function stateOf(r: Row, now: number): State {
  const outcome = r.reports.findLast((x) => x.outcome)?.outcome; // kết quả CEO thật sự nhận được, khác với "các bước đã chạy xong"
  if (r.status === "done" && outcome && outcome !== "full") return outcome;
  if (r.status === "done") return r.total === 0 ? "closed" : r.done === r.total ? "done" : r.done === 0 && r.cancelled > 0 ? "cancelled" : "partial";
  if (r.waiting > 0 || r.blocked > 0 || r.review > 0) return "waiting";
  if (r.eta && new Date(r.eta).getTime() < now) return "overdue";
  return "doing";
}

/** CEO 07/12/2026: mục theo dõi riêng các việc CEO giao cho A01, kèm toàn bộ báo cáo A01 gửi lại. */
export default async function CeoTasksPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("task.read");
  const f = typeof sp.f === "string" ? sp.f : "";
  const rows = await db(u, (c) => listAssignments(c));
  const now = Date.now();
  const withState = rows.map((r) => ({ ...r, state: stateOf(r, now) }));
  const count = (s: State[]) => withState.filter((r) => s.includes(r.state)).length;
  const shown = f === "open" ? withState.filter((r) => r.status === "open")
    : f === "waiting" ? withState.filter((r) => r.state === "waiting")
    : f === "overdue" ? withState.filter((r) => r.state === "overdue")
    : f === "done" ? withState.filter((r) => r.status === "done")
    : withState;
  const tab = (key: string, label: string, n: number) => (
    <Link className={`btn small ${f === key ? "primary" : ""}`} href={key ? `/ceo-tasks?f=${key}` : "/ceo-tasks"}>{label} ({n})</Link>
  );

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={withState.some((r) => r.state === "doing")} />
      <PageHead title="Việc CEO giao" sub="Mỗi việc anh giao cho Giám đốc AI (A01) và toàn bộ báo cáo A01 gửi lại: nhận việc, tiến độ, kết quả có số liệu." />

      <div className="kpis card">
        <div><span className="muted">Đang làm</span><b>{count(["doing"])}</b></div>
        <div><span className="muted">Chờ anh duyệt / xử lý</span><b>{count(["waiting"])}</b></div>
        <div><span className="muted">Quá hẹn</span><b>{count(["overdue"])}</b></div>
        <div><span className="muted">Đã xong</span><b>{count(["done", "partial", "closed", "cancelled", "none"])}</b></div>
      </div>

      {can(u.role, "task.create") && <QuickTask />}

      <details className="card">
        <summary><b>A01 xử lý việc anh giao thế nào</b></summary>
        <ol style={{ margin: "8px 0 0 18px", lineHeight: 1.6 }}>
          <li><b>Nhận việc → báo ngay:</b> phương án, việc đã giao cho Agent nào, đề xuất chờ anh duyệt, dự kiến xong, giờ báo cáo lại.</li>
          <li><b>Việc tự làm được</b> (viết bài SEO, tìm đại lý, nghiên cứu, báo cáo) → A01 giao Agent chạy ngay trong ngân sách AI đã duyệt.</li>
          <li><b>Việc cần quyền anh</b> (chi tiền, quảng cáo, liên hệ khách, giá, gửi ra ngoài) → A01 lập sẵn đề xuất trong Phê duyệt; anh duyệt là chạy, không phải gõ lại.</li>
          <li><b>Thiếu thông tin</b> → A01 tự lấy từ dữ liệu thật (Search Console, CRM, kho kiến thức); vẫn thiếu mới hỏi anh, nêu rõ cần gì.</li>
          <li><b>Đến hẹn chưa xong</b> → báo lý do, việc cần anh gỡ và giờ xong mới (không dày hơn 4 giờ/lần). <b>Xong</b> → báo cáo kết quả kèm số liệu.</li>
        </ol>
      </details>

      <div className="row" style={{ marginBottom: 8, flexWrap: "wrap" }}>
        {tab("", "Tất cả", withState.length)}
        {tab("open", "Đang mở", withState.filter((r) => r.status === "open").length)}
        {tab("waiting", "Chờ anh", count(["waiting"]))}
        {tab("overdue", "Quá hẹn", count(["overdue"]))}
        {tab("done", "Đã xong", count(["done", "partial", "closed", "cancelled", "none"]))}
      </div>

      <section className="card">
        {shown.length === 0 ? <Empty>Chưa có việc nào ở mục này</Empty> : (
          <ul className="list">
            {shown.map((r) => {
              const last = r.reports[r.reports.length - 1];
              const st = STATE[r.state];
              return (
                <li key={r.task_id}>
                  <div className="row between" style={{ alignItems: "flex-start", gap: 8 }}>
                    <Link href={`/tasks/${r.task_id}`} className="item-title" style={{ minWidth: 0 }}>{r.request}</Link>
                    <span className={`chip ${st.cls}`} style={{ flexShrink: 0 }}>{st.label}</span>
                  </div>
                  <div className="muted" style={{ marginTop: 2 }}>
                    Giao <When d={r.created_at} />
                    {r.status === "done" ? <> · xong <When d={r.closed_at} /></> : r.eta ? <> · dự kiến xong <When d={r.eta} /></> : null}
                    {r.total > 0 && <> · {r.done}/{r.total} bước xong{r.failed ? `, ${r.failed} lỗi` : ""}{r.cancelled ? `, ${r.cancelled} bị hủy` : ""}{r.blocked ? `, ${r.blocked} bị chặn` : ""}</>}
                    {r.waiting > 0 && <> · {r.waiting} việc chờ anh duyệt</>}
                    {r.review > 0 && <> · {r.review} kết quả chờ anh xem</>}
                    {r.status === "open" && <> · báo cáo tiếp <When d={r.next_report_at} /></>}
                    {r.thread_id && <> · <Link href={`/chat?t=${r.thread_id}`}>Trao đổi với A01 →</Link></>}
                  </div>
                  {last && (
                    <details style={{ marginTop: 6 }}>
                      <summary>Báo cáo mới nhất: <b>{last.title}</b> <When d={last.at} /> {r.reports.length > 1 && <span className="muted">· {r.reports.length} báo cáo</span>}</summary>
                      <p style={{ whiteSpace: "pre-line", marginTop: 6 }}><Linkify text={last.text} /></p>
                      {r.reports.length > 1 && <Link href={`/tasks/${r.task_id}`}>Xem tất cả {r.reports.length} báo cáo →</Link>}
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
