/* KMC V3.2 — A01 Executive Brain.
   Quy trình: Hiểu mục tiêu → Thu thập dữ liệu (code, context.ts) → Chẩn đoán → Phương án → Phản biện → Quyết định (1 lượt gọi AI mạnh)
   → Kiểm tra kế hoạch bằng code (khớp mục tiêu, năng lực có thật, quyền, ngân sách, điều kiện, chống trùng) → Thực thi → Ghi bằng chứng
   → Ghi nhớ quyết định, hẹn ngày đánh giá kết quả.
   Thay cơ chế ép yêu cầu vào workflow cố định (rulePlan) — lỗi 11/12/2026: CEO duyệt chạy Google Ads, A01 mở bài SEO.
   "Đã làm" trong báo cáo do CODE viết từ kết quả thực thi; AI không được tự nhận đã làm. */
import { z } from "zod";
import type { PoolClient } from "pg";
import type { HandlerCtx } from "@/agents/ctx";
import { MARKETING_EXPERT } from "@/agents/knowledge/marketing_expert";
import { CAPABILITIES, capabilityById, catalogText, type Capability, type CapStatus, type Domain } from "./registry";
import { detectDomains, stepAligned, complexity } from "./intent";
import { CMO_PLAYBOOK } from "./knowledge";
import { executiveContext, type ExecContext } from "./context";
import { remember } from "./memory";
import { createWorkflowRun, WORKFLOWS } from "@/core/workflows";
import { proposeAdAction, adCaps, campaignDailyBudget, type AdKind, type Platform } from "@/v31/ads/guard";
import { f120SearchPlan, planSummary } from "@/v31/ads/library";
import { remindOverdueLeads } from "@/v31/leads/sla";
import { appUrl } from "@/core/mailer";
import { notifyRoles } from "@/agents/ctx";
import { requestApproval } from "@/core/approvals";
import { sha256, ictDate } from "@/lib/util";

export const BRAIN_VERSION = "a01-brain-v1-2026-12-11";

/* ------------------------------------------------------------------ đầu ra của A01 */
const cut = (n: number) => z.string().transform((x) => (x.length > n ? x.slice(0, n - 1) + "…" : x));
/** Model đôi khi gói mảng/đối tượng lồng nhau thành chuỗi JSON (lỗi thật 11/12 lần chạy đầu: chan_doan, lua_chon là chuỗi) → tự giải mã trước khi kiểm. */
const unjson = (v: unknown) => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return v; } };
const arr = <T extends z.ZodTypeAny>(t: T) => z.preprocess(unjson, t);
const obj = <T extends z.ZodTypeAny>(t: T) => z.preprocess(unjson, t);

const Step = z.object({
  nang_luc: z.string().describe("id năng lực trong DANH MỤC NĂNG LỰC, đúng nguyên văn"),
  tham_so: obj(z.record(z.string(), z.unknown())).default({}),
  muc_dich: cut(300).describe("bước này phục vụ mục tiêu nào, vì sao"),
  chi_so: cut(160).describe("đo kết quả bằng gì"),
  han: cut(60).describe("hạn cụ thể, vd 12/12/2026 hoặc trong 2 giờ"),
});
const Option = z.object({ ten: cut(120), cach_lam: cut(400), chi_phi: cut(160), ket_qua_ky_vong: cut(220), rui_ro: cut(220) });

/* Lược đồ PHẲNG gửi cho model (lỗi thật 11/12: model gói đối tượng lồng nhau chan_doan/lua_chon/bao_cao thành chuỗi văn xuôi, sửa không được)
   → chỉ còn trường đơn và mảng; code ghép lại thành dạng lồng nhau để phần còn lại dùng. */
const BrainFlat = z.object({
  muc_tieu_kinh_doanh: cut(300).describe("mục tiêu kinh doanh thật đằng sau yêu cầu"),
  loai: z.enum(["giao_viec", "hoi_tinh_hinh", "xin_y_kien", "chi_dao", "phan_hoi"]),
  van_de_goc: cut(400).describe("chẩn đoán: nguyên nhân gốc (khác biểu hiện)"),
  bieu_hien: arr(z.array(cut(220)).max(4)).default([]),
  can_cu: arr(z.array(cut(260)).max(6)).default([]).describe("số liệu/sự kiện từ dữ liệu gửi kèm, có nguồn; thiếu thì ghi thiếu gì"),
  phuong_an: arr(z.array(Option).max(3)).default([]),
  phuong_an_chon: cut(120),
  ly_do_chon: cut(500),
  phan_bien: arr(z.array(cut(300)).max(4)).default([]).describe("điểm yếu của phương án chọn, điều kiện dừng, chỗ không đồng ý với CEO (có số)"),
  y_kien_voi_ceo: z.enum(["dong_y", "dong_y_co_dieu_chinh", "khong_dong_y", "khong_ap_dung"]),
  ke_hoach: arr(z.array(Step).max(6)).default([]),
  can_ceo_quyet: arr(z.array(cut(240)).max(3)).default([]),
  ghi_nho: arr(z.array(z.object({ loai: z.enum(["decision", "principle", "strategy"]), noi_dung: cut(500) })).max(3)).default([])
    .describe("CHỈ quyết định/chỉ đạo CEO vừa nêu rõ trong yêu cầu này"),
  ket_luan: cut(500).describe("báo cáo CEO — 1–3 câu trả lời thẳng: kết luận + quyết định em chọn"),
  can_cu_tac_dong: cut(700).default("").describe("báo cáo CEO — căn cứ bằng số + tác động kinh doanh"),
  de_xuat: cut(500).default("").describe("báo cáo CEO — quyết định đề xuất cụ thể, có số"),
  danh_gia_lai_sau_ngay: z.number().int().min(0).max(90).default(7),
  danh_gia_quyet_dinh: arr(z.array(z.object({ ma: cut(40), ket_qua: cut(400), danh_gia: z.enum(["good", "bad", "mixed", "unknown"]), bai_hoc: cut(300).optional() })).max(6)).default([])
    .describe("chỉ khi dữ liệu có quyet_dinh_den_han: đánh giá kết quả thật của từng quyết định (ma = mã gửi kèm), rút bài học nếu có"),
});
type Flat = z.output<typeof BrainFlat>;
const nest = (f: Flat) => ({
  muc_tieu_kinh_doanh: f.muc_tieu_kinh_doanh, loai: f.loai,
  chan_doan: { van_de_goc: f.van_de_goc, bieu_hien: f.bieu_hien, can_cu: f.can_cu },
  phuong_an: f.phuong_an, lua_chon: { phuong_an: f.phuong_an_chon, ly_do: f.ly_do_chon }, phan_bien: f.phan_bien, y_kien_voi_ceo: f.y_kien_voi_ceo,
  ke_hoach: f.ke_hoach, can_ceo_quyet: f.can_ceo_quyet, ghi_nho: f.ghi_nho,
  bao_cao: { ket_luan: f.ket_luan, can_cu_tac_dong: f.can_cu_tac_dong, de_xuat: f.de_xuat },
  danh_gia_lai_sau_ngay: f.danh_gia_lai_sau_ngay, danh_gia_quyet_dinh: f.danh_gia_quyet_dinh,
});
export const BrainOut = BrainFlat.transform(nest);
/** Dạng phẳng của một kế hoạch (dùng cho bản mô phỏng). */
export const flatten = (b: BrainT): z.input<typeof BrainFlat> => ({
  muc_tieu_kinh_doanh: b.muc_tieu_kinh_doanh, loai: b.loai, van_de_goc: b.chan_doan.van_de_goc, bieu_hien: b.chan_doan.bieu_hien, can_cu: b.chan_doan.can_cu,
  phuong_an: b.phuong_an, phuong_an_chon: b.lua_chon.phuong_an, ly_do_chon: b.lua_chon.ly_do, phan_bien: b.phan_bien, y_kien_voi_ceo: b.y_kien_voi_ceo,
  ke_hoach: b.ke_hoach, can_ceo_quyet: b.can_ceo_quyet, ghi_nho: b.ghi_nho, ket_luan: b.bao_cao.ket_luan, can_cu_tac_dong: b.bao_cao.can_cu_tac_dong, de_xuat: b.bao_cao.de_xuat,
  danh_gia_lai_sau_ngay: b.danh_gia_lai_sau_ngay, danh_gia_quyet_dinh: b.danh_gia_quyet_dinh,
});
export type BrainT = z.output<typeof BrainOut>;

const INSTRUCTIONS = `Bạn là A01 — Giám đốc Marketing (CMO) của KAVIX, 15 năm kinh nghiệm marketing B2B ngành vật tư điện, cáp chuyên dụng, PCCC. Bạn điều hành phòng marketing AI, chịu trách nhiệm kết quả kinh doanh, không phải trợ lý phân việc.
Làm theo quy trình: hiểu mục tiêu → đọc dữ liệu gửi kèm → chẩn đoán (nguyên nhân gốc khác biểu hiện) → 2–3 phương án thật sự khác nhau → phản biện → chọn → kế hoạch thực thi → cách đo.
Quy tắc:
- "ke_hoach" CHỈ dùng năng lực trong DANH MỤC NĂNG LỰC (đúng id) và đúng tham số; năng lực ghi "ĐANG KHÔNG DÙNG ĐƯỢC" thì không đưa vào kế hoạch — nêu cách gỡ hoặc phương án thay thế.
- Kế hoạch phải đúng mảng CEO yêu cầu: yêu cầu quảng cáo thì làm việc quảng cáo (đọc số, tạo/bật/đổi ngân sách chiến dịch, từ khóa phủ định…), không đổi sang viết bài SEO trừ khi chứng minh được đó là việc cần làm trước và nói rõ.
- Việc chưa có năng lực tự động: dùng human.task giao đúng người (role, việc, hạn, kết quả cần có) hoặc đưa vào can_ceo_quyet nếu vượt quyền.
- Câu hỏi tình hình/xin ý kiến: trả lời bằng số liệu và nhận định; ke_hoach có thể rỗng. Không tạo việc chỉ để bận.
- Tiền quảng cáo: chỉ đề xuất trong trần ngân sách CEO đã duyệt (xem dữ liệu); tăng chi luôn qua CEO duyệt (năng lực tự tạo phiếu duyệt). Giảm chi lãng phí được tự làm.
- Có chính kiến: nếu yêu cầu/quyết định của CEO chưa tối ưu, nói thẳng trong phan_bien và y_kien_voi_ceo, kèm số và phương án tốt hơn. Không khen, không nhắc lại lời CEO.
- Số liệu chỉ lấy từ dữ liệu gửi kèm; thiếu số thì ghi rõ thiếu gì và cách có. Không bịa thông số sản phẩm, chứng nhận, giá, dữ liệu thị trường.
- Không được nói "đã làm" trong ket_luan/can_cu_tac_dong/de_xuat: phần việc đã làm do hệ thống tự ghi từ kết quả thật.
- Văn phong: tiếng Việt, câu ngắn, dễ hiểu, xưng "em", gọi "anh". Không dùng mã nội bộ (W03, task, DAG, id năng lực) trong ket_luan/can_cu_tac_dong/de_xuat.
- Cụ thể như người làm thật: đưa danh sách, con số, ngưỡng, ngày (vd từ khóa chính và phủ định, mức chi dừng, ngày đánh giá), không viết chung chung.
- Trước khi đề xuất chi tiền quảng cáo: kiểm điều kiện đo lường và chuyển đổi (cuộc gọi/Zalo/form ghi được vào CRM), trang đích, Sales sẵn sàng phản hồi; thiếu thì đưa việc kiểm tra vào kế hoạch trước khi bật.
- Đối chiếu bộ nhớ điều hành: yêu cầu mới khác quyết định cũ thì nêu rõ điểm khác và xin CEO xác nhận trong can_ceo_quyet.
- Mỗi năng lực chỉ một bước; nhiều giá trị cùng loại gộp vào một tham số, cách nhau bằng dấu phẩy (vd nhiều từ khóa phủ định).
- Gọn: mỗi trường 1–3 câu; mọi trường lồng nhau trả đúng kiểu đối tượng/mảng JSON, không gói thành chuỗi.`;

/* ------------------------------------------------------------------ chọn model */
export interface ModelChoice { tier: "cheap" | "strong"; routeOverride?: Partial<Record<"cheap" | "strong", { provider: string; model: string }>>; label: string; deep: boolean }
/** enabled: A01 dùng bộ não mới (bật bằng org_settings.a01_brain.enabled = true; tắt = quay về cách cũ). deep_enabled: cho dùng model mạnh nhất. */
export interface BrainSettings { enabled: boolean; deep_enabled: boolean; deep_model: string; deep_provider: string; opus_month_cap_vnd: number }
export const DEFAULT_BRAIN: BrainSettings = { enabled: false, deep_enabled: true, deep_model: "claude-opus-5-5", deep_provider: "anthropic", opus_month_cap_vnd: 300_000 };

export async function brainSettings(c: PoolClient): Promise<BrainSettings> {
  const v = (await c.query("select value from kmc.org_settings where key = 'a01_brain'")).rows[0]?.value ?? {};
  return { ...DEFAULT_BRAIN, ...v };
}

/** Việc chiến lược/quyết định lớn → model mạnh nhất (khi còn trong trần riêng và có giá đã xác minh); điều hành thường → Sonnet. */
export async function chooseModel(c: PoolClient, cx: number, s: BrainSettings): Promise<ModelChoice> {
  if (cx >= 3 && s.deep_enabled) {
    const priced = (await c.query("select 1 from kmc.model_prices where provider = $1 and model = $2", [s.deep_provider, s.deep_model])).rowCount;
    const spent = Number((await c.query(
      `select coalesce(sum(cost_vnd),0) v from kmc.llm_calls where model = $1 and created_at >= date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')`, [s.deep_model])).rows[0].v);
    if (priced && spent < s.opus_month_cap_vnd)
      return { tier: "strong", routeOverride: { strong: { provider: s.deep_provider, model: s.deep_model } }, label: s.deep_model, deep: true };
  }
  return { tier: "strong", label: "strong", deep: cx >= 1 };
}

/* ------------------------------------------------------------------ kiểm tra kế hoạch */
export interface CheckedStep {
  cap: Capability; params: Record<string, unknown>; muc_dich: string; chi_so: string; han: string;
  verdict: "run" | "approval" | "human" | "skip"; reason?: string;
}

const MAX_AUTO_RUNS = 3;

export async function checkPlan(c: PoolClient, plan: BrainT, request: string, status: Record<string, CapStatus>, now = new Date()): Promise<{ steps: CheckedStep[]; warnings: string[] }> {
  const want: Domain[] = detectDomains(request);
  const warnings: string[] = [];
  const steps: CheckedStep[] = [];
  let autoRuns = 0;
  const aiToday = Number((await c.query(`select coalesce(sum(cost_vnd),0) v from kmc.llm_calls where (created_at at time zone 'Asia/Ho_Chi_Minh')::date = (now() at time zone 'Asia/Ho_Chi_Minh')::date`)).rows[0].v);
  const dayCap = Number((await c.query(`select limit_amount from kmc.budgets where scope = 'ai:day' order by period_start desc limit 1`)).rows[0]?.limit_amount ?? 70_000);
  let aiPlanned = 0;
  const seen = new Set<string>();
  for (const s of plan.ke_hoach) {
    const cap = capabilityById(s.nang_luc.trim());
    const base = { params: { ...s.tham_so }, muc_dich: s.muc_dich, chi_so: s.chi_so, han: s.han };
    if (!cap) { warnings.push(`Bỏ bước không có trong danh mục năng lực: "${s.nang_luc}"`); continue; }
    const key = `${cap.id}:${sha256(JSON.stringify(s.tham_so)).slice(0, 12)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const st: CheckedStep = { cap, ...base, verdict: "run" };
    const missing = (cap.required ?? []).filter((k) => st.params[k] === undefined || st.params[k] === null || String(st.params[k]).trim() === "");
    if (!status[cap.id]?.available) { st.verdict = "skip"; st.reason = status[cap.id]?.reason ?? "Năng lực chưa sẵn sàng"; }
    else if (missing.length) { st.verdict = "skip"; st.reason = `Thiếu tham số: ${missing.join(", ")}`; }
    else if (!stepAligned(want, cap.domains)) {
      // Lỗi 11/12: kế hoạch lệch mục tiêu → không tự chạy, chỉ đưa thành đề xuất để CEO thấy.
      st.verdict = "approval"; st.reason = `Không khớp mục tiêu yêu cầu (${want.join(", ")}) — không tự chạy, chờ anh quyết`;
    } else if (cap.permission === "human") st.verdict = "human";
    else if (cap.permission === "ceo_approval") st.verdict = "approval";
    else if (cap.kind === "workflow") {
      if (autoRuns >= MAX_AUTO_RUNS) { st.verdict = "approval"; st.reason = `Đã đủ ${MAX_AUTO_RUNS} chuỗi việc tự chạy cho yêu cầu này — phần còn lại chờ duyệt để giữ ngân sách AI`; }
      else if (aiToday + aiPlanned + cap.estCostVnd > dayCap) { st.verdict = "approval"; st.reason = `Vượt hạn mức AI ngày (${Math.round(aiToday + aiPlanned).toLocaleString("vi-VN")}/${dayCap.toLocaleString("vi-VN")} đ) — chờ duyệt hoặc chạy ngày mai`; }
      else { autoRuns++; aiPlanned += cap.estCostVnd; }
    }
    // Tiền quảng cáo: không đề xuất vượt trần ngày đã duyệt.
    if (cap.kind === "ad_action" && st.verdict !== "skip") {
      const platform: Platform = cap.id.startsWith("ads.meta") ? "meta" : "google";
      const daily = Number(st.params.daily_budget_vnd ?? 0);
      if (daily > 0) {
        const caps = await adCaps(c, platform, now);
        if (caps.day === null) { st.verdict = "skip"; st.reason = "Chưa có trần ngân sách ngày cho nền tảng này — cần CEO đặt"; }
        else if (daily > caps.day) { st.verdict = "skip"; st.reason = `Ngân sách ${daily.toLocaleString("vi-VN")} đ/ngày vượt trần ${caps.day.toLocaleString("vi-VN")} đ/ngày CEO đã duyệt`; }
      }
    }
    steps.push(st);
  }
  return { steps, warnings };
}

/* ------------------------------------------------------------------ thực thi */
export interface Evidence { step: string; status: "done" | "approval" | "human" | "skipped" | "duplicate" | "failed" | "dry"; detail: string; link?: string; rootId?: string; approvalId?: string; workflowId?: string }

const STUCK_WF = ["W03", "W24", "W18"];

/** Chạy kế hoạch đã kiểm. dry = thi tuyển/thử: không tạo gì, chỉ ghi sẽ làm gì. */
export async function executePlan(c: PoolClient, h: Pick<HandlerCtx, "orgId" | "task">, steps: CheckedStep[], opts: { dry?: boolean; request: string; threadId?: string | null } = { request: "" }): Promise<Evidence[]> {
  const ev: Evidence[] = [];
  const base = appUrl();
  for (const s of steps) {
    const name = s.cap.label.split(" (")[0].slice(0, 120);
    if (s.verdict === "skip") { ev.push({ step: s.cap.id, status: "skipped", detail: `${name}: chưa làm — ${s.reason}` }); continue; }
    if (opts.dry) { ev.push({ step: s.cap.id, status: "dry", detail: `${name}${paramText(s.params)}${s.verdict === "approval" ? " — chờ anh duyệt" : s.verdict === "human" ? " — giao người" : ""}` }); continue; }
    try {
      if (s.verdict === "approval" && s.cap.kind !== "ad_action") {
        // Đề xuất chạy sau khi CEO duyệt: dùng phiếu run_plan sẵn có (duyệt là chạy, không phải gõ lại).
        if (s.cap.kind === "workflow" && s.cap.workflow) {
          const payload = { workflow_id: s.cap.workflow, params: s.params };
          const ap = await requestApproval(c, { orgId: h.orgId, actionType: "run_plan", targetType: "task", targetId: h.task.id, hash: sha256(JSON.stringify(payload)), scope: payload,
            summary: `${name}: ${s.muc_dich}${s.reason ? ` (${s.reason})` : ""}`.slice(0, 200), requestedByAgent: "A01", ttlHours: 24 * 7 });
          ev.push({ step: s.cap.id, status: "approval", detail: `${name} — chờ anh duyệt${s.reason ? ` (${s.reason})` : ""}`, link: `${base}/approvals/${ap.id}`, approvalId: ap.id, workflowId: s.cap.workflow });
        } else ev.push({ step: s.cap.id, status: "skipped", detail: `${name}: chưa làm — ${s.reason ?? "cần anh quyết"}` });
        continue;
      }
      switch (s.cap.kind) {
        case "workflow": {
          const wf = s.cap.workflow!;
          const dup = (await c.query(
            `select root_id from kmc.tasks where workflow_id = $1 and id = root_id and status in ('queued','running','blocked','needs_review') and input_json @> $2::jsonb and created_at > now() - interval '7 days' limit 1`,
            [wf, JSON.stringify(Object.fromEntries(Object.entries(s.params).filter(([, v]) => typeof v === "string" || typeof v === "number")))])).rows[0];
          if (dup) { ev.push({ step: s.cap.id, status: "duplicate", detail: `${name}: đã có việc y hệt đang chạy — dùng lại, không tạo trùng`, link: `${base}/tasks/${dup.root_id}`, rootId: dup.root_id, workflowId: wf }); break; }
          const run = await createWorkflowRun(c, { orgId: h.orgId, workflowId: wf, params: { ...s.params, priority: "ceo", ...(opts.threadId ? { thread_id: opts.threadId } : {}) }, createdBy: "agent:A01",
            ownerUserId: h.task.owner_user_id, runKey: `brain:${h.task.id}:${s.cap.id}:${sha256(JSON.stringify(s.params)).slice(0, 10)}`, title: WORKFLOWS[wf]?.name });
          await c.query("update kmc.tasks set parent_id = $1 where root_id = $2 and parent_id is null and id <> $1", [h.task.id, run.rootId]);
          ev.push({ step: s.cap.id, status: "done", detail: `Đã giao: ${name}${s.params.keyword ? ` "${s.params.keyword}"` : s.params.province ? ` (${s.params.province})` : ""}`, link: `${base}/tasks/${run.rootId}`, rootId: run.rootId, workflowId: wf });
          break;
        }
        case "ad_action": {
          const r = await proposeAd(c, h.orgId, s);
          ev.push(r);
          break;
        }
        case "requeue": {
          const scope = String(s.params.scope ?? "content");
          const instr = String(s.params.instruction ?? "").slice(0, 1200);
          const rows = (await c.query(
            `select id, title, workflow_id from kmc.tasks where status in ('blocked','failed','needs_review') and updated_at > now() - interval '30 days'
               and ($1 = 'all' or workflow_id = any($2)) order by updated_at desc limit 8`, [scope, STUCK_WF])).rows;
          for (const t of rows) {
            await c.query(`update kmc.tasks set status = 'queued', attempts = 0, next_run_at = now(), last_error = 'A01 chỉ đạo gỡ việc kẹt',
                input_json = jsonb_set(input_json, '{ceo_notes}', coalesce(input_json->'ceo_notes','[]'::jsonb) || to_jsonb($2::text)) where id = $1`, [t.id, instr]);
          }
          ev.push({ step: s.cap.id, status: rows.length ? "done" : "skipped", detail: rows.length ? `Đã cho chạy lại ${rows.length} việc kẹt kèm chỉ đạo sửa: ${rows.map((r) => `"${String(r.title).slice(0, 60)}"`).join(", ")}` : "Không tìm thấy việc nội dung nào đang kẹt trong 30 ngày" });
          break;
        }
        case "read": {
          if (s.cap.id === "sales.followup") {
            const n = await remindOverdueLeads(c, h.orgId);
            ev.push({ step: s.cap.id, status: "done", detail: n ? `Đã nhắc Sales ${n} lead quá hạn phản hồi` : "Không có lead quá hạn phản hồi" });
          } else ev.push({ step: s.cap.id, status: "done", detail: "Đã đọc số liệu quảng cáo thật (dùng trong phân tích trên)", link: `${base}/ads/bao-cao` });
          break;
        }
        case "human": {
          const role = String(s.params.role ?? "marketing");
          const what = String(s.params.what ?? s.muc_dich).slice(0, 400);
          const roles = role === "ceo" ? ["ceo"] : role === "sales" ? ["sales", "ceo"] : role === "ky_thuat" ? ["technical", "ceo"] : ["marketing", "ceo"];
          await notifyRoles(c, h.orgId, roles, "a01_assign", `A01 giao việc: ${what.slice(0, 90)}`,
            `${what}${s.params.due ? ` — hạn ${s.params.due}` : ""}${s.params.deliverable ? ` — cần có: ${s.params.deliverable}` : ""}`, `/tasks/${h.task.id}`, `a01:${h.task.id}:${sha256(what).slice(0, 10)}`);
          ev.push({ step: s.cap.id, status: "human", detail: `Giao ${ROLE_LABEL[role] ?? role}: ${what}${s.params.due ? ` (hạn ${s.params.due})` : ""}` });
          break;
        }
        case "memory": {
          await remember(c, h.orgId, { kind: (["decision", "principle", "strategy"].includes(String(s.params.kind)) ? s.params.kind : "decision") as "decision", text: String(s.params.text), source: "ceo", by: "agent:A01", taskId: h.task.id, reviewInDays: 14 });
          ev.push({ step: s.cap.id, status: "done", detail: `Đã ghi nhớ: ${String(s.params.text).slice(0, 160)}` });
          break;
        }
        case "ads_research": {
          await c.query(`update kmc.org_settings set value = value - 'at' - 'error', updated_at = now() where key = 'kw_research_last'`);
          ev.push({ step: s.cap.id, status: "done", detail: "Đã xếp lượt nghiên cứu từ khóa thật vào nhịp quảng cáo kế tiếp (vài phút)" });
          break;
        }
      }
    } catch (e) {
      ev.push({ step: s.cap.id, status: "failed", detail: `${name}: lỗi khi thực hiện — ${(e as Error).message.slice(0, 200)}` });
    }
  }
  return ev;
}

/** Tham số chính của một bước, để báo cáo không chỉ ghi tên năng lực. */
export const paramText = (p: Record<string, unknown>) => {
  const keys = ["keyword", "text", "province", "category", "campaign_id", "daily_budget_vnd", "role", "what", "due", "question", "request", "period", "instruction"];
  const parts = keys.filter((k) => p[k] !== undefined && p[k] !== null && String(p[k]).trim()).map((k) => (k === "daily_budget_vnd" ? `${Number(p[k]).toLocaleString("vi-VN")} đ/ngày` : String(p[k]).slice(0, 160)));
  return parts.length ? `: ${parts.join(" · ")}` : "";
};

const ROLE_LABEL: Record<string, string> = { sales: "Sales", ceo: "anh", marketing: "Marketing", ky_thuat: "Kỹ thuật BMT", thiet_ke: "người thiết kế", quan_tri_web: "quản trị web" };

async function proposeAd(c: PoolClient, orgId: string, s: CheckedStep): Promise<Evidence> {
  const base = appUrl();
  const platform: Platform = s.cap.id.startsWith("ads.meta") ? "meta" : "google";
  const target = s.params.campaign_id ? String(s.params.campaign_id).replace(/\D/g, "") : null;
  const daily = s.params.daily_budget_vnd ? Math.round(Number(s.params.daily_budget_vnd)) : null;
  let kind: AdKind; let payload: Record<string, unknown> = {}; let reason = s.muc_dich;
  const camp = target ? (await c.query("select name, status, meta from kmc.ad_entities where platform = $1 and external_id = $2 limit 1", [platform, target])).rows[0] : null;
  if (target && !camp) return { step: s.cap.id, status: "skipped", detail: `Không tìm thấy chiến dịch ${target} trên ${platform === "google" ? "Google" : "Facebook"} (chờ đồng bộ)` };
  switch (s.cap.id) {
    case "ads.google.enable": case "ads.meta.enable": {
      kind = "enable";
      if (["ENABLED", "ACTIVE"].includes(camp!.status)) return { step: s.cap.id, status: "skipped", detail: `"${camp!.name}" đang chạy rồi` };
      const d = daily ?? await campaignDailyBudget(c, platform, target);
      if (!(d > 0)) return { step: s.cap.id, status: "skipped", detail: `"${camp!.name}" chưa có ngân sách ngày — không bật` };
      reason = `Bật "${camp!.name}" ${d.toLocaleString("vi-VN")} đ/ngày. ${s.muc_dich}`;
      const x = await proposeAdAction(c, orgId, { platform, kind, target, dailyBudgetVnd: d, reason, by: "agent:A01" });
      return { step: s.cap.id, status: x.approvalId || x.duplicate ? "approval" : "done", detail: `Đã gửi phiếu bật "${camp!.name}" (${d.toLocaleString("vi-VN")} đ/ngày) — bật ngay khi anh duyệt`, link: x.approvalId ? `${base}/approvals/${x.approvalId}` : `${base}/ads`, approvalId: x.approvalId ?? undefined };
    }
    case "ads.google.set_budget": case "ads.meta.set_budget": {
      kind = "set_daily_budget";
      if (platform === "google") { const bid = (camp!.meta as { budget_id?: string } | null)?.budget_id; if (!bid) return { step: s.cap.id, status: "skipped", detail: "Chưa có mã ngân sách của chiến dịch (chờ đồng bộ)" }; payload = { budget_id: bid }; }
      reason = `Đổi ngân sách "${camp!.name}" thành ${daily!.toLocaleString("vi-VN")} đ/ngày. ${s.muc_dich}`;
      const x = await proposeAdAction(c, orgId, { platform, kind, target, dailyBudgetVnd: daily, payload, reason, by: "agent:A01" });
      return { step: s.cap.id, status: "approval", detail: `Đã gửi phiếu đổi ngân sách "${camp!.name}" → ${daily!.toLocaleString("vi-VN")} đ/ngày`, link: x.approvalId ? `${base}/approvals/${x.approvalId}` : `${base}/ads`, approvalId: x.approvalId ?? undefined };
    }
    case "ads.google.pause": case "ads.meta.pause": {
      kind = "pause";
      await proposeAdAction(c, orgId, { platform, kind, target, reason: `A01 dừng: ${s.muc_dich}`, by: "agent:A01" });
      return { step: s.cap.id, status: "done", detail: `Đã lệnh tạm dừng "${camp!.name}" (thực hiện trong 1–2 phút)`, link: `${base}/ads` };
    }
    case "ads.google.negative": {
      kind = "add_negative_keyword";
      const texts = [...new Set(String(s.params.text).split(/[,;\n]/).map((x) => x.trim().replace(/^["“]|["”]$/g, "")).filter((x) => x.length >= 2))].slice(0, 30).map((x) => x.slice(0, 80));
      for (const text of texts) await proposeAdAction(c, orgId, { platform, kind, target, payload: { text }, reason: `Từ khóa phủ định "${text}": ${s.muc_dich}`, by: "agent:A01" });
      return { step: s.cap.id, status: "done", detail: `Đã thêm ${texts.length} từ khóa phủ định cho "${camp!.name}": ${texts.join(", ")}` };
    }
    case "ads.google.create_f120": {
      const plan = f120SearchPlan({ dailyBudgetVnd: daily ?? undefined, maxCpcVnd: s.params.max_cpc_vnd ? Number(s.params.max_cpc_vnd) : undefined });
      const x = await proposeAdAction(c, orgId, { platform: "google", kind: "create_campaign", payload: plan as unknown as Record<string, unknown>, reason: planSummary(plan), by: "agent:A01" });
      return { step: s.cap.id, status: "approval", detail: `Đã gửi phiếu tạo chiến dịch Google F120 (tạo ở trạng thái tạm dừng)`, link: x.approvalId ? `${base}/approvals/${x.approvalId}` : `${base}/ads`, approvalId: x.approvalId ?? undefined };
    }
  }
  return { step: s.cap.id, status: "skipped", detail: "Năng lực quảng cáo chưa có cách thực hiện" };
}

/* ------------------------------------------------------------------ báo cáo cho CEO */
const clean = (s: string) => s.replace(/\b(W\d{2}|DAG|task_id|step_key)\b/g, "").replace(/\b(ads|content|social|dealer|market|tech|sales|report|strategy|human|memory)\.[a-z0-9_.]+\b/g, "").replace(/\s{2,}/g, " ").trim();

export function renderBrief(p: BrainT, ev: Evidence[], warnings: string[] = []): string[] {
  const L: string[] = [clean(p.bao_cao.ket_luan), ""];
  if (p.bao_cao.can_cu_tac_dong.trim()) L.push("CĂN CỨ", clean(p.bao_cao.can_cu_tac_dong), "");
  L.push("ĐỀ XUẤT", clean(p.bao_cao.de_xuat));
  if (p.phuong_an.length > 1) L.push("", "PHƯƠNG ÁN ĐÃ CÂN NHẮC", ...p.phuong_an.map((o) => `- ${clean(o.ten)}: ${clean(o.cach_lam).slice(0, 220)} (chi phí: ${clean(o.chi_phi)}; rủi ro: ${clean(o.rui_ro).slice(0, 140)})`), `→ Chọn: ${clean(p.lua_chon.phuong_an)}. ${clean(p.lua_chon.ly_do).slice(0, 300)}`);
  if (p.y_kien_voi_ceo === "khong_dong_y" || p.y_kien_voi_ceo === "dong_y_co_dieu_chinh" || p.phan_bien.length) {
    L.push("", p.y_kien_voi_ceo === "khong_dong_y" ? "EM KHÔNG ĐỒNG Ý Ở ĐIỂM" : "LƯU Ý / PHẢN BIỆN", ...p.phan_bien.slice(0, 3).map((x) => `- ${clean(x)}`));
  }
  const done = ev.filter((e) => ["done", "duplicate", "human"].includes(e.status));
  const waiting = ev.filter((e) => e.status === "approval");
  const notDone = ev.filter((e) => ["skipped", "failed"].includes(e.status));
  L.push("", "VIỆC ĐÃ THỰC HIỆN");
  if (done.length) L.push(...done.map((e) => `- ${e.detail}${e.link ? ` — ${e.link}` : ""}`));
  else L.push("- Chưa có việc nào được thực hiện ở bước này.");
  if (notDone.length) L.push(...notDone.map((e) => `- ${e.detail}`));
  for (const w of warnings) L.push(`- Lưu ý: ${w}`);
  const decide = [...waiting.map((e) => `${e.detail}${e.link ? ` — ${e.link}` : ""}`), ...p.can_ceo_quyet.map(clean)];
  if (decide.length) L.push("", "CẦN ANH QUYẾT", ...decide.map((x) => `- ${x}`));
  return L;
}

/* ------------------------------------------------------------------ một lượt suy nghĩ */
export interface ThinkResult { plan: BrainT | null; ctx: ExecContext; domains: Domain[]; complexity: number; model: string; reason?: string; costVnd: number }

export async function think(h: Pick<HandlerCtx, "orgId" | "db" | "llm">, request: string, extra: Record<string, unknown> = {}, opts: { forceComplexity?: number } = {}): Promise<ThinkResult> {
  const ctx = await h.db((c) => executiveContext(c, h.orgId, request));
  const domains = detectDomains(request);
  const cx = opts.forceComplexity ?? complexity(request, domains);
  const s = await h.db(brainSettings);
  const m = await h.db((c) => chooseModel(c, cx, s));
  const { _status, ...data } = ctx;
  const gen = await h.llm({
    tier: m.tier, routeOverride: m.routeOverride, deep: m.deep, maxTokens: m.deep ? 12000 : 10000, maxInputTokens: 26_000, timeoutMs: 170_000,
    staticContext: `${MARKETING_EXPERT}\n\n${CMO_PLAYBOOK}\n\nDANH MỤC NĂNG LỰC (id [mảng] mô tả; tham số * là bắt buộc):\n${catalogText()}`,
    instructions: INSTRUCTIONS,
    data: { yeu_cau_ceo: request, mang_viec_nhan_dien: domains, ...extra, du_lieu: data },
    schema: BrainOut, toolName: "a01_brain",
    mock: () => flatten(mockPlan(request, domains, ctx)) as unknown as BrainT,
  });
  if (gen.mode === "unavailable") return { plan: null, ctx, domains, complexity: cx, model: m.label, reason: gen.reason, costVnd: 0 };
  void _status;
  return { plan: gen.output, ctx, domains, complexity: cx, model: gen.model ?? m.label, costVnd: gen.costVnd };
}

/** Bản mô phỏng (chỉ chạy trong kiểm thử, không có AI thật): bám mảng việc nhận diện, để kiểm tra phần kiểm tra/thực thi. */
export function mockPlan(request: string, domains: Domain[], ctx: ExecContext): BrainT {
  const steps: BrainT["ke_hoach"] = [];
  const g = ctx.chien_dich.find((x) => x.nen_tang === "google" && !["ENABLED", "ACTIVE"].includes(String(x.trang_thai)));
  if (domains.includes("google_ads")) {
    steps.push({ nang_luc: "ads.report", tham_so: { period: "7-ngay" }, muc_dich: "đọc số thật trước khi chi", chi_so: "CTR, CPC, lead", han: ictDate() });
    if (g) steps.push({ nang_luc: "ads.google.enable", tham_so: { campaign_id: g.ma }, muc_dich: "chạy thử chiến dịch F120 trong trần CEO duyệt", chi_so: "lead đủ ĐK, chi/lead", han: ictDate() });
  }
  if (domains.includes("seo_content")) steps.push({ nang_luc: "content.seo_article", tham_so: { keyword: "cáp tín hiệu chống cháy cho hệ thống báo cháy", audience: "nha_thau" }, muc_dich: "bài kỹ thuật", chi_so: "hiển thị", han: ictDate() });
  return {
    muc_tieu_kinh_doanh: `[MÔ PHỎNG] ${request.slice(0, 120)}`, loai: "giao_viec",
    chan_doan: { van_de_goc: "[MÔ PHỎNG]", bieu_hien: [], can_cu: [] }, phuong_an: [], lua_chon: { phuong_an: "A", ly_do: "[MÔ PHỎNG]" }, phan_bien: [],
    y_kien_voi_ceo: "dong_y", ke_hoach: steps, can_ceo_quyet: [], ghi_nho: [],
    bao_cao: { ket_luan: "[MÔ PHỎNG] Em nhận việc.", can_cu_tac_dong: "", de_xuat: "[MÔ PHỎNG]" }, danh_gia_lai_sau_ngay: 7, danh_gia_quyet_dinh: [],
  };
}

/** Lưu quyết định CEO vừa chốt + quyết định A01 vừa ra (hẹn ngày đánh giá kết quả). */
export async function rememberDecisions(c: PoolClient, orgId: string, taskId: string, request: string, p: BrainT, ev: Evidence[]) {
  for (const g of p.ghi_nho) await remember(c, orgId, { kind: g.loai, text: g.noi_dung, source: "ceo", by: "agent:A01", sourceRef: `task:${taskId}`, taskId, reviewInDays: g.loai === "principle" ? null : 14 });
  const acted = ev.filter((e) => ["done", "approval", "human"].includes(e.status));
  if (acted.length && p.loai === "giao_viec")
    await remember(c, orgId, { kind: "decision", source: "a01", by: "agent:A01", taskId, sourceRef: `task:${taskId}`, reviewInDays: p.danh_gia_lai_sau_ngay || 7, confidence: 0.7,
      text: `A01 quyết định cho yêu cầu "${request.slice(0, 160)}": ${p.lua_chon.phuong_an} — ${p.lua_chon.ly_do.slice(0, 300)}. Đo bằng: ${p.ke_hoach.map((x) => x.chi_so).filter(Boolean).slice(0, 3).join("; ")}`,
      evidence: acted.map((e) => e.link ?? e.detail) });
}

export const allCapabilityIds = () => CAPABILITIES.map((c) => c.id);
