/** Trao đổi công việc dạng chat giữa CEO và đội AI (CEO 07/12/2026).
 *  - Mỗi việc CEO giao (W10) có một cuộc trao đổi: yêu cầu của CEO + mọi báo cáo của A01 + tin CEO trả lời.
 *  - CEO nhắn → A01 xử lý (việc W20): trả lời, giao thêm việc, cho chạy lại việc bị chặn kèm chỉ đạo, hủy việc, ghi nhớ chỉ đạo.
 *  - Agent vướng mắc cần CEO quyết → nhắn vào cuộc trao đổi của việc đó (hoặc cuộc trao đổi riêng của Agent). */
import type { PoolClient } from "pg";
import { createWorkflowRun } from "./workflows";
import { AppError } from "@/lib/util";
import { CHARTERS } from "@/agents/charter";

export const ROLE = Object.fromEntries(CHARTERS.map((x) => [x.id, x.role])) as Record<string, string>;
export const authorName = (a: string, users: Record<string, string> = {}) =>
  a.startsWith("agent:") ? `${a.slice(6)}${ROLE[a.slice(6)] ? ` · ${ROLE[a.slice(6)]}` : ""}` : a.startsWith("user:") ? users[a.slice(5)] ?? "CEO" : "Hệ thống";

export interface Thread { id: string; org_id: string; subject: string; kind: string; task_id: string | null; agent_id: string | null; status: string; awaiting: string | null; ceo_unread: number; created_at: Date; last_message_at: Date }
export interface Message { id: string; thread_id: string; author: string; kind: string; body: string; ref_task_id: string | null; meta: Record<string, unknown>; created_at: Date }

/** Thread of a CEO assignment (created on first use). */
export async function threadForAssignment(c: PoolClient, orgId: string, taskId: string, subject: string, createdBy: string): Promise<string> {
  const ex = (await c.query("select thread_id from kmc.ceo_assignments where task_id = $1 and thread_id is not null", [taskId])).rows[0]?.thread_id as string | undefined;
  if (ex) return ex;
  const r = await c.query(
    `insert into kmc.threads (org_id, subject, kind, task_id, created_by) values ($1, $2, 'assignment', $3, $4)
     on conflict (org_id, task_id) where task_id is not null do update set subject = kmc.threads.subject returning id`,
    [orgId, subject.slice(0, 200), taskId, createdBy]);
  return r.rows[0].id as string;
}

/** An agent's own thread (for blockers not tied to a CEO assignment). */
export async function threadForAgent(c: PoolClient, orgId: string, agentId: string): Promise<string> {
  const r = await c.query(
    `insert into kmc.threads (org_id, subject, kind, agent_id, created_by) values ($1, $2, 'agent', $3, $4)
     on conflict (org_id, agent_id) where kind = 'agent' do update set status = 'open' returning id`,
    [orgId, `${agentId}${ROLE[agentId] ? ` · ${ROLE[agentId]}` : ""} — vướng mắc cần anh`, agentId, `agent:${agentId}`]);
  return r.rows[0].id as string;
}

/** Post a message. Agent messages count as unread for the CEO; `awaiting` says who must answer next. */
export async function postMessage(c: PoolClient, m: { orgId: string; threadId: string; author: string; body: string; kind?: Message["kind"]; refTaskId?: string | null; meta?: Record<string, unknown>; unread?: boolean }): Promise<string> {
  const fromAgent = !m.author.startsWith("user:");
  const r = await c.query(
    `insert into kmc.thread_messages (org_id, thread_id, author, kind, body, ref_task_id, meta) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [m.orgId, m.threadId, m.author, m.kind ?? "text", m.body.slice(0, 12000), m.refTaskId ?? null, JSON.stringify(m.meta ?? {})]);
  await c.query(
    `update kmc.threads set last_message_at = now(), status = 'open',
       ceo_unread = case when $2 then ceo_unread + $3 else 0 end,
       awaiting = case when $2 then (case when $4 = 'question' then 'ceo' else null end) else 'agent' end
     where id = $1`,
    [m.threadId, fromAgent, m.unread === false ? 0 : 1, m.kind ?? "text"]);
  return r.rows[0].id as string;
}

/** Where an agent's blocker goes: the thread of the CEO assignment the task belongs to, else the agent's own thread. */
export async function threadForTask(c: PoolClient, orgId: string, taskId: string, agentId: string | null): Promise<string> {
  const a = (await c.query(
    `select a.thread_id, a.task_id, a.request from kmc.tasks t
       join kmc.tasks r on r.id = t.root_id
       join kmc.ceo_assignments a on a.task_id = r.parent_id
      where t.id = $1`, [taskId])).rows[0] as { thread_id: string | null; task_id: string; request: string } | undefined;
  if (a) return a.thread_id ?? threadForAssignment(c, orgId, a.task_id, a.request, "agent:A01");
  return threadForAgent(c, orgId, agentId ?? "A01");
}

/** CEO writes in a thread (or starts a new one = new assignment). A01 picks it up within the next worker tick. */
export async function ceoMessage(c: PoolClient, who: { orgId: string; userId: string }, input: { threadId?: string | null; body: string }): Promise<{ threadId: string; newAssignment?: string }> {
  const body = input.body.trim();
  if (body.length < 2) throw new AppError("EMPTY", "Hãy nhập nội dung");
  const author = `user:${who.userId}`;
  if (!input.threadId) {
    // New conversation = new assignment for A01 (same path as "Giao việc"); the thread is created with it.
    const run = await createWorkflowRun(c, { orgId: who.orgId, workflowId: "W10", params: { request: body.slice(0, 2000), priority: "ceo" }, createdBy: author, ownerUserId: who.userId });
    const threadId = (await c.query(
      `insert into kmc.threads (org_id, subject, kind, task_id, created_by, awaiting) values ($1,$2,'assignment',$3,$4,'agent') returning id`,
      [who.orgId, body.slice(0, 200), run.rootId, author])).rows[0].id as string;
    await postMessage(c, { orgId: who.orgId, threadId, author, body });
    return { threadId, newAssignment: run.rootId };
  }
  const t = (await c.query("select id from kmc.threads where id = $1", [input.threadId])).rows[0];
  if (!t) throw new AppError("NOT_FOUND", "Không tìm thấy cuộc trao đổi", 404);
  const msgId = await postMessage(c, { orgId: who.orgId, threadId: input.threadId, author, body });
  await createWorkflowRun(c, { orgId: who.orgId, workflowId: "W20", params: { thread_id: input.threadId, message_id: msgId, priority: "ceo" },
    createdBy: author, ownerUserId: who.userId, runKey: `chat:${msgId}`, title: `Trao đổi: ${body.slice(0, 60)}` });
  return { threadId: input.threadId };
}

export async function markRead(c: PoolClient, threadId: string) {
  await c.query("update kmc.threads set ceo_unread = 0 where id = $1 and ceo_unread <> 0", [threadId]);
}
