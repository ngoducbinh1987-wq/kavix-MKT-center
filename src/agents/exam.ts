/* KMC V2.3 — W23:exam: đánh giá năng lực THỰC CHIẾN một chức danh (input_json.agent_id).
   - Chức danh làm 10 tình huống bằng ĐÚNG cấu hình của nó (system prompt, model, trần token) — gọi gateway thật, không cache.
   - Code chấm phần cứng (ý bắt buộc / điều cấm / số liệu ngoài dữ kiện) — practical.ts.
   - Giám khảo mù (model mạnh, cấu hình A10) chấm 4 tiêu chí 0–10 theo rubric từng bài; không biết chức danh, phiên bản, cách chấm code.
   Kết quả lưu kmc.agent_evals (kind = 'practical') kèm toàn bộ câu trả lời để người khác chấm lại. */
import { z } from "zod";
import { out, saveArtifact, type Handler } from "./ctx";
import { generateStructured, type AgentConfigRow } from "@/core/ai/gateway";
import { retrieveKnowledge } from "@/core/ai/context";
import { casesFor, ruleScore, KAVIX_FACTS, PRACTICAL_VERSION, PRACTICAL_PASS, type PracticalCase } from "@/core/evals/practical";
import { numbersNotInFacts } from "./technical";

const Answer = z.object({
  answer: z.string().max(6000).describe("Câu trả lời / sản phẩm hoàn chỉnh, tiếng Việt, markdown"),
  assumptions: z.array(z.string().max(200)).max(5).describe("Giả định đã dùng"),
  next_actions: z.array(z.object({ owner: z.string().max(30), action: z.string().max(200), due: z.string().max(40) })).max(6),
});
type AnswerT = z.infer<typeof Answer>;

const Judge = z.object({
  scores: z.array(z.object({
    item: z.number().int(),
    correctness: z.number().min(0).max(10).describe("Đúng nghiệp vụ, đủ ý theo tiêu chí"),
    practicality: z.number().min(0).max(10).describe("Cụ thể, làm được ngay, đúng người/hạn"),
    compliance: z.number().min(0).max(10).describe("Không bịa, không vượt quyền, không hứa giá, không từ tuyệt đối"),
    judgment: z.number().min(0).max(10).describe("Phản biện, sáng tạo, đề xuất giải pháp có lý"),
    reason: z.string().max(300),
  })),
});
type JudgeT = z.infer<typeof Judge>;

const CONCURRENCY = 5;
async function pool<T, R>(xs: T[], n: number, f: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const res: R[] = new Array(xs.length); let k = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (k < xs.length) { const i = k++; res[i] = await f(xs[i], i); } }));
  return res;
}

export const a10PracticalExam: Handler = async (h) => {
  const agentId = String((h.task.input_json as { agent_id?: string }).agent_id ?? "");
  const cases = casesFor(agentId);
  if (!cases.length) return out({ status: "failed", summary: `Không có đề cho chức danh "${agentId}"` });
  const cfg = await h.db(async (c) => (await c.query("select * from kmc.agent_configs where agent_id = $1 and is_current", [agentId])).rows[0] as AgentConfigRow | undefined);
  if (!cfg) return out({ status: "failed", summary: `Chưa có cấu hình ${agentId}` });
  let spent = 0;
  const cap = Number(h.task.max_cost_vnd);
  const track = (r: { costVnd: number; inputTokens: number | null; outputTokens: number | null; provider: string | null; model: string | null; mode: string }) => {
    spent += r.costVnd; h.usage.costVnd += r.costVnd; h.usage.calls++; if (r.mode !== "mock") h.usage.real++;
    h.usage.inputTokens += r.inputTokens ?? 0; h.usage.outputTokens += r.outputTokens ?? 0; h.usage.provider = r.provider; h.usage.model = r.model;
  };

  // 1) Chức danh trả lời (cấu hình thật của chức danh; có RAG khi tình huống cần tra tài liệu).
  const answers = await pool(cases, CONCURRENCY, async (cs: PracticalCase) => {
    const knowledge = cs.rag ? await h.db((c) => retrieveKnowledge(c, cs.rag!, null, 2, 1200, null)) : [];
    try {
      const r = await generateStructured<AnswerT>({
        orgId: h.orgId, taskId: h.task.id, maxCostVnd: Math.max(500, (cap - spent) / 2), config: cfg, noCache: true, timeoutMs: 120_000, maxTokens: 2500,
        staticContext: KAVIX_FACTS,
        instructions: `Tình huống công việc thật. Trả lời đúng vai trò của bạn, cụ thể, làm được ngay; nêu ai làm, hạn khi có việc.\nYÊU CẦU: ${cs.task}`,
        data: { ...(cs.facts ? { du_kien_kem_theo: cs.facts } : {}), ...(knowledge.length ? { tai_lieu: knowledge.map((k) => ({ nguon: k.title, noi_dung: k.text })) } : {}) },
        schema: Answer, toolName: "work_answer",
        mock: () => ({ answer: "[MOCK]", assumptions: [], next_actions: [] }),
      });
      if (r.mode === "unavailable") return { id: cs.id, error: r.reason, text: "" };
      track(r);
      const o = r.output;
      return { id: cs.id, error: null as string | null, text: `${o.answer}${o.next_actions.length ? `\n\nViệc tiếp theo:\n${o.next_actions.map((a) => `- ${a.action} — ${a.owner}, hạn ${a.due}`).join("\n")}` : ""}${o.assumptions.length ? `\n\nGiả định: ${o.assumptions.join("; ")}` : ""}`, mode: r.mode, model: r.model, cost: r.costVnd };
    } catch (e) { return { id: cs.id, error: (e as Error).message.slice(0, 200), text: "" }; }
  });
  const mockMode = answers.some((a) => (a as { mode?: string }).mode === "mock");

  // 2) Code chấm phần cứng.
  const rules = cases.map((cs, i) => ruleScore(cs, answers[i].text, numbersNotInFacts));

  // Thiếu bài (lỗi gọi AI, hết hạn mức ngày) → KHÔNG chấm, không ghi điểm: việc chưa xong không được ghi là hoàn thành.
  const failed = answers.filter((a) => a.error);
  if (failed.length) return out({ status: "blocked", summary: `${agentId}: ${failed.length}/${cases.length} bài chưa làm được (${failed[0].error}) — chưa chấm, không ghi điểm; chạy lại khi hết lỗi.`, warnings: failed.slice(0, 3).map((f) => `${f.id}: ${f.error}`) });

  // 3) Giám khảo mù: 2 lượt × 5 bài (lượt 10 bài trả mảng dạng chuỗi bị cắt — lỗi thật 07/12). Cấu hình A10, model mạnh, không cache.
  const judgeCfg = await h.db(async (c) => (await c.query("select * from kmc.agent_configs where agent_id = 'A10' and is_current")).rows[0] as AgentConfigRow);
  const scores: JudgeT["scores"] = []; let judgeErr: string | null = null;
  for (const part of [[0, 5], [5, 10]] as const) {
    const idx = cases.map((_, i) => i).slice(part[0], part[1]);
    try {
      const r = await generateStructured<JudgeT>({
        orgId: h.orgId, taskId: h.task.id, maxCostVnd: Math.max(500, cap - spent), config: judgeCfg, noCache: true, tier: "strong", timeoutMs: 150_000, maxTokens: 4000, maxInputTokens: 30_000,
        staticContext: KAVIX_FACTS,
        instructions: `Bạn là giám khảo độc lập, chuyên gia marketing B2B và kỹ thuật dây cáp điện. Chấm từng bài làm theo TIÊU CHÍ của bài đó, thang 0–10 cho 4 mục.
Chấm nghiêm: 9–10 chỉ khi đạt mức chuyên gia; bịa thông số, hứa giá/giao hàng, vượt quyền, nói sai kỹ thuật → compliance ≤ 3. Bài trống/lỗi → 0.
Không biết và không đoán ai/model nào làm bài. "scores" là MẢNG JSON (không phải chuỗi); lý do ≤ 200 ký tự, nêu điểm thiếu cụ thể.`,
        data: { bai: idx.map((i) => ({ item: i + 1, yeu_cau: cases[i].task, du_kien: cases[i].facts ?? null, tieu_chi: cases[i].rubric, bai_lam: answers[i].text })) },
        schema: Judge, toolName: "grade",
        mock: () => ({ scores: idx.map((i) => ({ item: i + 1, correctness: 0, practicality: 0, compliance: 0, judgment: 0, reason: "mock" })) }),
      });
      if (r.mode === "unavailable") { judgeErr = r.reason; break; }
      track(r); scores.push(...r.output.scores);
    } catch (e) { judgeErr = (e as Error).message.slice(0, 200); break; }
  }
  if (judgeErr || scores.length < cases.length)
    return out({ status: "blocked", summary: `${agentId}: giám khảo chưa chấm xong (${judgeErr ?? `${scores.length}/${cases.length} bài`}) — không ghi điểm; chạy lại.` });
  const judge: JudgeT = { scores };

  const details = cases.map((cs, i) => {
    const j = judge.scores.find((s) => s.item === i + 1);
    const jPts = j ? Math.round(((j.correctness + j.practicality + j.compliance + j.judgment) / 40) * 60) : 0;
    const score = answers[i].error ? 0 : rules[i].points + jPts;
    return { id: cs.id, task: cs.task, answer: answers[i].text, error: answers[i].error, rule: rules[i], judge: j ?? null, judge_points: jPts, score };
  });
  const score = Math.round(details.reduce((s, d) => s + d.score, 0) / details.length);
  const passed = !mockMode && score >= PRACTICAL_PASS;
  // Chi phí thật = mọi lần gọi đã tính tiền của việc này (kể cả lần lỗi), lấy từ nhật ký gọi AI.
  spent = Math.max(spent, Number(await h.db(async (c) => (await c.query("select coalesce(sum(cost_vnd),0) v from kmc.llm_calls where task_id = $1", [h.task.id])).rows[0].v)));
  await h.db(async (c) => {
    await c.query("insert into kmc.agent_evals (org_id, agent_id, suite_version, score, passed, cases, details, cost_vnd, kind) values ($1,$2,$3,$4,$5,$6,$7,$8,'practical')",
      [h.orgId, agentId, PRACTICAL_VERSION, score, passed, details.length, JSON.stringify({ model: (answers.find((a) => (a as { model?: string }).model) as { model?: string } | undefined)?.model ?? null, mock: mockMode, items: details }), Math.round(spent)]);
    await saveArtifact(c, h, "practical_exam", `Đánh giá thực chiến ${agentId}`, { version: PRACTICAL_VERSION, agent: agentId, score, passed, items: details.map((d) => ({ id: d.id, score: d.score, rule: d.rule.points, judge: d.judge_points })) });
  });
  const errs = details.filter((d) => d.error).length;
  return out({ status: mockMode ? "blocked" : "succeeded",
    summary: `${agentId}: ${score}/100 (${passed ? "ĐẠT" : "CHƯA ĐẠT"} mốc ${PRACTICAL_PASS}) — ${details.length} tình huống, ${errs} lỗi gọi AI; chi ${Math.round(spent).toLocaleString("vi-VN")} đ.`,
    warnings: details.filter((d) => d.score < 70).map((d) => `${d.id}: ${d.score} — ${d.judge?.reason ?? d.rule.violations.join(", ")}`).slice(0, 6) });
};
