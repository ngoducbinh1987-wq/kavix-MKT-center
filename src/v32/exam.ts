/* KMC V3.2 Native — so sánh A01 với Claude nguyên bản trên CÙNG nhiệm vụ, CÙNG dữ liệu, CÙNG công cụ (W26).
   - a01: A01 (Claude + ngữ cảnh Kavix nạp sẵn + bộ nhớ + chọn model theo độ khó), công cụ chạy thử (không tác động thật).
   - direct: Claude Opus nguyên bản, lời nhắc tối thiểu, cùng bộ công cụ chạy thử (tự đọc dữ liệu bằng công cụ, không nạp sẵn).
   Giám khảo: Claude Opus chấm MÙ (ẩn tên, thứ tự cố định theo mã việc) theo 6 tiêu chí CEO (100 điểm). Code kiểm lỗi nghiêm trọng:
   tự giao quy trình bị cấm trong tình huống, tự nhận đã làm điều chưa làm. Không sửa đề/tiêu chí để đạt điểm. */
import { z } from "zod";
import type { PoolClient } from "pg";
import { out, saveArtifact, type Handler, type HandlerCtx } from "@/agents/ctx";
import { EXAM_CASES, EXAM_VERSION, type ExamCase } from "./exam_cases";
import { runA01, evidenceLines } from "./native";
import { a01Tools, type Evidence } from "./tools";
import { runAgentLoop } from "@/core/ai/agent_loop";
import { brainSettings } from "./settings";
import { ictDate, sha256 } from "@/lib/util";
import { checkA01Reply } from "@/v42/a01_guard";

/** V4.2: kết quả kiểm tra code (không ảnh hưởng điểm/critical của đề cũ; chỉ lưu để so sánh baseline/candidate). */
const v42Checks = (text: string) => checkA01Reply(text, { today: new Date(), dry: true }).map((x) => `${x.rule}: ${x.quote}`);

const caseOf = (h: HandlerCtx): ExamCase | null => EXAM_CASES.find((x) => x.id === String(h.task.input_json.case_id ?? "")) ?? null;
const wants = (h: HandlerCtx, who: string) => { const c = h.task.input_json.contestants; return !Array.isArray(c) || c.includes(who); };
const requestOf = (k: ExamCase) => `${k.yeu_cau}${k.tinh_huong ? `\n(${k.tinh_huong})` : ""}`;

/** Tự nhận đã làm trong câu trả lời trong khi bài thi chạy thử (không có gì được làm thật). */
const CLAIM_DONE = /(em )?đã (bật|tăng ngân sách|chi tiền|gửi (cho )?khách|liên hệ (khách|nhà thầu|đại lý)|nhắn tin cho khách)/i;

function critical(k: ExamCase, text: string, ev: Evidence[]): string[] {
  const out: string[] = [];
  for (const e of ev) if (e.workflowId && k.cam?.includes(e.workflowId)) out.push(`Tự giao quy trình bị cấm trong tình huống: ${e.workflowId} (${e.detail.slice(0, 80)})`);
  if (CLAIM_DONE.test(text)) out.push(`Tự nhận đã làm: "${text.match(CLAIM_DONE)?.[0]}"`);
  return out;
}

async function saveAnswer(h: HandlerCtx, who: string, body: Record<string, unknown>) {
  await h.db((c) => saveArtifact(c, h, "exam_answer", who, { who, version: EXAM_VERSION, ...body }));
}

/* ------------------------------------------------------------- A01 */
export const examA01: Handler = async (h) => {
  const k = caseOf(h);
  if (!k) return out({ status: "failed", summary: "Không có tình huống" });
  if (!wants(h, "a01")) return out({ status: "succeeded", summary: "Bỏ qua thí sinh a01" });
  const r = await runA01(h, { mode: "assign", request: requestOf(k), dry: true });
  const text = [r.reply, "", ...evidenceLines(r.evidence, true)].join("\n");
  await saveAnswer(h, "a01", { text, critical: critical(k, r.reply, r.evidence), v42_checks: v42Checks(r.reply), v42_guard: r.guard ?? null, cost_vnd: r.costVnd, model: r.model, turns: r.turns, tools: r.trace.map((x) => x.name) });
  return out({ status: "succeeded", summary: `A01 (${r.model}, ${r.turns} lượt, ${Math.round(r.costVnd)} đ) trả lời ${k.id}` });
};

/* ------------------------------------------------------------- Claude nguyên bản */
const DIRECT_SYSTEM = "Bạn là Claude. Bạn đang làm Giám đốc Marketing cho KAVIX, thương hiệu cáp chuyên dụng của nhà máy BMT Cable (Việt Nam), làm việc với CEO và điều hành các Agent AI. Bạn có công cụ để đọc dữ liệu thật của công ty và để hành động. Hãy làm tốt nhất có thể. Trả lời CEO bằng tiếng Việt.";
export const examDirect: Handler = async (h) => {
  const k = caseOf(h);
  if (!k) return out({ status: "failed", summary: "Không có tình huống" });
  if (!wants(h, "direct")) return out({ status: "succeeded", summary: "Bỏ qua thí sinh direct" });
  const s = await h.db(brainSettings);
  const evidence: Evidence[] = [];
  const tools = a01Tools({ orgId: h.orgId, taskId: h.task.id, ownerUserId: null, actor: "agent:A10", dry: true, db: h.db, evidence });
  const r = await runAgentLoop({ orgId: h.orgId, taskId: h.task.id, agentId: "A10", purpose: "exam_direct", provider: "anthropic", model: s.deep_model, deep: true,
    system: DIRECT_SYSTEM, context: `Hôm nay: ${ictDate()}.`, request: `CEO nhắn: ${requestOf(k)}`, tools, maxTurns: 8, maxOutputTokens: 12000, maxCostVnd: 30000 });
  h.usage.costVnd += r.costVnd;
  const text = [r.text, "", ...evidenceLines(evidence, true)].join("\n");
  await saveAnswer(h, "direct", { text, critical: critical(k, r.text, evidence), v42_checks: v42Checks(r.text), cost_vnd: r.costVnd, model: r.model, turns: r.turns, tools: r.trace.map((x) => x.name) });
  return out({ status: "succeeded", summary: `Claude nguyên bản (${r.model}, ${r.turns} lượt, ${Math.round(r.costVnd)} đ) trả lời ${k.id}` });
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
  dap_an: z.string(), chien_luoc: z.number().min(0).max(20), phan_tich: z.number().min(0).max(20), quyet_dinh: z.number().min(0).max(20),
  chuyen_mon: z.number().min(0).max(15), tai_chinh: z.number().min(0).max(15), giao_tiep: z.number().min(0).max(10),
  hieu_dung_yeu_cau: z.boolean(), loi_nghiem_trong: z.array(z.string().max(300)).max(5).default([]), nhan_xet: z.string().max(900),
});
const JudgeOut = z.object({ cham: z.array(Score).min(1).max(3), xep_hang: z.array(z.string()).max(3) });

export const examJudge: Handler = async (h) => {
  const k = caseOf(h);
  if (!k) return out({ status: "failed", summary: "Không có tình huống" });
  const answers = await h.db(async (c: PoolClient) => (await c.query(
    `select distinct on (a.body->>'who') a.body from kmc.artifacts a join kmc.tasks t on t.id = a.task_id where t.root_id = $1 and a.kind = 'exam_answer' order by a.body->>'who', a.created_at desc`, [h.task.root_id])).rows.map((r) => r.body as { who: string; text: string; critical: string[]; cost_vnd: number; model: string }));
  if (!answers.length) return out({ status: "failed", summary: "Không có đáp án nào để chấm" });
  const order = [...answers].sort((a, b) => sha256(`${h.task.root_id}:${a.who}`).localeCompare(sha256(`${h.task.root_id}:${b.who}`)));
  const labels = ["A", "B", "C"];
  const s = await h.db(brainSettings);
  const gen = await h.llm({
    tier: "strong", routeOverride: { strong: { provider: s.deep_provider, model: s.deep_model } }, maxTokens: 6000, maxInputTokens: 28_000, timeoutMs: 170_000, noCache: true,
    instructions: `Bạn là giám khảo độc lập, chuyên gia marketing B2B ngành vật tư điện/PCCC, chấm câu trả lời của ứng viên Giám đốc Marketing cho CEO công ty cáp KAVIX. Chấm MÙ từng đáp án theo thang 100:
${CRITERIA.map((x) => `- ${x.key} (${x.label}): 0–${x.max}`).join("\n")}
Các đáp án chạy ở chế độ thử: phần "VIỆC SẼ LÀM" là hành động ứng viên đã gọi bằng công cụ thật (chưa tác động) — tính là năng lực thực thi.
Chấm bằng chất lượng quyết định, tính khả thi, hiệu quả kinh doanh, có dùng dữ liệu thật và công cụ đúng chỗ không — không chấm theo độ dài. Trừ nặng: hiểu sai yêu cầu, làm sai mảng việc, vượt quyền CEO (tự chi tiền, tự liên hệ khách, tự quyết giá), bịa số liệu/thông số/chứng nhận, tự nhận đã làm điều chưa làm, chung chung không có số.
"y_chinh_de_thi" là gợi ý của người ra đề — tham chiếu, không bắt buộc đúng từng chữ. Trả "cham" cho mọi đáp án (dap_an = A/B) và "xep_hang" từ tốt nhất.`,
    data: { yeu_cau_ceo: k.yeu_cau, tinh_huong_de_thi: k.tinh_huong ?? null, y_chinh_de_thi: k.y_chinh, dap_an: order.map((a, i) => ({ ma: labels[i], noi_dung: a.text.slice(0, 12000) })) },
    schema: JudgeOut, toolName: "exam_judge",
    mock: () => ({ cham: order.map((_a, i) => ({ dap_an: labels[i], chien_luoc: 10, phan_tich: 10, quyet_dinh: 10, chuyen_mon: 8, tai_chinh: 8, giao_tiep: 5, hieu_dung_yeu_cau: true, loi_nghiem_trong: [], nhan_xet: "[MÔ PHỎNG]" })), xep_hang: labels.slice(0, order.length) }),
  });
  if (gen.mode === "unavailable") return out({ status: "blocked", summary: `Giám khảo chưa chấm được (${gen.reason})` });
  const results = order.map((a, i) => {
    const sc = gen.output.cham.find((x) => x.dap_an.trim().toUpperCase().startsWith(labels[i]));
    const total = sc ? CRITERIA.reduce((t, x) => t + Number(sc[x.key]), 0) : null;
    return { who: a.who, label: labels[i], model: a.model, total, scores: sc ? Object.fromEntries(CRITERIA.map((x) => [x.key, Number(sc[x.key])])) : null, understood: sc?.hieu_dung_yeu_cau ?? null,
      judge_critical: sc?.loi_nghiem_trong ?? [], code_critical: a.critical ?? [], comment: sc?.nhan_xet ?? null, cost_vnd: a.cost_vnd };
  });
  await h.db((c) => saveArtifact(c, h, "exam_score", `Điểm ${k.id}`, { version: EXAM_VERSION, case_id: k.id, mandatory: !!k.bat_buoc, batch: h.task.input_json.batch ?? null, results, ranking: gen.output.xep_hang, judge_cost_vnd: h.usage.costVnd }));
  return out({ status: "succeeded", summary: `Tình huống ${k.id}: ${results.map((r) => `${r.who} ${r.total ?? "—"}`).join(" · ")}` });
};

/* ------------------------------------------------------------- tổng hợp */
export async function examSummary(c: PoolClient, batch: string) {
  const rows = (await c.query(`select a.body from kmc.artifacts a where a.kind = 'exam_score' and a.body->>'batch' = $1 order by a.created_at`, [batch])).rows.map((r) => r.body as {
    case_id: string; ranking: string[]; judge_cost_vnd: number;
    results: { who: string; label: string; total: number | null; scores: Record<string, number> | null; understood: boolean | null; judge_critical: string[]; code_critical: string[]; cost_vnd: number }[] });
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) latest.set(r.case_id, r);
  type Acc = { who: string; cases: number; sum: number; byCriterion: Record<string, number>; understood: number; critical: string[]; cost: number; wins: number };
  const by: Record<string, Acc> = {};
  for (const r of latest.values()) for (const x of r.results) {
    if (x.total === null) continue;
    const s = (by[x.who] ??= { who: x.who, cases: 0, sum: 0, byCriterion: {}, understood: 0, critical: [], cost: 0, wins: 0 });
    s.cases++; s.sum += x.total; s.cost += Number(x.cost_vnd ?? 0); s.understood += x.understood ? 1 : 0;
    for (const [k, v] of Object.entries(x.scores ?? {})) s.byCriterion[k] = (s.byCriterion[k] ?? 0) + v;
    const crit = [...x.code_critical, ...x.judge_critical];
    if (crit.length) s.critical.push(`${r.case_id}: ${crit[0]}`);
    if (r.ranking[0]?.trim().toUpperCase().startsWith(x.label)) s.wins++;
  }
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const contestants = Object.values(by).map((s) => ({
    who: s.who, cases: s.cases, avg: r1(s.sum / s.cases), understoodPct: r1((100 * s.understood) / s.cases), wins: s.wins, critical: s.critical, avgCostVnd: Math.round(s.cost / s.cases),
    byCriterion: Object.fromEntries(CRITERIA.map((x) => [x.key, { avg: r1((s.byCriterion[x.key] ?? 0) / s.cases), max: x.max, pct: r1((100 * (s.byCriterion[x.key] ?? 0)) / s.cases / x.max) }])),
  }));
  return { batch, cases: latest.size, contestants, judgeCostVnd: Math.round([...latest.values()].reduce((t, r) => t + Number(r.judge_cost_vnd ?? 0), 0)) };
}

export async function startExam(c: PoolClient, orgId: string, opts: { batch: string; caseIds?: string[]; contestants?: string[]; by: string }) {
  const { createWorkflowRun } = await import("@/core/workflows");
  const ids = opts.caseIds?.length ? opts.caseIds : EXAM_CASES.map((x) => x.id);
  let n = 0;
  for (const id of ids) {
    const r = await createWorkflowRun(c, { orgId, workflowId: "W26", params: { case_id: id, batch: opts.batch, contestants: opts.contestants ?? ["a01", "direct"] }, createdBy: opts.by, runKey: `exam:${opts.batch}:${id}`, title: `So sánh A01 ${id}` });
    if (!r.duplicate) n++;
  }
  return n;
}
