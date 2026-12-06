/** Escalation chain (CEO 06/12/2026): an agent that cannot resolve something itself → A01 already tried to fill gaps
 *  from data → anything still open becomes an approval item ("Vướng mắc") for a human, the last level being the CEO.
 *  Human approvals left undecided for too long are also escalated to the CEO. Nothing is ever left as text only. */
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { sha256 } from "@/lib/util";
import { notificationBody, type AgentOutput } from "./ai/schema";
import { requestApproval } from "./approvals";
import { appUrl } from "./mailer";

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

export interface StuckTask { id: string; root_id: string; org_id: string; title: string; agent_id: string | null }

/** Create (once) the "Vướng mắc" approval for a stuck task and notify the CEO. Returns the approval id or null. */
export async function escalateStuckTask(c: PoolClient, task: StuckTask, status: "blocked" | "needs_review" | "failed",
  out: Pick<AgentOutput, "summary" | "proposed_actions" | "missing_inputs">): Promise<string | null> {
  const plan = planEscalation(out);
  if (!plan.escalate) return null;
  const scope = { task_id: task.id, root_id: task.root_id, agent_id: task.agent_id, status, summary: out.summary.slice(0, 1500),
    missing: out.missing_inputs.slice(0, 8), runnable: plan.runnable.slice(0, 6), assign: plan.assign.slice(0, 6), waiting: plan.waiting.slice(0, 6), retry: plan.retry };
  const ap = await requestApproval(c, {
    orgId: task.org_id, actionType: "escalation", targetType: "task", targetId: task.id, hash: sha256(`${task.id}|${status}|${out.summary}`),
    scope, summary: `Vướng mắc (${task.agent_id ?? "hệ thống"}): ${task.title}`.slice(0, 200), requestedByAgent: task.agent_id ?? "system", ttlHours: 24 * 7,
  });
  if (!ap.duplicate) {
    const body = notificationBody({ summary: out.summary, proposed_actions: out.proposed_actions, missing_inputs: out.missing_inputs })
      + `\n\nĐã chuyển lên CEO quyết: ${appUrl()}/approvals/${ap.id}`;
    await c.query(
      `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
       select $1, u.id, 'approval_pending', $2, $3, $4, $5 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = 'ceo'
       on conflict do nothing`,
      [task.org_id, `Vướng mắc cần CEO quyết: ${task.title}`.slice(0, 200), body.slice(0, 3000), `/approvals/${ap.id}`, `escalation:${ap.id}`],
    );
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
