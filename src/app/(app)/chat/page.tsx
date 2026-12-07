import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { Flash, PageHead, When, Empty, Hidden } from "@/components/ui";
import { Linkify } from "@/components/Linkify";
import { AutoRefresh } from "@/components/AutoRefresh";
import { chatSendAction } from "@/app/actions/chat";
import { authorName, markRead, type Message, type Thread } from "@/core/threads";

type SP = Promise<Record<string, string | string[] | undefined>>;
type Row = Thread & { last_body: string | null; last_author: string | null };

/** CEO 07/12/2026: trao đổi công việc với A01 và các nhân viên AI như chat. */
export default async function ChatPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("task.read");
  const t = typeof sp.t === "string" && /^[0-9a-f-]{36}$/.test(sp.t) ? sp.t : null;
  const d = await db(u, async (c) => {
    const threads = (await c.query(
      `select th.*, m.body last_body, m.author last_author from kmc.threads th
         left join lateral (select body, author from kmc.thread_messages where thread_id = th.id order by created_at desc limit 1) m on true
        order by th.last_message_at desc limit 100`)).rows as Row[];
    const users = Object.fromEntries((await c.query("select id, full_name from kmc.users")).rows.map((x) => [x.id, x.full_name]));
    if (!t) return { threads, users, thread: null, msgs: [] as Message[], assign: [] as { task_id: string; request: string; status: string }[], pending: false };
    const thread = threads.find((x) => x.id === t) ?? null;
    const msgs = thread ? ((await c.query("select * from kmc.thread_messages where thread_id = $1 order by created_at", [t])).rows as Message[]) : [];
    const assign = thread ? (await c.query("select task_id, request, status from kmc.ceo_assignments where thread_id = $1 order by created_at", [t])).rows : [];
    // A01 still working on the CEO's last message?
    const pending = thread ? ((await c.query(
      "select 1 from kmc.tasks where workflow_id = 'W20' and input_json->>'thread_id' = $1 and status in ('queued','running') limit 1", [t])).rowCount ?? 0) > 0 : false;
    if (thread?.ceo_unread) await markRead(c, t);
    return { threads, users, thread, msgs, assign, pending };
  });
  const canSend = can(u.role, "task.create");
  const unread = d.threads.reduce((n, x) => n + x.ceo_unread, 0);

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={d.pending || d.thread?.awaiting === "agent"} />
      <PageHead title="Trao đổi" sub={`Giao việc và trao đổi với Giám đốc AI (A01); nhân viên AI vướng mắc sẽ nhắn anh ở đây.${unread ? ` ${unread} tin chưa đọc.` : ""}`} />
      <div className={`chat ${d.thread ? "has-thread" : ""}`}>
        <div className="chat-list card">
          {canSend && (
            <form action={chatSendAction} style={{ padding: 10, borderBottom: "1px solid var(--line)" }}>
              <textarea name="body" required minLength={2} maxLength={4000} rows={3} placeholder="Giao việc mới cho A01… (vd: chuẩn bị catalog cáp chống cháy để gửi nhà thầu PCCC)" style={{ width: "100%" }} />
              <button className="primary small" style={{ marginTop: 6 }}>Giao việc mới</button>
            </form>
          )}
          {d.threads.length === 0 ? <Empty>Chưa có cuộc trao đổi nào</Empty> : d.threads.map((x) => (
            <Link key={x.id} href={`/chat?t=${x.id}`} className={`th ${x.id === t ? "on" : ""}`}>
              <div className="th-top">
                <span className="th-sub">{x.kind === "agent" ? "⚑ " : ""}{x.subject}</span>
                {x.ceo_unread > 0 ? <span className="badge">{x.ceo_unread}</span> : <span className="muted" style={{ fontSize: 12, flexShrink: 0 }}><When d={x.last_message_at} /></span>}
              </div>
              <div className="th-snip">{x.awaiting === "ceo" ? "Chờ anh trả lời · " : ""}{x.last_author ? `${authorName(x.last_author, d.users)}: ` : ""}{(x.last_body ?? "").slice(0, 120)}</div>
            </Link>
          ))}
        </div>

        <section className="chat-thread card">
          {!d.thread ? <Empty>Chọn một cuộc trao đổi bên trái, hoặc giao việc mới.</Empty> : (
            <>
              <div className="row between" style={{ marginBottom: 8, gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <Link href="/chat" className="muted" style={{ fontSize: 13 }}>← Tất cả</Link>
                  <h2 style={{ margin: "2px 0 0" }}>{d.thread.subject}</h2>
                </div>
                <div className="muted" style={{ fontSize: 13, textAlign: "right" }}>
                  {d.assign.map((a, i) => <div key={a.task_id}><Link href={`/tasks/${a.task_id}`}>Việc {i + 1}: {a.status === "done" ? "đã xong" : "đang làm"}</Link></div>)}
                </div>
              </div>
              <div className="msgs">
                {d.msgs.map((m) => {
                  const me = m.author.startsWith("user:");
                  const long = m.kind === "report" && m.body.length > 700;
                  const acts = (m.meta?.actions as string[] | undefined) ?? [];
                  return (
                    <div key={m.id} className={`msg ${me ? "me" : m.kind}`}>
                      <div className="who">{authorName(m.author, d.users)} · <When d={m.created_at} />{m.kind === "question" ? " · cần anh trả lời" : ""}{m.ref_task_id && !me ? <> · <Link href={`/tasks/${m.ref_task_id}`}>xem việc</Link></> : null}</div>
                      {long ? (
                        <details><summary>{m.body.split("\n")[0]}</summary><Linkify text={m.body.split("\n").slice(1).join("\n")} /></details>
                      ) : <Linkify text={m.body} />}
                      {acts.length > 0 && <div className="acts">✓ Đã làm: {acts.join("; ")}</div>}
                    </div>
                  );
                })}
                {d.pending && <div className="msg"><div className="who">A01 · Giám đốc Marketing</div>Em đang xử lý tin của anh…</div>}
              </div>
              {canSend && (
                <form action={chatSendAction} className="composer">
                  <Hidden name="thread" value={d.thread.id} />
                  <textarea name="body" required minLength={2} maxLength={4000} placeholder="Trả lời A01: bổ sung thông tin, cho ý kiến, giao thêm việc…" />
                  <button className="primary">Gửi</button>
                </form>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}
