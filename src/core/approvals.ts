import type { PoolClient } from "pg";
import { AppError, sha256 } from "@/lib/util";

const sha = (t: string) => sha256(t).slice(0, 12);
import { can, type Permission, type Role } from "@/lib/rbac";
import { killSwitchActive } from "./control";
import { latestVersion } from "./content";
import { createWorkflowRun, requeueBlockedByClaim, WORKFLOWS } from "./workflows";

export type ActionType = "publish_website" | "publish_social" | "outreach" | "claim_new" | "seo_change" | "ads_change" | "price_commit" | "send_external" | "run_plan" | "escalation";

export interface ApprovalRequest {
  orgId: string;
  actionType: ActionType;
  targetType: "content_item" | "claim" | "company" | "lead" | "campaign" | "task";
  targetId: string;
  hash: string;
  scope: Record<string, unknown>;
  summary: string;
  requestedByUser?: string | null;
  requestedByAgent?: string | null;
  ttlHours?: number;
}

export async function requestApproval(c: PoolClient, a: ApprovalRequest) {
  if (a.targetType === "content_item") {
    const v = await latestVersion(c, a.targetId);
    if (!v || v.hash !== a.hash) throw new AppError("HASH_MISMATCH", "Hash không khớp phiên bản mới nhất", 409);
    const qa = await c.query("select verdict from kmc.qa_checks where artifact_ref = $1 and hash = $2 order by reviewed_at desc limit 1", [v.id, v.hash]);
    if (qa.rows[0]?.verdict !== "pass") throw new AppError("QA_REQUIRED", "Phiên bản này chưa QA pass — không thể gửi duyệt", 422);
  }
  const dup = await c.query(
    "select id from kmc.approvals where target_id = $1 and artifact_hash = $2 and action_type = $3 and status = 'pending'",
    [a.targetId, a.hash, a.actionType],
  );
  if (dup.rowCount) return { id: dup.rows[0].id as string, duplicate: true };
  const r = await c.query(
    `insert into kmc.approvals (org_id, action_type, target_type, target_id, artifact_hash, scope, summary, requested_by_user, requested_by_agent, expires_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + make_interval(hours => $10)) returning id`,
    [a.orgId, a.actionType, a.targetType, a.targetId, a.hash, JSON.stringify(a.scope), a.summary, a.requestedByUser ?? null, a.requestedByAgent ?? null, a.ttlHours ?? 72],
  );
  await c.query(
    "insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'approval.request','approval',$3,$4)",
    [a.orgId, a.requestedByUser ? `user:${a.requestedByUser}` : `agent:${a.requestedByAgent}`, r.rows[0].id, JSON.stringify({ action_type: a.actionType, hash: a.hash })],
  );
  return { id: r.rows[0].id as string, duplicate: false };
}

export interface Decider {
  userId: string;
  role: Role;
  orgId: string;
}

/** A rejection whose note only says "ok / đồng ý / duyệt" is almost certainly a mis-click on the wrong button. */
export function looksLikeApproval(note: string): boolean {
  const n = note.trim().toLowerCase().normalize("NFC").replace(/[.!,\s]+$/g, "");
  return /^(ok|oke|okay|okie|ok\s?nhé|ok\s?nhe|yes|y|đồng ý|dong y|duyệt|duyet|được|duoc|đạt|dat|chuẩn|chuan|good|👍)$/.test(n);
}

/** Approve/reject exactly one hash. The approver must hold the right permission and cannot be the requester. */
export async function decideApproval(c: PoolClient, who: Decider, approvalId: string, decision: "approved" | "rejected", note: string, expectedHash: string) {
  const ap = (await c.query("select * from kmc.approvals where id = $1 for update", [approvalId])).rows[0];
  // Denials are audited by the API layer in a separate transaction (this one rolls back).
  const deny = async (code: string, msg: string, status = 403) => new AppError(code, msg, status, { audit: "approval.decide", target: approvalId });
  if (!ap) throw new AppError("NOT_FOUND", "Không tìm thấy yêu cầu duyệt", 404);
  if (!can(who.role, `approval.decide.${ap.action_type}` as Permission)) throw await deny("FORBIDDEN", "Vai trò của bạn không có quyền duyệt loại hành động này");
  if (ap.requested_by_user && ap.requested_by_user === who.userId) throw await deny("SELF_APPROVAL", "Không được tự duyệt yêu cầu của chính mình");
  if (ap.status !== "pending") throw await deny("NOT_PENDING", `Yêu cầu đang ở trạng thái ${ap.status}`, 409);
  if (new Date(ap.expires_at) < new Date()) throw await deny("EXPIRED", "Yêu cầu duyệt đã hết hạn", 409);
  if (expectedHash !== ap.artifact_hash) throw await deny("HASH_MISMATCH", "Nội dung bạn xem khác nội dung chờ duyệt (hash khác)", 409);
  if (ap.target_type === "content_item") {
    const v = await latestVersion(c, ap.target_id);
    if (!v || v.hash !== ap.artifact_hash) throw await deny("SUPERSEDED", "Nội dung đã được sửa sau khi gửi duyệt — cần QA và gửi duyệt lại", 409);
  }
  if (decision === "rejected" && !note.trim()) throw new AppError("NOTE_REQUIRED", "Từ chối phải ghi lý do", 422);
  if (decision === "rejected" && looksLikeApproval(note)) {
    throw new AppError("NOTE_LOOKS_LIKE_APPROVAL", `Ghi chú "${note.trim()}" giống đồng ý nhưng bạn bấm Từ chối. Muốn duyệt thì bấm "Duyệt"; muốn từ chối thì ghi rõ lý do.`, 422);
  }

  await c.query("update kmc.approvals set status = $2, approver_id = $3, decision_note = $4, decided_at = now() where id = $1", [approvalId, decision, who.userId, note || null]);
  if (ap.target_type === "content_item" && decision === "approved") {
    await c.query("update kmc.content_items set status = 'approved' where id = $1", [ap.target_id]);
  }
  if (ap.target_type === "claim") {
    await c.query("update kmc.claims set status = $2, reviewer_id = $3, reviewed_at = now(), review_note = $4 where id = $1", [ap.target_id, decision === "approved" ? "approved" : "rejected", who.userId, note || null]);
    if (decision === "approved") await requeueBlockedByClaim(c, ap.target_id);
  }
  if (ap.action_type === "run_plan" && decision === "approved") {
    // CEO approved an A01 proposal → start it now, linked under the original plan so progress is visible to the end result.
    const wfId = String(ap.scope?.workflow_id ?? "");
    if (!WORKFLOWS[wfId]) throw new AppError("WORKFLOW_UNKNOWN", `Đề xuất trỏ tới quy trình không tồn tại: ${wfId}`, 422);
    const params = { ...(ap.scope?.params ?? {}), priority: "ceo" };
    const run = await createWorkflowRun(c, { orgId: who.orgId, workflowId: wfId, params, createdBy: `user:${who.userId}`, ownerUserId: who.userId,
      runKey: `approval:${approvalId}`, title: WORKFLOWS[wfId].name });
    if (ap.target_type === "task") await c.query("update kmc.tasks set parent_id = $1 where root_id = $2 and parent_id is null and id <> $1", [ap.target_id, run.rootId]);
    await c.query("update kmc.approvals set scope = scope || jsonb_build_object('run_root_id', $2::text) where id = $1", [approvalId, run.rootId]);
  }
  if (ap.action_type === "escalation" && ap.target_type === "task") {
    const sc = (ap.scope ?? {}) as { root_id?: string; status?: string; retry?: boolean;
      runnable?: { description: string; payload: { workflow_id: string; params: Record<string, unknown> } }[]; assign?: { description: string; owner_role: string }[] };
    if (decision === "approved") {
      let i = 0;
      for (const r of sc.runnable ?? []) {
        i++;
        if (!WORKFLOWS[r.payload?.workflow_id]) continue;
        const run = await createWorkflowRun(c, { orgId: who.orgId, workflowId: r.payload.workflow_id, params: { ...(r.payload.params ?? {}), priority: "ceo" },
          createdBy: `user:${who.userId}`, ownerUserId: who.userId, runKey: `approval:${approvalId}:${i}`, title: WORKFLOWS[r.payload.workflow_id].name });
        await c.query("update kmc.tasks set parent_id = $1 where root_id = $2 and parent_id is null and id <> $1", [ap.target_id, run.rootId]);
      }
      for (const a of sc.assign ?? []) {
        const role = ["ceo", "admin", "marketing", "sales", "technical"].includes(a.owner_role) ? a.owner_role : "ceo";
        await c.query(
          `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
           select $1, u.id, 'escalation_assigned', $2, $3, $4, $5 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = $6 on conflict do nothing`,
          [who.orgId, "CEO giao việc để gỡ vướng mắc", `${a.description}${note ? `\nCEO: ${note}` : ""}`, `/tasks/${sc.root_id ?? ap.target_id}`, `esc:${approvalId}:${sha(a.description)}`, role]);
      }
      if (sc.status === "needs_review") await c.query("update kmc.tasks set status = 'succeeded' where id = $1 and status = 'needs_review'", [ap.target_id]);
      if (sc.retry) {
        await c.query("update kmc.tasks set status = 'queued', attempts = 0, next_run_at = now(), last_error = 'CEO cho chạy lại' where id = $1 and status in ('blocked','failed')", [ap.target_id]);
        await c.query(`with recursive down(id) as (select task_id from kmc.task_dependencies where depends_on_id = $1
            union select x.task_id from kmc.task_dependencies x join down on x.depends_on_id = down.id)
          update kmc.tasks set status = 'queued', last_error = null where id in (select id from down) and status = 'blocked'`, [ap.target_id]);
      }
    } else if (sc.root_id) {
      await c.query("update kmc.tasks set status = 'cancelled', last_error = $2 where root_id = $1 and status in ('queued','blocked','needs_review','failed')", [sc.root_id, `CEO dừng: ${note}`.slice(0, 500)]);
    }
  }
  if (ap.target_type === "company" && ap.action_type === "outreach" && decision === "approved") {
    await c.query("update kmc.companies set outreach_approved = true where id = $1", [ap.target_id]);
  }
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,$3,'approval',$4,$5)",
    [who.orgId, `user:${who.userId}`, `approval.${decision}`, approvalId, JSON.stringify({ hash: ap.artifact_hash, action_type: ap.action_type, note })]);
  return { ...ap, status: decision };
}

/** Tool action envelope (spec). Every external side effect goes through here, then the outbox dispatcher. */
export interface ActionEnvelope {
  action_type: string;
  target_id: string;
  artifact_hash: string | null;
  scope: { channel?: string; env?: string; lead_id?: string } & Record<string, unknown>;
  idempotency_key: string;
  approval_id?: string | null;
  payload?: Record<string, unknown>;
}

// Which actor kinds may even ask for which action
const ACTION_ALLOW: Record<string, { needsApproval: ActionType | null; channel: string }> = {
  publish_website: { needsApproval: "publish_website", channel: "wordpress" },
  publish_social: { needsApproval: "publish_social", channel: "social" },
  send_external: { needsApproval: "send_external", channel: "email" },
  export_pack: { needsApproval: "publish_website", channel: "manual_export" },
  notify_internal: { needsApproval: null, channel: "internal" },
};

export async function executeAction(c: PoolClient, orgId: string, actor: string, env: ActionEnvelope) {
  const deny = async (code: string, msg: string) => new AppError(code, msg, 403, { audit: "action.execute", target: env.target_id, action_type: env.action_type });
  const rule = ACTION_ALLOW[env.action_type];
  if (!rule) throw await deny("ACTION_NOT_ALLOWED", `Hành động "${env.action_type}" không nằm trong allowlist`);
  const ks = await killSwitchActive(c, `channel:${env.scope.channel ?? rule.channel}`);
  if (ks.active && rule.channel !== "internal") throw await deny("KILL_SWITCH", `Kill switch đang bật (${ks.scope}): ${ks.reason ?? ""}`);

  if (rule.needsApproval) {
    if (!env.approval_id) throw await deny("APPROVAL_REQUIRED", "Thiếu approval_id");
    const ap = (await c.query("select * from kmc.approvals where id = $1 for update", [env.approval_id])).rows[0];
    if (!ap || ap.status !== "approved") throw await deny("APPROVAL_INVALID", `Approval không hợp lệ (${ap?.status ?? "không tồn tại"})`);
    if (ap.action_type !== rule.needsApproval) throw await deny("APPROVAL_SCOPE", "Approval không đúng loại hành động");
    if (ap.target_id !== env.target_id) throw await deny("APPROVAL_SCOPE", "Approval không đúng đối tượng");
    if (ap.artifact_hash !== env.artifact_hash) throw await deny("HASH_MISMATCH", "Hash khác với nội dung đã duyệt");
    if (new Date(ap.expires_at) < new Date()) throw await deny("APPROVAL_EXPIRED", "Approval đã hết hạn");
    const sc = ap.scope ?? {};
    if (sc.env && env.scope.env && sc.env !== env.scope.env) throw await deny("APPROVAL_SCOPE", `Approval chỉ cho môi trường ${sc.env}`);
    if (ap.target_type === "content_item") {
      const v = await latestVersion(c, ap.target_id);
      if (!v || v.hash !== ap.artifact_hash) throw await deny("SUPERSEDED", "Nội dung đã đổi sau khi duyệt");
    }
  }
  if (env.scope.lead_id) {
    const lead = (await c.query("select stage, consent_state from kmc.leads where id = $1", [env.scope.lead_id])).rows[0];
    if (!lead || lead.stage === "opted_out" || lead.consent_state === "withdrawn") {
      throw await deny("OPTED_OUT", "Lead đã opt-out — chặn gửi");
    }
    if (lead.stage === "won" || lead.stage === "lost") throw await deny("LEAD_CLOSED", "Lead đã đóng — dừng chăm sóc");
  }
  const ins = await c.query(
    `insert into kmc.outbox (org_id, action_type, target_id, artifact_hash, scope, approval_id, idempotency_key, payload)
     values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (org_id, idempotency_key) do nothing returning id`,
    [orgId, env.action_type, env.target_id, env.artifact_hash, JSON.stringify(env.scope), env.approval_id ?? null, env.idempotency_key, JSON.stringify(env.payload ?? {})],
  );
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'action.enqueue','outbox',$3,$4)",
    [orgId, actor, ins.rows[0]?.id ?? env.idempotency_key, JSON.stringify({ action_type: env.action_type, duplicate: !ins.rowCount })]);
  return { outboxId: ins.rows[0]?.id ?? null, duplicate: !ins.rowCount };
}
