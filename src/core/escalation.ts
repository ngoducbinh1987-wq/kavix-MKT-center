/** Escalation chain (CEO 06/12/2026): agent → A01 decides operational blockers itself (core/autonomy.ts) → only what
 *  A01 may not decide (budget, price) becomes an approval item ("Vướng mắc") for the CEO.
 *  Human approvals left undecided for too long are also escalated to the CEO. Nothing is ever left as text only. */
import type { PoolClient } from "pg";
import { postMessage, threadForTask } from "./threads";
import { withOrg } from "@/lib/db";
import { sha256 } from "@/lib/util";
import { notificationBody, type AgentOutput } from "./ai/schema";
import { requestApproval } from "./approvals";
import { appUrl } from "./mailer";
import { a01Resolve, explainError, resumeAfterReconcile } from "./autonomy";

export const STALE_APPROVAL_HOURS = 24;
type Proposal = AgentOutput["proposed_actions"][number];
export interface RunnablePayload { workflow_id: string; params: Record<string, unknown> }

export interface EscalationPlan {
  escalate: boolean;
  runnable: { description: string; payload: RunnablePayload }[];   // started automatically when approved
  assign: { description: string; owner_role: string }[];          // handed to a person when approved
  waiting: string[];                                               // already sitting in the approval inbox
  retry: boolean;                                                  // approving = run the stuck step again
}

const asPayload = (p: Proposal): RunnablePayload | null => {
  const pl = p.payload as { workflow_id?: unknown; params?: unknown } | undefined;
  return pl && typeof pl.workflow_id === "string" ? { workflow_id: pl.workflow_id, params: (pl.params as Record<string, unknown>) ?? {} } : null;
};

/** Pure: decide what a stuck task needs from the next level. */
export function planEscalation(out: Pick<AgentOutput, "proposed_actions" | "missing_inputs">): EscalationPlan {
  const runnable: EscalationPlan["runnable"] = [];
  const assign: EscalationPlan["assign"] = [];
  const waiting: string[] = [];
  for (const p of out.proposed_actions) {
    const pl = asPayload(p);
    if (pl) runnable.push({ description: p.description, payload: pl });
    else if (p.type === "request_approval" && /\/approvals\/[0-9a-f-]{36}/.test(p.description)) waiting.push(p.description);
    else assign.push({ description: p.description, owner_role: p.owner_role ?? "ceo" });
  }
  // Only links to approvals that already exist → the decision is already in someone's inbox; do not duplicate it.
  const onlyWaiting = waiting.length > 0 && !runnable.length && !assign.length;
  return { escalate: !onlyWaiting, runnable, assign, waiting, retry: !runnable.length && !assign.length && !waiting.length };
}

export interface StuckTask { id: string; root_id: string; org_id: string; title: string; agent_id: string | null; workflow_id?: string | null }

/** Create (once) the "Vướng mắc" approval for a stuck task and notify the CEO. Returns the approval id or null. */
export async function escalateStuckTask(c: PoolClient, task: StuckTask, status: "blocked" | "needs_review" | "failed",
  out: Pick<AgentOutput, "summary" | "proposed_actions" | "missing_inputs">): Promise<string | null> {
  const plan = planEscalation(out);
  if (!plan.escalate) return null;
  // Phân cấp (CEO 06/12/2026): A01 tự chốt vướng mắc vận hành; chỉ việc ngân sách/giá mới lên CEO.
  const a01 = await a01Resolve(c, task, status, out);
  if (a01.handled) {
    // CEO 07/12/2026: blockers on work the CEO assigned are visible in that conversation, even when A01 settles them (FYI, no action needed).
    if (a01.action !== "retry" && a01.action !== "wait") {
      const inAssignment = (await c.query(
        `select a.thread_id from kmc.tasks t join kmc.tasks r on r.id = t.root_id join kmc.ceo_assignments a on a.task_id = r.parent_id where t.id = $1`, [task.id])).rows[0];
      if (inAssignment) {
        const threadId = await threadForTask(c, task.org_id, task.id, task.agent_id);
        const dup = (await c.query("select 1 from kmc.thread_messages where thread_id = $1 and ref_task_id = $2 and meta->>'fyi' = $3", [threadId, task.id, status])).rowCount;
        if (!dup) await postMessage(c, { orgId: task.org_id, threadId, author: `agent:${task.agent_id ?? "A01"}`, refTaskId: task.id, meta: { fyi: status },
          body: `Em vướng ở việc "${task.title}": ${(explainError(out.summary) ?? out.summary).slice(0, 500)}\nA01 đã xử lý: ${a01.reason}. Anh không cần làm gì; muốn chỉ đạo khác thì anh trả lời tại đây.` });
      }
    }
    return null;
  }
  const scope = { task_id: task.id, root_id: task.root_id, agent_id: task.agent_id, status, summary: out.summary.slice(0, 1500),
    missing: out.missing_inputs.slice(0, 8), runnable: plan.runnable.slice(0, 6), assign: plan.assign.slice(0, 6), waiting: plan.waiting.slice(0, 6), retry: plan.retry };
  const ap = await requestApproval(c, {
    orgId: task.org_id, actionType: "escalation", targetType: "task", targetId: task.id, hash: sha256(`${task.id}|${status}|${out.summary}`),
    scope, summary: `Vướng mắc (${task.agent_id ?? "hệ thống"}): ${task.title}`.slice(0, 200), requestedByAgent: task.agent_id ?? "system", ttlHours: 24 * 7,
  });
  if (!ap.duplicate) {
    const plain = explainError(out.summary);
    const body = notificationBody({ summary: plain ? `${plain}\n\nMã lỗi: ${out.summary}` : out.summary, proposed_actions: out.proposed_actions, missing_inputs: out.missing_inputs })
      + `\n\nĐã chuyển lên CEO quyết: ${appUrl()}/approvals/${ap.id}`;
    await c.query(
      `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
       select $1, u.id, 'ceo_decision', $2, $3, $4, $5 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = 'ceo'
       on conflict do nothing`,
      [task.org_id, `Cần CEO quyết (ngân sách/giá): ${task.title}`.slice(0, 200), body.slice(0, 3000), `/approvals/${ap.id}`, `escalation:${ap.id}`],
    );
    // The agent also asks the CEO in the conversation (CEO answers there; A01 acts on the answer).
    const agent = task.agent_id ?? "A01";
    const threadId = await threadForTask(c, task.org_id, task.id, agent);
    const need = [...out.missing_inputs.map((m) => `- Cần: ${m}`), ...out.proposed_actions.slice(0, 4).map((p) => `- Đề xuất: ${p.description}`)];
    await postMessage(c, { orgId: task.org_id, threadId, author: `agent:${agent}`, kind: "question", refTaskId: task.id, meta: { approval_id: ap.id, status },
      body: [`Anh ơi, em đang vướng ở việc "${task.title}".`, plain ?? out.summary.slice(0, 800), ...(need.length ? ["", ...need] : []),
        "", `Anh trả lời ngay tại đây (vd: "chạy lại, dùng …", "bỏ việc này", hoặc thông tin còn thiếu) — A01 sẽ xử lý. Hoặc quyết ở: ${appUrl()}/approvals/${ap.id}`].join("\n") });
  }
  return ap.id;
}

/** Human level → CEO: approvals nobody decided within STALE_APPROVAL_HOURS are pushed to the CEO (once each). */
export async function escalateStaleApprovals(orgId: string): Promise<number> {
  const ctx = { orgId, actor: "system:escalation", role: "kmc_worker" as const };
  return withOrg(ctx, async (c) => {
    const r = await c.query(
      `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
       select a.org_id, u.id, 'approval_pending', left('Quá ${STALE_APPROVAL_HOURS} giờ chưa ai duyệt — chuyển CEO: ' || a.summary, 200),
              'Yêu cầu này chờ quá ${STALE_APPROVAL_HOURS} giờ ở cấp duyệt thông thường. CEO quyết để công việc không bị dừng.', '/approvals/' || a.id, 'stale:' || a.id || ':' || u.id
         from kmc.approvals a join kmc.users u on u.org_id = a.org_id and u.status = 'active' and u.role = 'ceo'
        where a.status = 'pending' and a.expires_at > now() and a.created_at < now() - make_interval(hours => $1)
          and a.action_type not in ('run_plan','escalation','ads_change')
       on conflict do nothing`,
      [STALE_APPROVAL_HOURS],
    );
    return r.rowCount ?? 0;
  });
}

/** A01 dọn các "Vướng mắc" đang chờ CEO: việc nào thuộc quyền A01 thì A01 tự xử lý và đóng yêu cầu (ghi lý do). */
export async function a01SweepEscalations(orgId: string): Promise<number> {
  const ctx = { orgId, actor: "agent:A01", role: "kmc_worker" as const };
  return withOrg(ctx, async (c) => {
    await resumeAfterReconcile(c);
    const rows = (await c.query(
      `select a.id, a.scope, t.id task_id, t.root_id, t.org_id, t.title, t.agent_id, t.workflow_id, t.status
         from kmc.approvals a join kmc.tasks t on t.id = a.target_id
        where a.action_type = 'escalation' and a.target_type = 'task' and a.status = 'pending' and a.expires_at > now()
          -- "A01 xin quyết" (công cụ xin_ceo_quyet, scope có van_de) là câu hỏi cho CEO, không phải vướng mắc của việc: chỉ CEO
          -- quyết hoặc hết hạn mới đóng. Lỗi thật 13–18/12: 7/7 phiếu bị đóng sau vài giây vì việc của A01 vẫn "running"/đã xong,
          -- nên CEO không thấy cảnh báo trần chi Facebook 8.525.000 đ (18/12).
          and not (a.scope ? 'van_de')
        order by a.created_at limit 20 for update of a skip locked`)).rows;
    let n = 0;
    for (const r of rows) {
      // Việc đã tự xong hoặc đã hủy → vướng mắc không còn, đóng phiếu (lỗi thật 08/12: chiến lược 90 ngày đã xong mà vẫn báo CEO mỗi phút).
      if (["succeeded", "cancelled"].includes(r.status)) {
        await c.query("update kmc.approvals set status = 'superseded', decision_note = $2, decided_at = now() where id = $1 and status = 'pending'", [r.id, r.status === "succeeded" ? "Việc đã hoàn thành, không còn vướng" : "Việc đã hủy"]);
        await c.query("update kmc.notifications set read_at = coalesce(read_at, now()) where link = $1", [`/approvals/${r.id}`]);
        n++; continue;
      }
      const sc = (r.scope ?? {}) as { status?: string; summary?: string; missing?: string[]; runnable?: { description: string; payload: Record<string, unknown> }[]; assign?: { description: string; owner_role: string }[] };
      const status = (["blocked", "needs_review", "failed"].includes(sc.status ?? "") ? sc.status : "blocked") as "blocked" | "needs_review" | "failed";
      const out = {
        summary: sc.summary ?? "",
        missing_inputs: sc.missing ?? [],
        proposed_actions: [
          ...(sc.runnable ?? []).map((x) => ({ type: "create_task" as const, description: x.description, payload: x.payload })),
          ...(sc.assign ?? []).map((x) => ({ type: "flag_for_review" as const, description: x.description, owner_role: x.owner_role })),
        ],
      } as Pick<AgentOutput, "summary" | "proposed_actions" | "missing_inputs">;
      const task = { id: r.task_id, root_id: r.root_id ?? r.task_id, org_id: r.org_id, title: r.title, agent_id: r.agent_id, workflow_id: r.workflow_id };
      // Việc đã xong / đã được chạy lại / đã hủy → vướng mắc không còn: đóng, không xử lý lại (trước đây ghi quyết định lặp mỗi phút).
      if (!["blocked", "needs_review", "failed"].includes(r.status)) {
        await c.query("update kmc.approvals set status = 'superseded', decision_note = $2, decided_at = now() where id = $1 and status = 'pending'", [r.id, `A01 đóng: việc đã ở trạng thái ${r.status}`]);
        await c.query("update kmc.notifications set read_at = coalesce(read_at, now()) where link = $1", [`/approvals/${r.id}`]);
        n++;
        continue;
      }
      const o = await a01Resolve(c, task, status, out);
      if (!o.handled) continue;
      await c.query("update kmc.approvals set status = 'superseded', decision_note = $2, decided_at = now() where id = $1 and status = 'pending'", [r.id, `A01 tự xử lý: ${o.reason}`.slice(0, 500)]);
      await c.query("update kmc.notifications set read_at = coalesce(read_at, now()) where link = $1", [`/approvals/${r.id}`]);
      n++;
    }
    return n;
  });
}
