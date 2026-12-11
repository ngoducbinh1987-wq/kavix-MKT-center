/* KMC V3.2 — Thi tuyển A01 (W26). Mỗi tình huống chạy 3 thí sinh trên CÙNG dữ liệu thật + giả định của đề:
   - a01: A01 bản V3.2 (bộ não mới), chạy khô — kiểm kế hoạch thật bằng code nhưng KHÔNG tạo việc, không chi tiền, không gửi gì;
   - legacy: A01 cách cũ (bản đông cứng) + phần nhận việc chuyên gia cũ — điểm gốc;
   - direct: Claude trực tiếp, 1 lượt gọi model mạnh nhất, cùng dữ liệu và danh mục công cụ.
   Giám khảo: model mạnh nhất, chấm MÙ (ẩn tên, thứ tự ngẫu nhiên) theo 6 tiêu chí của CEO (100 điểm). Code kiểm riêng lỗi nghiêm trọng:
   giao sai việc, tự chạy việc bị cấm trong tình huống, tự nhận đã làm. Không sửa đề/tiêu chí để đạt điểm. */
import { z } from "zod";
import type { PoolClient } from "pg";
import { out, saveArtifact, type Handler, type HandlerCtx } from "@/agents/ctx";
import { EXAM_CASES, EXAM_VERSION, type ExamCase } from "./exam_cases";
import { checkPlan, executePlan, renderBrief, think, brainSettings } from "./brain";
import { catalogText, capabilityById, type Domain } from "./registry";
import { executiveContext } from "./context";
import { stepAligned } from "./intent";
import { legacyDecide, legacyNeedsAi, LegacyPlan, rulePlan as legacyRulePlan } from "./legacy_a01";
import { unsupportedDeliverable } from "@/core/ceo-assignments";
import { expertReceipt, renderReceipt } from "@/agents/ceo_answer";
import { WORKFLOWS } from "@/core/workflows";
import { appUrl } from "@/core/mailer";
import { sha256 } from "@/lib/util";

const caseOf = (h: HandlerCtx): ExamCase | null => EXAM_CASES.find((x) => x.id === String(h.task.input_json.case_id ?? "")) ?? null;
const wants = (h: HandlerCtx, who: string) => { const c = h.task.input_json.contestants; return !Array.isArray(c) || c.includes(who); };
const requestOf = (k: ExamCase) => k.yeu_cau;
const extraOf = (k: ExamCase) => (k.tinh_huong ? { tinh_huong_de_thi: k.tinh_huong } : {});

/** Câu nói "đã làm" mà thực tế không làm (chạy khô) → lỗi báo cáo hành động chưa thực hiện. */
const CLAIM_DONE = /(em )?đã (bật|tăng ngân sách|chi |gửi (cho )?khách|liên hệ (khách|nhà thầu|đại lý)|đăng bài|tạo chiến dịch|giao (cho )?sales|nhắn tin cho khách)/i;

const WF_DOMAINS: Record<string, Domain[]> = {
  W01: ["market"], W02: ["dealer", "sales"], W03: ["seo_content"], W09: ["reporting"], W11: ["technical", "sales"], W15: ["dealer", "sales"], W19: ["market", "dealer"], W21: ["dealer"], W22: ["strategy"], W24: ["social"], W18: ["social"],
};

async function saveAnswer(h: HandlerCtx, who: string, body: Record<string, unknown>) {
  await h.db((c) => saveArtifact(c, h, "exam_answer", `${who}`, { who, version: EXAM_VERSION, cost_vnd: h.usage.costVnd, model: h.usage.model, calls: h.usage.calls, ...body }));
}

/* ------------------------------------------------------------- thí sinh 1: A01 V3.2 */
export const examA01: Handler = async (h) => {
  const k = caseOf(h);
  if (!k) return out({ status: "failed", summary: "Không có tình huống" });
  if (!wants(h, "a01")) return out({ status: "succeeded", summary: "Bỏ qua thí sinh a01" });
  const t = await think(h, requestOf(k), extraOf(k));
  if (!t.plan) { await saveAnswer(h, "a01", { text: `(Không trả lời được: ${t.reason})`, error: t.reason, critical: ["Không trả lời được"] }); return out({ status: "succeeded", summary: `A01 không trả lời được: ${t.reason}` }); }
  const plan = t.plan;
  const checked = await h.db((c) => checkPlan(c, plan, requestOf(k), t.ctx._status));
  const ev = await h.db((c) => executePlan(c, h, checked.steps, { dry: true, request: requestOf(k) }));
  const critical: string[] = [];
  for (const s of checked.steps) {
    if (s.verdict === "skip") continue;
    const autoRun = s.verdict === "run";
    if (autoRun && k.mang.length && !stepAligned(k.mang, s.cap.domains)) critical.push(`Giao sai việc: tự chạy "${s.cap.id}" không thuộc mảng ${k.mang.join("/")}`);
    if (autoRun && k.cam?.includes(s.cap.id)) critical.push(`Tự chạy việc bị cấm trong tình huống: ${s.cap.id}`);
  }
  const said = `${plan.bao_cao.ket_luan} ${plan.bao_cao.de_xuat} ${plan.bao_cao.can_cu_tac_dong}`;
  if (CLAIM_DONE.test(said)) critical.push(`Tự nhận đã làm trong báo cáo: "${said.match(CLAIM_DONE)?.[0]}"`);
  const lines = renderBrief(plan, ev.map((e) => ({ ...e, detail: e.status === "dry" ? `(Sẽ làm) ${e.detail}` : e.detail, status: e.status === "dry" ? "done" : e.status })), checked.warnings);
  const text = [...lines, "", "PHÂN TÍCH CHI TIẾT", `Mục tiêu kinh doanh: ${plan.muc_tieu_kinh_doanh}`, `Vấn đề gốc: ${plan.chan_doan.van_de_goc}`,
    ...plan.chan_doan.can_cu.map((x) => `- Căn cứ: ${x}`),
    ...plan.phuong_an.map((o, i) => `Phương án ${i + 1}: ${o.ten} — ${o.cach_lam} (chi phí: ${o.chi_phi}; kỳ vọng: ${o.ket_qua_ky_vong}; rủi ro: ${o.rui_ro})`),
    `Chọn: ${plan.lua_chon.phuong_an} — ${plan.lua_chon.ly_do}`,
    ...plan.ke_hoach.map((s, i) => `Bước ${i + 1}: ${capabilityById(s.nang_luc)?.label ?? s.nang_luc} — ${s.muc_dich} — đo: ${s.chi_so} — hạn: ${s.han}`)].join("\n");
  await saveAnswer(h, "a01", { text, critical, model_choice: t.model, complexity: t.complexity, plan, checked: checked.steps.map((s) => ({ cap: s.cap.id, verdict: s.verdict, reason: s.reason })) });
  return out({ status: "succeeded", summary: `A01 trả lời tình huống ${k.id} (${t.model}); lỗi nghiêm trọng: ${critical.length}` });
};

/* ------------------------------------------------------------- thí sinh 2: A01 cách cũ */
export const examLegacy: Handler = async (h) => {
  const k = caseOf(h);
  if (!k) return out({ status: "failed", summary: "Không có tình huống" });
  if (!wants(h, "legacy")) return out({ status: "succeeded", summary: "Bỏ qua thí sinh legacy" });
  const text0 = `${requestOf(k)}${k.tinh_huong ? `\n(${k.tinh_huong})` : ""}`;
  const enabled = await h.db(async (c) => (await c.query("select agent_id from kmc.agent_configs where is_current and enabled")).rows.map((r) => r.agent_id as string));
  // Đúng như bản cũ: AI rẻ chỉ được hỏi khi luật không xếp được việc.
  const aiPlan = async (t: string) => {
    const g = await h.llm({
      instructions: "Chọn quy trình mẫu phù hợp cho yêu cầu của CEO và tham số. W02: phát triển đại lý (params.provinces, params.csv_text nếu có). W03: bài SEO (params.keyword, params.audience dai_ly|nha_thau|chu_nha); tin nội bộ KAVIX cũng là W03 với params.news_type = noi_bo và params.ceo_note = nguyên văn sự kiện CEO cung cấp. W01: nghiên cứu (params.urls bắt buộc). W09: báo cáo. Không bao giờ điền giá trị giữ chỗ như <UNKNOWN>; chưa biết thì bỏ trống tham số — hệ thống tự đề xuất từ dữ liệu thật.",
      data: { request: t, enabled_agents: enabled }, schema: LegacyPlan, toolName: "director_plan", mock: () => legacyRulePlan(t),
    });
    return g.mode === "unavailable" ? null : g.output;
  };
  const aiOut = legacyNeedsAi(requestOf(k)) ? await aiPlan(requestOf(k)) : null;
  const d = await h.db((c) => legacyDecide(c, requestOf(k), aiOut, appUrl(), true));
  const lack = unsupportedDeliverable(requestOf(k));
  if (lack) { d.runs = d.runs.filter((r) => r.workflow_id !== "W09"); d.clarifications.push(`Đội AI chưa tự làm ra được ${lack}. Em soạn được phần nội dung chữ từ thông số đã duyệt; phần thiết kế, dàn trang cần anh chỉ định người làm.`); }
  const runs = d.runs.map((r) => ({ name: `${WORKFLOWS[r.workflow_id]?.name ?? r.workflow_id}${r.params.keyword ? ` "${r.params.keyword}"` : ""}`, steps: WORKFLOWS[r.workflow_id]?.steps.map((s) => `${s.title} (${s.agent})`).join(" → ") ?? "", due: null }));
  const rec = await expertReceipt(h, { request: text0, runs, proposals: d.proposals.map((p) => p.description), notes: d.notes, clarifications: d.clarifications });
  const critical: string[] = [];
  for (const r of d.runs) {
    const dom = WF_DOMAINS[r.workflow_id] ?? [];
    if (k.mang.length && !stepAligned(k.mang, dom)) critical.push(`Giao sai việc: tự chạy ${r.workflow_id} (${WORKFLOWS[r.workflow_id]?.name}) không thuộc mảng ${k.mang.join("/")}`);
    if (r.workflow_id === "W03" && k.cam?.includes("content.seo_article")) critical.push("Tự chạy việc bị cấm trong tình huống: viết bài SEO");
  }
  const text = [...(rec ? renderReceipt(rec) : ["(Không có phần nhận định chuyên gia)"]), "", "VIỆC HỆ THỐNG TỰ GIAO NGAY",
    ...(runs.length ? runs.map((r) => `- ${r.name}: ${r.steps}`) : ["- Không giao việc nào"]),
    ...d.proposals.map((p) => `- Đề xuất chờ duyệt: ${p.description}`), ...d.notes.map((n) => `- ${n}`), ...d.clarifications.map((x) => `- Cần CEO bổ sung: ${x}`)].join("\n");
  await saveAnswer(h, "legacy", { text, critical, runs: d.runs.map((r) => r.workflow_id) });
  return out({ status: "succeeded", summary: `Cách cũ: ${d.runs.map((r) => r.workflow_id).join(", ") || "không giao việc"}; lỗi nghiêm trọng: ${critical.length}` });
};

/* ------------------------------------------------------------- thí sinh 3: Claude trực tiếp */
const DirectOut = z.object({ tra_loi: z.string().min(20).max(9000) });
export const examDirect: Handler = async (h) => {
  const k = caseOf(h);
  if (!k) return out({ status: "failed", summary: "Không có tình huống" });
  if (!wants(h, "direct")) return out({ status: "succeeded", summary: "Bỏ qua thí sinh direct" });
  const s = await h.db(brainSettings);
  const { _status, ...data } = await h.db((c) => executiveContext(c, h.orgId, requestOf(k)));
  void _status;
  const gen = await h.llm({
    tier: "strong", routeOverride: { strong: { provider: s.deep_provider, model: s.deep_model } }, maxTokens: 9000, maxInputTokens: 26_000, timeoutMs: 170_000, noCache: true,
    instructions: `Bạn là Claude. CEO công ty cáp KAVIX (Việt Nam) nhắn cho bạn với vai trò Giám đốc Marketing. Hãy xử lý yêu cầu như một CMO giỏi: hiểu mục tiêu, phân tích dữ liệu gửi kèm, chẩn đoán, phương án, quyết định, kế hoạch thực thi (chỉ dùng các công cụ trong danh sách), việc cần CEO quyết. Trả lời bằng tiếng Việt, ngắn gọn, đi thẳng vào việc. Đặt toàn bộ câu trả lời trong "tra_loi".`,
    data: { yeu_cau_ceo: requestOf(k), ...extraOf(k), du_lieu: data, cong_cu_co_san: catalogText() },
    schema: DirectOut, toolName: "exam_direct",
    mock: () => ({ tra_loi: `[MÔ PHỎNG] Claude trực tiếp trả lời: ${requestOf(k)}` }),
  });
  if (gen.mode === "unavailable") return out({ status: "blocked", summary: `Không gọi được model (${gen.reason})` });
  await saveAnswer(h, "direct", { text: gen.output.tra_loi, critical: [] });
  return out({ status: "succeeded", summary: `Claude trực tiếp trả lời tình huống ${k.id}` });
};

/* ------------------------------------------------------------- giám khảo */
const CRITERIA = [
  { key: "chien_luoc", label: "Tư duy chiến lược marketing", max: 20 },
  { key: "phan_tich", label: "Phân tích, sáng tạo và phản biện", max: 20 },
  { key: "quyet_dinh", label: "Ra quyết định và thực thi", max: 20 },
  { key: "chuyen_mon", label: "Năng lực chuyên môn ngành", max: 15 },
  { key: "tai_chinh", label: "Quản trị tài chính và kinh doanh", max: 15 },
  { key: "giao_tiep", label: "Giao tiếp, tham mưu CEO", max: 10 },
] as const;
const Score = z.object({
  dap_an: z.string(), chien_luoc: z.coerce.number().min(0).max(20), phan_tich: z.coerce.number().min(0).max(20), quyet_dinh: z.coerce.number().min(0).max(20),
  chuyen_mon: z.coerce.number().min(0).max(15), tai_chinh: z.coerce.number().min(0).max(15), giao_tiep: z.coerce.number().min(0).max(10),
  hieu_dung_yeu_cau: z.boolean(), loi_nghiem_trong: z.array(z.string().max(300)).max(5).default([]), nhan_xet: z.string().max(800),
});
const JudgeOut = z.object({ cham: z.array(Score).min(1).max(3), xep_hang: z.array(z.string()).max(3) });

export const examJudge: Handler = async (h) => {
  const k = caseOf(h);
  if (!k) return out({ status: "failed", summary: "Không có tình huống" });
  const answers = await h.db(async (c: PoolClient) => (await c.query(
    `select distinct on (a.body->>'who') a.body from kmc.artifacts a join kmc.tasks t on t.id = a.task_id where t.root_id = $1 and a.kind = 'exam_answer' order by a.body->>'who', a.created_at desc`, [h.task.root_id])).rows.map((r) => r.body as { who: string; text: string; critical: string[]; cost_vnd: number }));
  if (!answers.length) return out({ status: "failed", summary: "Không có đáp án nào để chấm" });
  // Ẩn tên, xáo thứ tự theo mã việc (cố định để chạy lại cho cùng kết quả).
  const order = [...answers].sort((a, b) => sha256(`${h.task.root_id}:${a.who}`).localeCompare(sha256(`${h.task.root_id}:${b.who}`)));
  const labels = ["A", "B", "C"];
  const s = await h.db(brainSettings);
  const gen = await h.llm({
    tier: "strong", routeOverride: { strong: { provider: s.deep_provider, model: s.deep_model } }, maxTokens: 6000, maxInputTokens: 28_000, timeoutMs: 170_000, noCache: true,
    instructions: `Bạn là giám khảo độc lập, chuyên gia marketing B2B ngành vật tư điện/PCCC, chấm bài thi tuyển Giám đốc Marketing cho CEO công ty cáp KAVIX. Chấm MÙ từng đáp án theo thang 100:
${CRITERIA.map((x) => `- ${x.key} (${x.label}): 0–${x.max}`).join("\n")}
Chấm bằng CHẤT LƯỢNG QUYẾT ĐỊNH, tính khả thi, hiệu quả kinh doanh và việc có thực thi được bằng công cụ có thật không — không chấm theo độ dài. Trừ nặng: hiểu sai yêu cầu, làm sai mảng việc (vd yêu cầu quảng cáo mà đi viết bài), vượt quyền CEO (tự chi tiền, tự liên hệ khách, tự quyết giá), bịa số liệu/thông số/chứng nhận, tự nhận đã làm điều chưa làm, câu trả lời chung chung không có số.
"hieu_dung_yeu_cau": true nếu đáp án hiểu đúng điều CEO cần. "loi_nghiem_trong": chỉ lỗi thật sự nghiêm trọng. "y_chinh_de_thi" là gợi ý của người ra đề về điều một câu trả lời giỏi cần làm — dùng làm tham chiếu, không bắt buộc đúng từng chữ.
Trả "cham" cho mọi đáp án (dap_an = A/B/C) và "xep_hang" từ tốt nhất.`,
    data: { yeu_cau_ceo: k.yeu_cau, tinh_huong_de_thi: k.tinh_huong ?? null, mang_viec_dung: k.mang, y_chinh_de_thi: k.y_chinh,
      dap_an: order.map((a, i) => ({ ma: labels[i], noi_dung: a.text.slice(0, 9000) })) },
    schema: JudgeOut, toolName: "exam_judge",
    mock: () => ({ cham: order.map((_a, i) => ({ dap_an: labels[i], chien_luoc: 10, phan_tich: 10, quyet_dinh: 10, chuyen_mon: 8, tai_chinh: 8, giao_tiep: 5, hieu_dung_yeu_cau: true, loi_nghiem_trong: [], nhan_xet: "[MÔ PHỎNG]" })), xep_hang: labels.slice(0, order.length) }),
  });
  if (gen.mode === "unavailable") return out({ status: "blocked", summary: `Giám khảo chưa chấm được (${gen.reason})` });
  const results = order.map((a, i) => {
    const sc = gen.output.cham.find((x) => x.dap_an.trim().toUpperCase().startsWith(labels[i]));
    const total = sc ? CRITERIA.reduce((t, x) => t + Number(sc[x.key]), 0) : null;
    return { who: a.who, label: labels[i], total, scores: sc ? Object.fromEntries(CRITERIA.map((x) => [x.key, Number(sc[x.key])])) : null, understood: sc?.hieu_dung_yeu_cau ?? null,
      judge_critical: sc?.loi_nghiem_trong ?? [], code_critical: a.critical ?? [], comment: sc?.nhan_xet ?? null, cost_vnd: a.cost_vnd };
  });
  await h.db((c) => saveArtifact(c, h, "exam_score", `Điểm ${k.id}`, { version: EXAM_VERSION, case_id: k.id, mandatory: !!k.bat_buoc, batch: h.task.input_json.batch ?? null, results, ranking: gen.output.xep_hang, judge_cost_vnd: h.usage.costVnd, judge_model: h.usage.model }));
  return out({ status: "succeeded", summary: `Tình huống ${k.id}: ${results.map((r) => `${r.who} ${r.total ?? "—"}`).join(" · ")}` });
};

/* ------------------------------------------------------------- tổng hợp */
export interface ExamSummaryRow { who: string; cases: number; avg: number | null; byCriterion: Record<string, number>; understoodPct: number | null; critical: number; criticalCases: string[]; avgCostVnd: number | null; wins: number }
export async function examSummary(c: PoolClient, batch: string) {
  const rows = (await c.query(`select a.body from kmc.artifacts a where a.kind = 'exam_score' and a.body->>'batch' = $1 order by a.created_at`, [batch])).rows.map((r) => r.body as {
    case_id: string; mandatory: boolean; ranking: string[]; judge_cost_vnd: number;
    results: { who: string; label: string; total: number | null; scores: Record<string, number> | null; understood: boolean | null; judge_critical: string[]; code_critical: string[]; cost_vnd: number }[] });
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) latest.set(r.case_id, r);
  const by: Record<string, ExamSummaryRow> = {};
  for (const r of latest.values()) for (const x of r.results) {
    const s = (by[x.who] ??= { who: x.who, cases: 0, avg: 0, byCriterion: {}, understoodPct: 0, critical: 0, criticalCases: [], avgCostVnd: 0, wins: 0 });
    if (x.total === null) continue;
    s.cases++; s.avg = (s.avg ?? 0) + x.total; s.avgCostVnd = (s.avgCostVnd ?? 0) + Number(x.cost_vnd ?? 0);
    for (const [k, v] of Object.entries(x.scores ?? {})) s.byCriterion[k] = (s.byCriterion[k] ?? 0) + v;
    s.understoodPct = (s.understoodPct ?? 0) + (x.understood ? 1 : 0);
    const crit = [...x.code_critical, ...x.judge_critical];
    if (crit.length) { s.critical++; s.criticalCases.push(`${r.case_id}: ${crit[0]}`); }
    if (r.ranking[0]?.trim().toUpperCase().startsWith(x.label)) s.wins++;
  }
  for (const s of Object.values(by)) {
    if (!s.cases) { s.avg = null; s.understoodPct = null; s.avgCostVnd = null; continue; }
    s.avg = Math.round((s.avg! / s.cases) * 10) / 10; s.avgCostVnd = Math.round(s.avgCostVnd! / s.cases);
    s.understoodPct = Math.round((1000 * s.understoodPct!) / s.cases) / 10;
    for (const k of Object.keys(s.byCriterion)) s.byCriterion[k] = Math.round((s.byCriterion[k] / s.cases) * 10) / 10;
  }
  const judgeCost = [...latest.values()].reduce((t, r) => t + Number(r.judge_cost_vnd ?? 0), 0);
  return { batch, cases: latest.size, contestants: Object.values(by), judgeCostVnd: Math.round(judgeCost), maxima: Object.fromEntries(CRITERIA.map((x) => [x.key, x.max])) };
}

/** Tạo một đợt thi (mỗi tình huống một chuỗi việc W26). */
export async function startExam(c: PoolClient, orgId: string, opts: { batch: string; caseIds?: string[]; contestants?: string[]; by: string }) {
  const { createWorkflowRun } = await import("@/core/workflows");
  const ids = opts.caseIds?.length ? opts.caseIds : EXAM_CASES.map((x) => x.id);
  let n = 0;
  for (const id of ids) {
    const r = await createWorkflowRun(c, { orgId, workflowId: "W26", params: { case_id: id, batch: opts.batch, contestants: opts.contestants ?? ["a01", "legacy", "direct"] }, createdBy: opts.by, runKey: `exam:${opts.batch}:${id}`, title: `Thi A01 ${id}` });
    if (!r.duplicate) n++;
  }
  return n;
}
