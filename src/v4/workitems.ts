/* KMC V4 — nhiệm vụ (work item) 12 trạng thái. Luật chuyển + cổng kiểm soát nằm ở DB (trigger kmc.v4_work_item_guard, migration 0041);
   file này chỉ là lớp gọi tiện dụng và bản sao bảng chuyển để giao diện/AI biết bước hợp lệ. Không có đường tắt bỏ qua trigger. */
import type { PoolClient } from "pg";
import { z } from "zod";

export const STATES = ["BACKLOG", "READY", "PLANNING", "PENDING_REVIEW", "PENDING_APPROVAL", "APPROVED", "EXECUTING", "VERIFYING", "COMPLETED", "BLOCKED", "FAILED", "CANCELLED"] as const;
export type State = (typeof STATES)[number];

/** Bản sao kmc.v4_transition_ok (kiểm thử đối chiếu hai bên phải khớp). */
export const TRANSITIONS: Record<State, State[]> = {
  BACKLOG: ["READY", "CANCELLED"],
  READY: ["PLANNING", "BLOCKED", "CANCELLED"],
  PLANNING: ["PENDING_REVIEW", "PENDING_APPROVAL", "APPROVED", "BLOCKED", "FAILED", "CANCELLED"],
  PENDING_REVIEW: ["PLANNING", "PENDING_APPROVAL", "APPROVED", "BLOCKED", "CANCELLED"],
  PENDING_APPROVAL: ["APPROVED", "PLANNING", "BLOCKED", "CANCELLED"],
  APPROVED: ["EXECUTING", "CANCELLED"],
  EXECUTING: ["VERIFYING", "FAILED", "BLOCKED"],
  VERIFYING: ["COMPLETED", "FAILED", "EXECUTING"],
  COMPLETED: [],
  BLOCKED: ["READY", "PLANNING", "CANCELLED"],
  FAILED: ["READY", "CANCELLED"],
  CANCELLED: [],
};

export const NewWorkItem = z.object({
  objective_id: z.string().min(1).max(120),
  sop_id: z.string().regex(/^SOP-\d{2}$/),
  title: z.string().min(3).max(300),
  owner: z.string().min(3).max(120),
  priority: z.number().int().min(1).max(9).default(5),
  risk: z.enum(["low", "medium", "high", "critical"]),
  inputs: z.record(z.string(), z.unknown()).default({}),
  required_output: z.string().min(3).max(2000),
  due_at: z.string().min(10),
  budget_vnd: z.number().min(0).default(0),
  approval_condition: z.string().max(500).default("none"),
  requires_ceo: z.boolean().default(false),
  acceptance_criteria: z.array(z.string().min(3)).min(1).max(20),
  fast_track: z.boolean().default(false),
  paperclip_issue_id: z.string().max(120).nullish(),
  idempotency_key: z.string().min(3).max(200),
});
export type NewWorkItem = z.input<typeof NewWorkItem>;

/** Việc cần CEO duyệt theo đặc tả §XIV Level 3 — code đặt cờ, AI không tự bỏ được (trigger cấm agent đổi requires_ceo). */
export const CEO_REQUIRED_KINDS = ["tang_ngan_sach_quang_cao", "tang_ngan_sach_ai", "doi_gia", "chinh_sach_dai_ly", "cam_ket_thuong_mai", "doi_sop_quan_trong", "vuot_quyen", "cong_bo_ky_thuat_chua_xac_minh", "dung_data_khach_ngoai_pham_vi"] as const;

export async function createWorkItem(c: PoolClient, orgId: string, actor: string, raw: NewWorkItem): Promise<{ id: string; code: number; state: State; duplicate: boolean }> {
  const w = NewWorkItem.parse(raw);
  const r = await c.query(
    `insert into kmc.work_items (org_id, objective_id, sop_id, title, owner, priority, risk, inputs, required_output, due_at, budget_vnd,
       approval_condition, requires_ceo, acceptance_criteria, fast_track, paperclip_issue_id, idempotency_key, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     on conflict (org_id, idempotency_key) do nothing returning id, code, state`,
    [orgId, w.objective_id, w.sop_id, w.title, w.owner, w.priority, w.risk, JSON.stringify(w.inputs), w.required_output, w.due_at, w.budget_vnd,
      w.approval_condition, w.requires_ceo || w.risk === "critical", JSON.stringify(w.acceptance_criteria), w.fast_track, w.paperclip_issue_id ?? null, w.idempotency_key, actor]);
  if (r.rows[0]) return { ...r.rows[0], code: Number(r.rows[0].code), duplicate: false };
  const d = (await c.query("select id, code, state from kmc.work_items where org_id = $1 and idempotency_key = $2", [orgId, w.idempotency_key])).rows[0];
  return { ...d, code: Number(d.code), duplicate: true };
}

export interface TransitionPatch { plan?: unknown; evidence?: unknown[]; acceptance_met?: boolean; blocked_reason?: string; a02_verdict?: "PASS" | "REVISE" | "BLOCK"; a02_rounds?: number; ceo_approved_by?: string; ceo_override_by?: string }

/** Chuyển trạng thái (DB kiểm). evidence được NỐI thêm, không ghi đè. */
export async function transition(c: PoolClient, id: string, to: State, p: TransitionPatch = {}) {
  const r = await c.query(
    `update kmc.work_items set state = $2,
       plan = coalesce($3::jsonb, plan),
       evidence = evidence || coalesce($4::jsonb, '[]'::jsonb),
       acceptance_met = coalesce($5, acceptance_met),
       blocked_reason = case when $2 = 'BLOCKED' then $6 else blocked_reason end,
       a02_verdict = coalesce($7, a02_verdict), a02_rounds = coalesce($8, a02_rounds),
       ceo_approved_by = coalesce($9, ceo_approved_by), ceo_override_by = coalesce($10, ceo_override_by)
     where id = $1 returning id, code, state`,
    [id, to, p.plan === undefined ? null : JSON.stringify(p.plan), p.evidence ? JSON.stringify(p.evidence) : null, p.acceptance_met ?? null,
      p.blocked_reason ?? null, p.a02_verdict ?? null, p.a02_rounds ?? null, p.ceo_approved_by ?? null, p.ceo_override_by ?? null]);
  if (!r.rows[0]) throw new Error("WORK_ITEM_NOT_FOUND");
  return r.rows[0] as { id: string; code: number; state: State };
}

/** Việc rủi ro cao/nghiêm trọng hoặc có chi tiền thì phải qua kiểm soát độc lập (đặc tả §XIV Level 2). */
export function needsIndependentReview(w: { risk: string; budget_vnd: number | string }) {
  return w.risk === "high" || w.risk === "critical" || Number(w.budget_vnd) > 0;
}
