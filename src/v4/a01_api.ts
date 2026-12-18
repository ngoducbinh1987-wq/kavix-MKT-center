/* KMC V4 — cổng công cụ cho A01 chạy bằng Claude Code trên VPS (gói Claude Max, D-002).
   A01 KHÔNG giữ mật khẩu DB, không có quyền ghi repo/secret: mọi đọc/ghi đi qua đây, dùng lại bộ công cụ có kiểm soát của V3.2
   (src/v32/tools.ts: quyền, ngân sách, phiếu duyệt, chống trùng ở từng công cụ) + công cụ V4 cho work item (state machine ở DB).
   Mỗi lượt chạy Paperclip (run_id) = một dòng kmc.tasks "phiên A01" để gắn bằng chứng, chi phí, việc con. */
import type { PoolClient } from "pg";
import { z } from "zod";
import { withOrg } from "@/lib/db";
import { audit } from "@/lib/audit";
import { killSwitchActive } from "@/core/control";
import { gate } from "@/rm/gate";
import { a01Tools, type Evidence } from "@/v32/tools";
import type { AgentTool } from "@/core/ai/agent_loop";
import { createWorkItem, transition, NewWorkItem, STATES, TRANSITIONS, needsIndependentReview, type State } from "./workitems";
import { auditWorkItem } from "./a02";
import { skillsForSop } from "./skills";
import { execTools } from "./a01_exec_tools";
import { salesTools } from "@/v41/a01_sales_tools";
import { videoTools } from "@/video/a01";
import { creativeTools } from "@/creative/a01";

const ACTOR = "agent:A01";
export const MAX_TOOL_CALLS_PER_RUN = 60;
const ctxOf = (orgId: string) => ({ orgId, actor: ACTOR, role: "kmc_worker" as const });

/** Dòng kmc.tasks cho một lượt chạy (idempotent theo run_id). Tạo ở 'running' để worker không nhận. */
export async function ensureSession(c: PoolClient, orgId: string, runId: string, issueId: string | null): Promise<{ id: string; owner_user_id: string | null }> {
  const r = await c.query(
    `insert into kmc.tasks (org_id, workflow_id, step_key, agent_id, title, objective, input_json, created_by, due_at, idempotency_key, status, started_at)
     values ($1,'V4','a01_session','A01',$2,'Phiên A01 (Claude Code) do Paperclip kích hoạt',$3,'system:paperclip', now() + interval '1 day', $4, 'running', now())
     on conflict (org_id, idempotency_key) do nothing returning id, owner_user_id`,
    [orgId, `A01 V4 — lượt ${runId.slice(0, 40)}`, JSON.stringify({ run_id: runId, issue_id: issueId }), `v4:a01:${runId}`]);
  if (r.rows[0]) {
    await c.query("update kmc.tasks set root_id = id where id = $1", [r.rows[0].id]);
    return r.rows[0];
  }
  return (await c.query("select id, owner_user_id from kmc.tasks where org_id = $1 and idempotency_key = $2", [orgId, `v4:a01:${runId}`])).rows[0];
}

const S = (props: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties: props, required, additionalProperties: false });

/** Công cụ V4 cho work item. Luật ở DB; ở đây chỉ chuyển lời gọi. */
function v4Tools(orgId: string, db: <T>(fn: (c: PoolClient) => Promise<T>) => Promise<T>, ev: Evidence[]): AgentTool[] {
  return [
    { name: "tao_nhiem_vu", description: `Tạo nhiệm vụ V4 (đủ 14 trường). sop_id SOP-01..SOP-12. risk: low|medium|high|critical. Việc có chi tiền hoặc rủi ro cao sẽ phải qua kiểm soát độc lập; việc thuộc nhóm cần CEO (tăng ngân sách, giá, chính sách đại lý, cam kết, SOP, vượt quyền, công bố kỹ thuật chưa xác minh, dùng data khách ngoài phạm vi) đặt requires_ceo=true. fast_track chỉ cho việc rủi ro thấp. idempotency_key chống tạo trùng.`,
      input_schema: S({ objective_id: { type: "string" }, sop_id: { type: "string" }, title: { type: "string" }, owner: { type: "string" }, priority: { type: "number" }, risk: { type: "string" },
        inputs: { type: "object" }, required_output: { type: "string" }, due_at: { type: "string", description: "ISO 8601" }, budget_vnd: { type: "number" }, approval_condition: { type: "string" },
        requires_ceo: { type: "boolean" }, acceptance_criteria: { type: "array", items: { type: "string" } }, fast_track: { type: "boolean" }, paperclip_issue_id: { type: "string" }, idempotency_key: { type: "string" } },
        ["objective_id", "sop_id", "title", "owner", "risk", "required_output", "due_at", "acceptance_criteria", "idempotency_key"]),
      run: async (i) => {
        const w = await db((c) => createWorkItem(c, orgId, ACTOR, NewWorkItem.parse({ ...i, owner: i.owner ?? ACTOR })));
        ev.push({ tool: "tao_nhiem_vu", status: w.duplicate ? "duplicate" : "done", detail: `WI-${w.code} ${String(i.title).slice(0, 80)}` });
        return { ...w, skills_nen_dung: skillsForSop(String(i.sop_id)).map((s) => s.id) };
      } },
    { name: "chuyen_trang_thai", description: `Chuyển trạng thái nhiệm vụ V4. Bảng hợp lệ: ${Object.entries(TRANSITIONS).map(([k, v]) => `${k}→${v.join("/") || "(đóng)"}`).join("; ")}. COMPLETED cần bằng_chung + dat_nghiem_thu=true. BLOCKED cần ly_do. Không tự ghi kết luận kiểm soát hay duyệt thay CEO.`,
      input_schema: S({ id: { type: "string" }, trang_thai: { type: "string", enum: [...STATES] }, ke_hoach: { type: "object" }, bang_chung: { type: "array", items: { type: "object" } }, dat_nghiem_thu: { type: "boolean" }, ly_do: { type: "string" } }, ["id", "trang_thai"]),
      run: async (i) => {
        const r = await db((c) => transition(c, String(i.id), i.trang_thai as State, { plan: i.ke_hoach, evidence: i.bang_chung as unknown[] | undefined, acceptance_met: i.dat_nghiem_thu as boolean | undefined, blocked_reason: i.ly_do as string | undefined }));
        ev.push({ tool: "chuyen_trang_thai", status: "done", detail: `WI-${r.code} → ${r.state}` });
        return r;
      } },
    { name: "xin_kiem_soat", description: "Đưa nhiệm vụ (đang PLANNING, đã có kế hoạch) sang kiểm soát độc lập A02. Bắt buộc với rủi ro cao/có chi tiền; rủi ro vừa: kiểm khi bạn xin; rủi ro thấp: bỏ qua. Kết quả: PASS → duyệt/CEO; REVISE → sửa (tối đa hai lần); BLOCK chỉ vì thiếu dữ liệu → BLOCKED chờ người có dữ liệu (giao_nguoi); BLOCK khác hoặc A02 không khả dụng → CEO quyết.",
      input_schema: S({ id: { type: "string" } }, ["id"]),
      run: async (i) => {
        const w = await db(async (c) => (await c.query("select risk, budget_vnd, state from kmc.work_items where id = $1", [i.id])).rows[0]);
        if (!w) return { loi: "Không tìm thấy nhiệm vụ" };
        // Kiểm theo rủi ro: bắt buộc với rủi ro cao/có chi tiền; rủi ro vừa kiểm khi A01 xin; rủi ro thấp bỏ qua.
        if (!needsIndependentReview(w) && w.risk === "low") return { bo_qua: "Việc rủi ro thấp, không chi tiền: không cần kiểm soát độc lập (kiểm theo rủi ro)" };
        if (w.state === "PLANNING") await db((c) => transition(c, String(i.id), "PENDING_REVIEW"));
        const r = await auditWorkItem(orgId, String(i.id));
        ev.push({ tool: "xin_kiem_soat", status: "done", detail: `A02: ${r.verdict} → ${r.state}` });
        return r;
      } },
    { name: "xem_nhiem_vu", description: "Danh sách nhiệm vụ V4 đang mở (hoặc một nhiệm vụ theo id, kèm nhật ký và phát hiện kiểm soát).",
      input_schema: S({ id: { type: "string" }, trang_thai: { type: "string" } }),
      run: (i) => db(async (c) => {
        if (i.id) return {
          nhiem_vu: (await c.query("select * from kmc.work_items where id = $1", [i.id])).rows[0] ?? null,
          nhat_ky: (await c.query("select from_state, to_state, actor, note, created_at from kmc.work_item_log where work_item_id = $1 order by id", [i.id])).rows,
          kiem_soat: (await c.query("select verdict, severity, findings, created_at from kmc.audit_findings where work_item_id = $1 order by created_at", [i.id])).rows,
        };
        return (await c.query(`select id, code, title, sop_id, risk, state, due_at, owner from kmc.work_items
          where ($1::text is null and state not in ('COMPLETED','CANCELLED')) or state = $1 order by priority, due_at limit 50`, [i.trang_thai ?? null])).rows;
      }) },
  ];
}

export function toolsFor(orgId: string, session: { id: string; owner_user_id: string | null }, evidence: Evidence[]): AgentTool[] {
  const db = <T,>(fn: (c: PoolClient) => Promise<T>) => withOrg(ctxOf(orgId), fn);
  const base = [...a01Tools({ orgId, taskId: session.id, ownerUserId: session.owner_user_id, actor: ACTOR, db, evidence }), ...v4Tools(orgId, db, evidence)];
  const all: AgentTool[] = [...base, ...execTools(orgId, db, evidence, () => all.map((t) => t.name)), ...salesTools(orgId, db, evidence), ...videoTools(orgId, db, evidence), ...creativeTools(orgId, db, evidence)];
  return all;
}

/** Danh sách công cụ (tên, mô tả, schema) cho MCP proxy trên VPS. Không cần phiên. */
export function toolCatalog(orgId: string) {
  return toolsFor(orgId, { id: "00000000-0000-0000-0000-000000000000", owner_user_id: null }, []).map(({ name, description, input_schema }) => ({ name, description, input_schema }));
}

/** Công cụ đọc số liệu tổng hợp (không chứa tên/điện thoại khách): lưu kết quả rút gọn vào nhật ký để A02 đối chiếu. */
// Lưu kết quả rút gọn của mọi công cụ để A02 đối chiếu số A01 trích (A02 14/12: thiếu kết quả xem_nhiem_vu, xem_website, xem_tin_hieu, giao_nguoi).
// tao_nhiem_vu/chuyen_trang_thai đã có trong work_item_log.
const NO_SNAPSHOT = new Set(["tao_nhiem_vu", "chuyen_trang_thai"]);

/** Công cụ HÀNH ĐỘNG chỉ chạy khi lượt này có nhiệm vụ đang EXECUTING (A02 15/12/2026: SOP-02/08 gọi chạy lại việc, xin nghiệm thu khi
 *  nhiệm vụ còn BACKLOG — vi phạm thứ tự). Nhiệm vụ của lượt = gắn cùng issue Paperclip, hoặc do chính lượt này tạo/chuyển trạng thái. */
export const ACTION_TOOLS = new Set(["giao_viec", "chay_lai_viec", "dung_viec", "quang_cao", "giao_nguoi", "xu_ly_tin_hieu", "cap_nhat_lead", "xin_nghiem_thu_sop",
  "sua_seo_trang", "sua_noi_dung_trang", "de_xuat_chuyen_huong", "hoan_tac_web", "ban_do_tu_khoa"]);
async function executingItemOfRun(c: PoolClient, runId: string, issueId: string | null): Promise<number | null> {
  const r = await c.query(
    `select w.code from kmc.work_items w
      where w.state = 'EXECUTING'
        and ((w.paperclip_issue_id is not null and w.paperclip_issue_id = $2)
             or exists (select 1 from kmc.audit_logs a where a.action = 'v4.a01.tool' and a.target_id = $1 and a.detail->>'wi_id' = w.id::text))
      order by w.updated_at desc limit 1`, [runId, issueId]);
  return r.rows[0]?.code ?? null;
}

export const ToolCall = z.object({ run_id: z.string().min(1).max(80), issue_id: z.string().max(80).nullish(), input: z.record(z.string(), z.unknown()).default({}) });

export async function runTool(orgId: string, name: string, call: z.infer<typeof ToolCall>): Promise<{ ok: boolean; result?: unknown; error?: string; evidence: Evidence[] }> {
  const evidence: Evidence[] = [];
  const pre = await withOrg(ctxOf(orgId), async (c) => {
    const ks = await killSwitchActive(c);
    if (ks.active) return { stop: `Dừng khẩn cấp đang bật: ${ks.reason ?? ""}` };
    const n = Number((await c.query("select count(*) n from kmc.audit_logs where action = 'v4.a01.tool' and target_id = $1", [call.run_id])).rows[0].n);
    if (n >= MAX_TOOL_CALLS_PER_RUN) return { stop: `Quá ${MAX_TOOL_CALLS_PER_RUN} lượt công cụ trong một lượt chạy` };
    let wiCode: number | null = null;
    if (ACTION_TOOLS.has(name)) {
      wiCode = await executingItemOfRun(c, call.run_id, call.issue_id ?? null);
      if (wiCode === null) return { stop: `${name} là công cụ hành động: chỉ gọi khi nhiệm vụ của lượt này đã ở EXECUTING (tao_nhiem_vu → … → APPROVED → EXECUTING trước).`, gate: true };
    }
    return { session: await ensureSession(c, orgId, call.run_id, call.issue_id ?? null), seq: n + 1, wiCode };
  });
  if ("stop" in pre) {
    // Lệnh hành động bị cổng thứ tự từ chối: ghi nhật ký để A02 thấy cổng hoạt động.
    if ("gate" in pre) await audit({ orgId, actor: ACTOR }, "v4.a01.tool", "paperclip_run", call.run_id, "error", { tool: name, issue_id: call.issue_id ?? null, error: pre.stop, cong_thu_tu: "tu_choi" });
    return { ok: false, error: pre.stop, evidence };
  }
  // AI Resource Manager: phiên A01 dùng chung quota Claude Max với CEO. Đánh giá ở lượt công cụ đầu tiên của phiên.
  // SHADOW chỉ ghi; ENFORCE nhóm "max" → hoãn phiên nền (A01 kết thúc lượt, Paperclip chạy lại sau).
  if (pre.seq === 1) {
    try {
      await gate({ orgId, agentId: "A01", purpose: "a01_session", taskId: pre.session!.id, provider: "anthropic", model: null, kind: "session", estCostVnd: 0,
        idempotencyKey: `a01:${call.run_id}`, weight: "heavy" }, ACTOR);
    } catch (e) {
      return { ok: false, error: `Tạm hoãn phiên theo Resource Manager — hãy gọi ket_thuc_luot ngay, không làm tiếp. ${(e as Error).message}`.slice(0, 500), evidence };
    }
  }
  const tool = toolsFor(orgId, pre.session!, evidence).find((t) => t.name === name);
  if (!tool) return { ok: false, error: `Không có công cụ ${name}`, evidence };
  let out: { ok: boolean; result?: unknown; error?: string; evidence: Evidence[] };
  try { out = { ok: true, result: await tool.run(call.input), evidence }; }
  catch (e) { out = { ok: false, error: (e as Error).message.slice(0, 500), evidence }; }
  // Mã bằng chứng: A01 dẫn mã này trong bang_chung; A02 đối chiếu với nhật ký hệ thống (14/12/2026: A02 không đối chiếu được số A01 nêu
  // vì công cụ đọc không lưu kết quả). Công cụ đọc số liệu không chứa data khách: lưu kết quả rút gọn.
  const ma = `${call.run_id.slice(0, 12)}#${pre.seq}`;
  const snap = out.ok && !NO_SNAPSHOT.has(name) ? JSON.stringify(out.result ?? null).slice(0, 1500) : undefined;
  // Nhiệm vụ do lượt này tạo/chuyển: ghi id để gắn bằng chứng và mở cổng công cụ hành động cho đúng lượt.
  const res = out.result as { id?: unknown; code?: unknown } | undefined;
  const wi = out.ok && (name === "tao_nhiem_vu" || name === "chuyen_trang_thai") && typeof res?.id === "string" ? { wi_id: res.id, wi_code: res.code ?? null } : pre.wiCode != null ? { wi_code: pre.wiCode } : {};
  await audit({ orgId, actor: ACTOR }, "v4.a01.tool", "paperclip_run", call.run_id, out.ok ? "ok" : "error",
    { tool: name, ma, session_task: pre.session!.id, issue_id: call.issue_id ?? null, ...wi, evidence, error: out.error ?? null, ...(snap ? { ket_qua_rut_gon: snap } : {}) });
  return { ...out, ma_bang_chung: ma } as typeof out;
}

export const RunFinish = z.object({
  run_id: z.string().min(1).max(80), summary: z.string().max(4000), status: z.enum(["succeeded", "failed"]).default("succeeded"),
  model: z.string().max(80).nullish(), input_tokens: z.number().int().min(0).nullish(), output_tokens: z.number().int().min(0).nullish(), duration_ms: z.number().int().min(0).nullish(),
});

/** Kết thúc lượt chạy: đóng phiên, ghi sổ chi phí (gói Max: chi phí biên 0 đ, token nếu Paperclip/Claude Code báo; không có thì để 0 và ghi chú). */
export async function finishRun(orgId: string, f: z.infer<typeof RunFinish>) {
  return withOrg(ctxOf(orgId), async (c) => {
    // Lượt không gọi công cụ nào vẫn được ghi sổ (mở phiên rồi đóng ngay).
    await ensureSession(c, orgId, f.run_id, null);
    const s = (await c.query("select id, status from kmc.tasks where org_id = $1 and idempotency_key = $2", [orgId, `v4:a01:${f.run_id}`])).rows[0];
    if (s.status === "running") await c.query("update kmc.tasks set status = $2, output_json = $3 where id = $1", [s.id, f.status, JSON.stringify({ summary: f.summary })]);
    if ((await c.query("select 1 from kmc.llm_calls where org_id = $1 and request_hash = $2", [orgId, `run:${f.run_id}`])).rowCount) return { ok: true, session_task: s.id, duplicate: true };
    await c.query(
      `insert into kmc.llm_calls (org_id, task_id, agent_id, purpose, provider, model, tier, mode, request_hash, input_tokens, output_tokens, cost_vnd, latency_ms, error_code)
       values ($1,$2,'A01','a01_v4_run','anthropic',$3,'subscription','subscription',$4,$5,$6,0,$7,$8)`,
      // error_code chỉ ghi khi lượt thất bại thật. Gói Max không báo token là bình thường (0 đ), không phải lỗi:
      // trước 15/12/2026 ghi "tokens_not_reported" vào error_code → cảnh báo sức khỏe báo nhầm "Lỗi gọi AI 24/72 (> 20%)".
      [orgId, s.id, f.model ?? "claude-code", `run:${f.run_id}`, f.input_tokens ?? 0, f.output_tokens ?? 0, f.duration_ms ?? null, f.status === "failed" ? "RUN_FAILED" : null]);
    return { ok: true, session_task: s.id };
  });
}
