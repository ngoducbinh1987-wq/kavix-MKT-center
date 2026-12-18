import type { PoolClient } from "pg";
import { AppError, sha256 } from "@/lib/util";

const sha = (t: string) => sha256(t).slice(0, 12);
import { can, type Permission, type Role } from "@/lib/rbac";
import { killSwitchActive } from "./control";
import { latestVersion } from "./content";
import { createWorkflowRun, requeueBlockedByClaim, WORKFLOWS } from "./workflows";

export type ActionType = "publish_website" | "publish_social" | "outreach" | "claim_new" | "seo_change" | "ads_change" | "price_commit" | "send_external" | "run_plan" | "escalation" | "tech_proposal" | "content_plan";

export interface ApprovalRequest {
  orgId: string;
  actionType: ActionType;
  targetType: "content_item" | "claim" | "company" | "lead" | "campaign" | "task" | "sales_message" | "quote";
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
    if (ap.action_type === "publish_website" && ["draft", "publish"].includes(String(ap.scope?.wp_status))) {
      // The request says "duyệt để tạo bản nháp trên WordPress" → do it, no second button. A stopped channel must not undo the approval.
      await c.query("savepoint wp_draft");
      try {
        await enqueueWpDraft(c, who.orgId, `user:${who.userId}`, ap.target_id);
        await c.query("release savepoint wp_draft");
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        await c.query("rollback to savepoint wp_draft");
      }
    }
  }
  const isVideo = ap.target_type === "content_item" && ap.scope?.kind === "video";
  if (ap.action_type === "publish_social" && isVideo) {
    // Video Studio: chưa có tích hợp đăng video → duyệt = bản xuất cho Marketing tải về đăng; từ chối = hủy.
    if (decision === "approved") { const { approveVideo } = await import("@/video/store"); await approveVideo(c, who.orgId, `user:${who.userId}`, approvalId); }
    else await c.query("update kmc.content_items set status = 'cancelled' where id = $1", [ap.target_id]);
  } else if (ap.action_type === "publish_social" && ap.target_type === "content_item") {
    const { scheduleSocial } = await import("./social");
    if (decision === "approved") await scheduleSocial(c, who.orgId, `user:${who.userId}`, approvalId);
    else {
      await c.query("update kmc.content_items set status = 'cancelled' where id = $1", [ap.target_id]);
      // Từ chối kèm ý sửa → A06 viết lại từ đúng bài gốc đó; "bỏ bài" → thôi.
      if (ap.scope?.link && !/(hủy|huỷ|bỏ) bài|không (cần|viết|đăng)/i.test(note.normalize("NFC")))
        await createWorkflowRun(c, { orgId: who.orgId, workflowId: "W24", params: { url: ap.scope.link, ceo_note: note.slice(0, 1000), priority: "ceo" }, createdBy: `user:${who.userId}`, ownerUserId: who.userId, runKey: `fb-reject:${approvalId}`, title: "Viết lại bài Facebook theo ý CEO" });
    }
  }
  // "Duyệt nội dung chính, viết bổ sung…": approved AND asked for more → keep the draft, have A04 extend it.
  const wantsMore = decision === "approved" && !!instructionFrom(note) && /(bổ sung|viết lại|viết thêm|sửa|thêm|hời hợt|chung chung|chuyên sâu|bỏ (câu|đoạn|phần))/i.test(note.normalize("NFC"));
  if (ap.target_type === "content_item" && ap.action_type === "publish_website" && (decision === "rejected" || wantsMore)) await reviseAfterRejection(c, who.orgId, approvalId, ap.target_id, note);
  if (ap.target_type === "claim") {
    await c.query("update kmc.claims set status = $2, reviewer_id = $3, reviewed_at = now(), review_note = $4 where id = $1", [ap.target_id, decision === "approved" ? "approved" : "rejected", who.userId, note || null]);
    if (decision === "approved") await requeueBlockedByClaim(c, ap.target_id);
  }
  if (ap.action_type === "run_plan" && decision === "approved") {
    // CEO approved an A01 proposal → start it now, linked under the original plan so progress is visible to the end result.
    const wfId = String(ap.scope?.workflow_id ?? "");
    if (!WORKFLOWS[wfId]) throw new AppError("WORKFLOW_UNKNOWN", `Đề xuất trỏ tới quy trình không tồn tại: ${wfId}`, 422);
    const instruction = instructionFrom(note);
    const params = { ...(ap.scope?.params ?? {}), priority: "ceo", ...(instruction ? { ceo_note: instruction } : {}) };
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
  if (ap.action_type === "tech_proposal" && decision === "approved") {
    // CEO duyệt phương án kỹ thuật của A11 → thành ghi chú kỹ thuật đã duyệt (đội marketing/sales dùng được ngay).
    const sc = (ap.scope ?? {}) as { question?: string; not_in_mes?: string[]; proposal?: { title: string; steps: string[]; why: string } };
    const body = `Câu hỏi: ${sc.question ?? ""}\nMES chưa có: ${(sc.not_in_mes ?? []).join("; ")}\n\nCEO duyệt phương án "${sc.proposal?.title ?? ""}":\n- ${(sc.proposal?.steps ?? []).join("\n- ")}\nLý do: ${sc.proposal?.why ?? ""}${note ? `\nCEO: ${note}` : ""}`;
    await c.query(
      `insert into kmc.knowledge_docs (org_id, doc_type, title, body_text, source_ref, status, hash, uploaded_by, approved_by, approved_at, effective_from)
       values ($1,'tech_note',$2,$3,$4,'approved',$5,'agent:A11',$6,now(),current_date) on conflict (org_id, source_ref, version) do nothing`,
      [who.orgId, `CEO duyệt: ${sc.proposal?.title ?? "phương án kỹ thuật"}`.slice(0, 200), body, `tech_proposal:${approvalId}`, sha256(body), who.userId]);
  }
  if (ap.action_type === "content_plan") {
    // CEO 14/12/2026: kế hoạch chủ đề web tháng do A01 lập — duyệt thì lịch viết bài lấy chủ đề từ đây; từ chối thì A01 lập lại, bỏ các chủ đề này.
    const { onPlanDecision } = await import("./pillars");
    await onPlanDecision(c, who.orgId, approvalId, decision, note);
  }
  if (ap.action_type === "seo_change" && ap.scope?.kind === "web_change") {
    // A01 quản trị web (0120): CEO duyệt chuyển hướng 301 → áp ngay lên kavix.vn; từ chối → đóng dòng trong sổ thay đổi.
    const { onWebApproval } = await import("@/web/changes");
    await onWebApproval(c, who.orgId, `user:${who.userId}`, approvalId, decision);
  }
  if (ap.target_type === "company" && ap.action_type === "outreach" && decision === "approved") {
    await c.query("update kmc.companies set outreach_approved = true where id = $1", [ap.target_id]);
  }
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,$3,'approval',$4,$5)",
    [who.orgId, `user:${who.userId}`, `approval.${decision}`, approvalId, JSON.stringify({ hash: ap.artifact_hash, action_type: ap.action_type, note })]);
  return { ...ap, status: decision };
}

/** Approved article → WordPress, as a draft or live: exactly what the approval request says. Idempotent per content hash. */
export async function enqueueWpDraft(c: PoolClient, orgId: string, actor: string, itemId: string) {
  const v = await latestVersion(c, itemId);
  const ap = v && (await c.query("select id, scope from kmc.approvals where target_id = $1 and artifact_hash = $2 and status = 'approved' and action_type = 'publish_website' order by decided_at desc limit 1", [itemId, v.hash])).rows[0];
  if (!ap) throw new AppError("APPROVAL_REQUIRED", "Phiên bản hiện tại chưa được duyệt");
  const live = ap.scope?.env === "production" && ap.scope?.wp_status === "publish";
  const env = live ? "production" : "staging";
  const key = `pub:${itemId}:${v.hash.slice(0, 16)}:${env}`;
  const res = await executeAction(c, orgId, actor, { action_type: "publish_website", target_id: itemId, artifact_hash: v.hash, scope: { channel: "wordpress", env, wp_status: live ? "publish" : "draft" }, idempotency_key: key, approval_id: ap.id, payload: { version_id: v.id } });
  await c.query(`insert into kmc.publications (org_id, content_item_id, version_id, channel, environment, approval_id, status, idempotency_key)
    values ($1,$2,$3,'wordpress',$6,$4,'approved',$5) on conflict (channel, idempotency_key) do nothing`, [orgId, itemId, v.id, ap.id, key, env]);
  return res;
}

/** What the approver typed beyond a bare "ok/duyệt": an instruction the agents must follow. */
export function instructionFrom(note: string): string | null {
  const n = note.trim();
  return n.length > 3 && !looksLikeApproval(n) ? n.slice(0, 1000) : null;
}

/** CEO/Marketing rejected an article with a reason → A04 rewrites it by that reason, A10 re-checks, then it is sent for approval again. */
async function reviseAfterRejection(c: PoolClient, orgId: string, approvalId: string, itemId: string, note: string): Promise<void> {
  if (/(hủy bài|huỷ bài|bỏ bài|không cần bài|không viết nữa|dừng bài|huy bai|bo bai|khong can bai)/i.test(note.normalize("NFC"))) {
    await c.query("update kmc.content_items set status = 'cancelled' where id = $1", [itemId]);
    return;
  }
  const src = (await c.query("select t.root_id, t.workflow_id, t.campaign_id, t.owner_user_id from kmc.content_items i join kmc.tasks t on t.id = i.task_id where i.id = $1", [itemId])).rows[0];
  if (!src || src.workflow_id !== "W03") return; // written by a person: nothing for A04 to continue
  const add = async (step: string, agent: string, title: string, input: unknown, cost: number, dep: string | null) => {
    const id = (await c.query(
      `insert into kmc.tasks (org_id, root_id, workflow_id, step_key, agent_id, title, objective, input_json, created_by, owner_user_id, due_at, max_cost_vnd, idempotency_key, campaign_id)
       values ($1,$2,'W03',$3,$4,$5,'Sửa bài theo ý kiến người duyệt',$6,'system:approval',$7, now() + interval '6 hours',$8,$9,$10) returning id`,
      [orgId, src.root_id, step, agent, title, JSON.stringify(input), src.owner_user_id, cost, `reject:${approvalId}:${step}`, src.campaign_id])).rows[0].id as string;
    if (dep) await c.query("insert into kmc.task_dependencies (org_id, task_id, depends_on_id) values ($1,$2,$3)", [orgId, id, dep]);
    return id;
  };
  const rev = await add("revise", "A04", "Sửa bài theo ý kiến người duyệt", { qa_findings: [{ rule: "CEO_NOTE", severity: "fail", message: note.slice(0, 1000) }], priority: "ceo" }, 30000, null);
  const qa = await add("qa", "A10", "QA lại sau khi sửa theo ý kiến người duyệt", {}, 10000, rev);
  await add("approval", "A01", "Gửi duyệt lại", {}, 0, qa);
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
