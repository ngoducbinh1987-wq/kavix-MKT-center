import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { cancelTaskAction, retryTaskAction, reviewTaskAction } from "@/app/actions/core";
import { Flash, PageHead, Chip, TASK_STATUS, When, ModeChip, BackLink, Hidden } from "@/components/ui";
import { fmtVnd } from "@/lib/util";
import type { AgentOutput } from "@/core/ai/schema";
import { AutoRefresh } from "@/components/AutoRefresh";

type P = Promise<{ id: string }>;
type SP = Promise<Record<string, string | string[] | undefined>>;
/** Links inside A01's report text → clickable (same-app links open in place). */
function linkify(text: string) {
  return text.split(/(https?:\/\/[^\s]+)/g).map((part, i) => (/^https?:\/\//.test(part) ? <a key={i} href={part} target={part.includes("kavix-mkt-center") ? undefined : "_blank"} rel="noopener">{part.replace(/^https?:\/\/kavix-mkt-center\.vercel\.app/, "")}</a> : part));
}
const stepCls = (s: string) => (s === "succeeded" ? "ok" : s === "failed" || s === "blocked" ? "bad" : s === "needs_review" ? "warn" : s === "running" || s === "queued" ? "run" : "");

export default async function TaskDetail({ params, searchParams }: { params: P; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requirePage("task.read");
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await db(u, async (c) => {
    const root = (await c.query("select * from kmc.tasks where id = $1", [id])).rows[0];
    if (!root) return null;
    const rootId = root.root_id ?? root.id;
    const tasks = (await c.query("select * from kmc.tasks where root_id = $1 order by created_at", [rootId])).rows;
    const ids = tasks.map((t) => t.id);
    const runs = (await c.query("select * from kmc.agent_runs where task_id = any($1) order by started_at", [ids])).rows;
    const arts = (await c.query("select id, task_id, kind, title, created_at from kmc.artifacts where task_id = any($1) order by created_at", [ids])).rows;
    const children = (await c.query("select distinct on (t.root_id) t.root_id, r.workflow_id, r.title from kmc.tasks t join kmc.tasks r on r.id = t.root_id where t.parent_id = any($1) and t.root_id <> $2", [ids, rootId])).rows;
    const parent = root.parent_id ? (await c.query("select root_id, title from kmc.tasks where id = $1", [root.parent_id])).rows[0] : null;
    const content = (await c.query("select id, title, status from kmc.content_items where task_id = any($1)", [ids])).rows;
    const assign = (await c.query("select status, eta, next_report_at, reports from kmc.ceo_assignments where task_id = $1", [rootId])).rows[0] as
      { status: string; eta: Date | null; next_report_at: Date; reports: { kind: string; at: string; title: string; text: string }[] } | undefined;
    return { root: tasks[0], tasks, runs, arts, children, parent, content, assign };
  });
  if (!d) notFound();
  const totalCost = d.runs.reduce((s, r) => s + Number(r.cost_vnd ?? 0), 0);
  const open = d.tasks.some((t) => ["queued", "running", "blocked", "needs_review"].includes(t.status));

  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/tasks">Nhiệm vụ</BackLink>
      <AutoRefresh active={d.tasks.some((t) => t.status === "queued" || t.status === "running")} />
      <PageHead title={`${d.root.workflow_id} · ${d.root.title}`} sub={<>Tạo <When d={d.root.created_at} /> · hạn <When d={d.root.due_at} /> · chi phí AI {fmtVnd(totalCost)}</>}>
        {open && can(u.role, "task.cancel") && (
          <form action={cancelTaskAction}><Hidden name="id" value={d.root.id} /><button className="small danger">Hủy chuỗi việc</button></form>
        )}
      </PageHead>
      {d.parent && <p className="muted">Thuộc kế hoạch: <Link href={`/tasks/${d.parent.root_id}`}>{d.parent.title}</Link></p>}
      {d.root.input_json && Object.keys(d.root.input_json).length > 0 && (
        <details className="card tight"><summary>Đầu vào</summary><pre className="mono" style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify({ ...d.root.input_json, csv_text: d.root.input_json.csv_text ? `(${String(d.root.input_json.csv_text).length} ký tự CSV)` : undefined }, null, 1)}</pre></details>
      )}

      {d.assign && (
        <section className="card">
          <div className="row between">
            <h2>Báo cáo của Giám đốc AI cho CEO</h2>
            <span className="muted">{d.assign.status === "done" ? "Đã báo cáo kết quả" : <>Dự kiến xong <When d={d.assign.eta} /> · báo cáo tiếp <When d={d.assign.next_report_at} /></>}</span>
          </div>
          {[...d.assign.reports].reverse().map((r, i) => (
            <details key={r.at + i} open={i === 0} className="step">
              <summary><b>{r.title}</b> <span className="muted"><When d={r.at} /></span></summary>
              <p style={{ whiteSpace: "pre-line", marginTop: 6 }}>{linkify(r.text)}</p>
            </details>
          ))}
        </section>
      )}

      <section className="card">
        <h2>Các bước</h2>
        {d.tasks.map((t) => {
          const o = t.output_json as AgentOutput | null;
          const runs = d.runs.filter((r) => r.task_id === t.id);
          return (
            <div key={t.id} className={`step ${stepCls(t.status)}`}>
              <div className="row between">
                <div className="item-title">{t.agent_id} · {t.title}</div>
                <Chip map={TASK_STATUS} value={t.status} />
              </div>
              <div className="muted">Lần thử {t.attempts}/{t.max_attempts}{t.qa_rounds ? ` · vòng sửa ${t.qa_rounds}` : ""} · hạn <When d={t.due_at} /></div>
              {o?.summary && <p style={{ marginTop: 4, whiteSpace: "pre-line" }}>{o.summary}</p>}
              {!o && t.last_error && <p className="muted" style={{ wordBreak: "break-word" }}>{t.last_error}</p>}
              {o?.missing_inputs?.length ? <div className="banner warn" style={{ marginTop: 6 }}><b>Cần bổ sung:</b><ul style={{ margin: "4px 0 0 16px" }}>{o.missing_inputs.map((m, i) => <li key={i}>{m}</li>)}</ul></div> : null}
              {o?.warnings?.length ? <details><summary className="muted">{o.warnings.length} lưu ý</summary><ul>{o.warnings.map((w, i) => <li key={i} className="muted" style={{ wordBreak: "break-word" }}>{w}</li>)}</ul></details> : null}
              {o?.proposed_actions?.length ? <details open={t.status !== "succeeded"}><summary className="muted">{o.proposed_actions.length} đề xuất (chỉ đề xuất, không tự thực hiện)</summary><ul>{o.proposed_actions.map((a, i) => <li key={i}>{a.description} {a.owner_role && <span className="muted">· {a.owner_role}</span>}</li>)}</ul></details> : null}
              {runs.length > 0 && (
                <div className="row" style={{ marginTop: 4 }}>
                  {runs.map((r) => (
                    <span key={r.id} className="muted" title={r.error_message ?? ""}>
                      <ModeChip mode={r.mode} /> {r.status}{r.error_code ? ` (${r.error_code})` : ""}{r.input_tokens ? ` · ${r.input_tokens}+${r.output_tokens} tok` : ""}{Number(r.cost_vnd) ? ` · ${fmtVnd(r.cost_vnd)}` : ""}{r.latency_ms ? ` · ${(r.latency_ms / 1000).toFixed(1)}s` : ""}
                    </span>
                  ))}
                </div>
              )}
              <div className="row" style={{ marginTop: 6 }}>
                {["failed", "blocked"].includes(t.status) && can(u.role, "task.retry") && (
                  <form action={retryTaskAction}><Hidden name="id" value={t.id} /><Hidden name="back" value={`/tasks/${d.root.id}`} /><button className="small">Chạy lại</button></form>
                )}
                {t.status === "needs_review" && can(u.role, "task.review") && (
                  <>
                    <form action={reviewTaskAction}><Hidden name="id" value={t.id} /><Hidden name="decision" value="accept" /><Hidden name="back" value={`/tasks/${d.root.id}`} /><button className="small primary">Chấp nhận kết quả</button></form>
                    <form action={reviewTaskAction}><Hidden name="id" value={t.id} /><Hidden name="decision" value="rerun" /><Hidden name="back" value={`/tasks/${d.root.id}`} /><button className="small">Chạy lại bước này</button></form>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </section>

      {(d.arts.length > 0 || d.children.length > 0 || d.content.length > 0) && (
        <section className="card">
          <h2>Kết quả</h2>
          <ul className="list">
            {d.children.map((ch) => <li key={ch.root_id}>Chuỗi việc con: <Link href={`/tasks/${ch.root_id}`}>{ch.workflow_id} · {ch.title}</Link></li>)}
            {d.content.map((ci) => <li key={ci.id}>Nội dung: <Link href={`/content/${ci.id}`}>{ci.title}</Link></li>)}
            {d.arts.map((a) => (
              <li key={a.id}>
                <span className="chip">{a.kind}</span> {a.title} <When d={a.created_at} />{" "}
                <a href={`/api/artifacts/${a.id}`} target="_blank" rel="noopener">Xem JSON</a>
                {a.kind === "sales_export" && <> · <a href={`/api/artifacts/${a.id}?format=csv`}>Tải CSV</a></>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
