/* KMC V3.2 Native — vòng gọi công cụ gốc của Claude (Anthropic Messages API, tool use).
   Claude tự đọc dữ liệu, tự quyết định gọi công cụ nào, theo thứ tự nào; code chỉ thực thi công cụ (có kiểm quyền, ngân sách, chống trùng),
   giữ sổ chi phí từng lượt, giữ trần ngân sách AI (ngày, tháng, theo Agent) và trần chi cho một việc.
   Bộ nhớ đệm prompt: danh mục công cụ + hướng dẫn hệ thống + ngữ cảnh ban đầu được đánh dấu cache → các lượt sau chỉ trả giá đọc cache. */
import { withOrg } from "@/lib/db";
import { AppError } from "@/lib/util";
import { assertWorthSpending } from "@/v3/value";
import { v3Config } from "@/v3/config";
import { gate, idemKey, linkReservation } from "@/rm/gate";
import { extraMonthScopes } from "./budget";
import { costVnd, postJson, providerHeaders, providerUrl, thinkingFor, usageOf, ProviderRejected, aiMode, type Price } from "./gateway";

export interface AgentTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  /** Kết quả trả lại cho Claude (sẽ được chuyển thành chuỗi, cắt 12.000 ký tự). Lỗi → trả thông báo lỗi để Claude tự xử lý. */
  run: (input: Record<string, unknown>) => Promise<unknown>;
}

export interface LoopInput {
  orgId: string;
  taskId: string | null;
  agentId: string;
  purpose: string;
  provider: "anthropic";
  model: string;
  system: string;
  /** Tin nhắn đầu tiên (ngữ cảnh + yêu cầu). Phần ngữ cảnh lớn đặt ở đầu để được cache. */
  context: string;
  request: string;
  tools: AgentTool[];
  maxTurns?: number;
  maxOutputTokens?: number;
  maxCostVnd: number;
  deep?: boolean;
  timeoutMs?: number;
  /** Tổng thời gian tối đa (mặc định 240 giây — việc chạy trong nhịp máy chủ 300 giây). Gần hết giờ → lượt kế tiếp buộc trả lời. */
  deadlineMs?: number;
  /** V4.2: kiểm tra câu trả lời cuối bằng code. Có vấn đề → cho model sửa đúng các điểm đó, tối đa maxRevisions lượt (mặc định 1), không gọi công cụ. */
  finalCheck?: (text: string) => { issues: string[]; request: string } | null;
  maxRevisions?: number;
  /** Kiểm thử: thay cho lượt gọi API thật. */
  mockReply?: (turn: number, toolResults: { name: string; result: string }[]) => { text?: string; toolCalls?: { name: string; input: Record<string, unknown> }[] };
}

export interface ToolTrace { name: string; input: Record<string, unknown>; result: string; ok: boolean; ms: number }
export interface LoopResult { text: string; turns: number; costVnd: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; model: string; trace: ToolTrace[]; stop: "end" | "max_turns" | "budget" | "mock"; requestIds: string[];
  /** V4.2: kết quả kiểm tra code (trước sửa / còn lại sau sửa). Không có finalCheck → undefined. */
  guard?: { first: string[]; remaining: string[]; revisions: number } }

type Block = { type: string; [k: string]: unknown };
const MAX_RESULT = 12_000;

async function ledger(i: LoopInput, row: { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number; ms: number; error?: string | null; mode: string }) {
  await withOrg({ orgId: i.orgId, actor: `agent:${i.agentId}` }, (c) => c.query(
    `insert into kmc.llm_calls (org_id, task_id, agent_id, purpose, provider, model, tier, mode, escalated, request_hash, input_tokens, output_tokens,
       cache_read_tokens, cache_write_tokens, cost_vnd, saved_vnd, latency_ms, quality_ok, error_code, web_searches)
     values ($1,$2,$3,$4,$5,$6,'native',$7,false,'-',$8,$9,$10,$11,$12,0,$13,$14,$15,0)`,
    [i.orgId, i.taskId, i.agentId, i.purpose, i.provider, i.model, row.mode, row.input, row.output, row.cacheRead, row.cacheWrite, Math.round(row.cost * 100) / 100, row.ms, !row.error, row.error ?? null]));
}

const stringify = (v: unknown) => {
  const s = typeof v === "string" ? v : JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : x));
  return s.length > MAX_RESULT ? `${s.slice(0, MAX_RESULT)}…(đã cắt, còn ${s.length - MAX_RESULT} ký tự)` : s;
};

async function runTools(calls: { id: string; name: string; input: Record<string, unknown> }[], tools: AgentTool[], trace: ToolTrace[]): Promise<Block[]> {
  const out: Block[] = [];
  for (const call of calls) {
    const t = tools.find((x) => x.name === call.name);
    const t0 = Date.now();
    let result: string; let ok = true;
    try {
      if (!t) throw new Error(`Không có công cụ ${call.name}`);
      result = stringify(await t.run(call.input ?? {}));
    } catch (e) { ok = false; result = `LỖI: ${(e as Error).message.slice(0, 600)}`; }
    trace.push({ name: call.name, input: call.input ?? {}, result, ok, ms: Date.now() - t0 });
    out.push({ type: "tool_result", tool_use_id: call.id, content: result, ...(ok ? {} : { is_error: true }) });
  }
  return out;
}

/** Chạy finalCheck trên res.text; còn lượt sửa → trả lời nhắn sửa, hết lượt/không lỗi → null. Ghi kết quả vào res.guard. */
function checkFinal(i: LoopInput, res: LoopResult): string | null {
  if (!i.finalCheck) return null;
  const g = i.finalCheck(res.text);
  const issues = g?.issues ?? [];
  if (!res.guard) res.guard = { first: issues, remaining: issues, revisions: 0 };
  else res.guard.remaining = issues;
  if (!issues.length || res.guard.revisions >= (i.maxRevisions ?? 1)) return null;
  res.guard.revisions++;
  return g!.request;
}

export async function runAgentLoop(i: LoopInput): Promise<LoopResult> {
  const trace: ToolTrace[] = [];
  const maxTurns = i.maxTurns ?? 8;
  const res: LoopResult = { text: "", turns: 0, costVnd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, model: i.model, trace, stop: "end", requestIds: [] };

  // Chế độ mô phỏng (kiểm thử, không có khóa API): kịch bản do mockReply quyết định, công cụ vẫn chạy thật trên cơ sở dữ liệu kiểm thử.
  if (aiMode() !== "real" || i.mockReply) {
    if (aiMode() === "off" && !i.mockReply) throw new AppError("AI_OFF", "AI đang tắt");
    const results: { name: string; result: string }[] = [];
    let mockLimit = maxTurns;
    for (let turn = 1; turn <= mockLimit; turn++) {
      const r = i.mockReply ? i.mockReply(turn, results) : { text: `[MÔ PHỎNG] ${i.request.slice(0, 200)}` };
      res.turns = turn;
      if (!r.toolCalls?.length) {
        res.text = r.text ?? "";
        const fix = checkFinal(i, res);
        if (fix) { results.push({ name: "__kiem_tra_tu_dong", result: fix }); if (turn === mockLimit) mockLimit++; continue; }
        res.stop = "mock"; return res;
      }
      const blocks = await runTools(r.toolCalls.map((c, k) => ({ id: `m${turn}_${k}`, ...c })), i.tools, trace);
      blocks.forEach((b, k) => results.push({ name: r.toolCalls![k].name, result: String(b.content) }));
    }
    res.stop = "max_turns"; return res;
  }

  const price: Price | undefined = await withOrg({ orgId: i.orgId, actor: `agent:${i.agentId}` }, async (c) =>
    (await c.query("select * from kmc.model_prices where provider = $1 and model = $2", [i.provider, i.model])).rows[0]);
  if (!price) throw new AppError("PRICE_UNKNOWN", `Chưa có giá đã xác minh cho ${i.model} — chặn gọi (fail closed)`);
  if (!process.env.ANTHROPIC_API_KEY) throw new AppError("NO_KEY", "Thiếu ANTHROPIC_API_KEY trên máy chủ");

  const tools = i.tools.map((t, k) => ({ name: t.name, description: t.description, input_schema: t.input_schema, ...(k === i.tools.length - 1 ? { cache_control: { type: "ephemeral" } } : {}) }));
  const system = [{ type: "text", text: i.system, cache_control: { type: "ephemeral" } }];
  const messages: { role: "user" | "assistant"; content: Block[] }[] = [
    { role: "user", content: [{ type: "text", text: i.context, cache_control: { type: "ephemeral" } }, { type: "text", text: i.request }] },
  ];
  const maxOut = i.maxOutputTokens ?? 8000;
  const estTokens = (s: string) => Math.ceil(s.length / 2.6);

  const started = Date.now();
  const deadline = i.deadlineMs ?? 240_000;
  let limit = maxTurns;
  let textOnly = false;
  /** Lượt bị cắt cụt (max_tokens) mà chưa có chữ → 1 lượt cứu: không suy nghĩ mở rộng, không công cụ (lỗi R04 thi lại 16/12: câu trả lời rỗng). */
  let noThink = false;
  for (let turn = 1; turn <= limit; turn++) {
    res.turns = turn;
    // Ước chi lượt này (đầu vào tính theo giá thường cho chắc) → giữ chỗ ngân sách trước khi gọi.
    const inTok = estTokens(JSON.stringify(messages)) + estTokens(i.system) + estTokens(JSON.stringify(tools));
    let est = Math.ceil(costVnd(price, { input: turn === 1 ? inTok : Math.ceil(inTok * 0.3), output: maxOut, cacheRead: turn === 1 ? 0 : Math.ceil(inTok * 0.7), cacheWrite: 0 })) + 1;
    // Gần hết hạn mức việc: không bỏ dở. Dùng phần còn lại cho MỘT lượt trả lời cuối (không gọi công cụ, rút ngắn đầu ra).
    let outCap = maxOut;
    let forceFinal = false;
    if (res.costVnd + est > i.maxCostVnd) {
      const fixedPart = est - Math.ceil(costVnd(price, { input: 0, output: maxOut, cacheRead: 0, cacheWrite: 0 }));
      const perOut = costVnd(price, { input: 0, output: 1000, cacheRead: 0, cacheWrite: 0 }) / 1000;
      const room = Math.floor((i.maxCostVnd - res.costVnd - fixedPart) / Math.max(perOut, 1e-9));
      if (turn === 1 || room < 1500) { res.stop = "budget"; break; }
      outCap = Math.min(maxOut, room);
      forceFinal = true;
      est = Math.ceil(fixedPart + perOut * outCap) + 1;
    }
    // Cổng giá trị V3 (trần tháng của vị trí, trần tiền tự đánh giá) — cùng luật với mọi lượt gọi AI khác.
    await withOrg({ orgId: i.orgId, actor: `agent:${i.agentId}` }, async (c) => assertWorthSpending(c, await v3Config(c), i.agentId, i.purpose, i.taskId, est));
    // AI Resource Manager: đánh giá một lần ở lượt đầu (cả vòng là một việc). SHADOW chỉ ghi; ENFORCE hoãn/chặn trước khi giữ chỗ.
    const rm = turn === 1 ? await gate({ orgId: i.orgId, agentId: i.agentId, purpose: i.purpose, taskId: i.taskId ?? null, provider: i.provider, model: i.model, kind: "text",
      estCostVnd: Math.min(i.maxCostVnd, est * maxTurns), idempotencyKey: idemKey("loop", i.agentId, i.purpose, i.taskId ?? null, i.request.slice(0, 500)) }) : null;
    const rid: string = await withOrg({ orgId: i.orgId, actor: `agent:${i.agentId}` }, async (c) =>
      (await c.query("select kmc.reserve_budget_v2($1, $2, $3, null) as id", [["ai:day", "ai:month", `ai:agent:${i.agentId}:day`], [...(rm?.extraScopes ?? []), ...extraMonthScopes(i.provider)], est])).rows[0].id);
    if (rm) await linkReservation(i.orgId, rm.id, rid);
    const t0 = Date.now();
    let resp: { json: unknown; requestId: string | null };
    try {
      // Lượt cuối: buộc trả lời bằng chữ (không gọi thêm công cụ) để luôn có câu trả lời cho CEO.
      const elapsed = Date.now() - started;
      const last = forceFinal || textOnly || turn === limit || elapsed > deadline * 0.7;
      resp = await postJson(providerUrl(i.provider, "/v1/messages"), providerHeaders(i.provider), {
        model: i.model, max_tokens: outCap, system, tools, messages, ...((forceFinal || noThink) && /opus-5-5/.test(i.model) ? { output_config: { effort: "low" } } : thinkingFor(i.model, (i.deep ?? false) && !forceFinal && !noThink)),
        ...(last ? { tool_choice: { type: "none" } } : {}),
      }, Math.max(30_000, Math.min(i.timeoutMs ?? 170_000, deadline + 60_000 - elapsed)));
    } catch (e) {
      await withOrg({ orgId: i.orgId, actor: `agent:${i.agentId}` }, (c) => (e instanceof ProviderRejected ? c.query("select kmc.release_budget($1)", [rid]) : c.query("select kmc.settle_budget($1, null)", [rid])));
      await ledger(i, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, ms: Date.now() - t0, error: (e as Error).message.slice(0, 60), mode: "real" });
      throw e;
    }
    const u = usageOf(i.provider, resp.json);
    if (!u) throw new AppError("USAGE_MISSING", "Nhà cung cấp AI không trả số token");
    const cost = costVnd(price, u);
    await withOrg({ orgId: i.orgId, actor: `agent:${i.agentId}` }, (c) => c.query("select kmc.settle_budget($1, $2)", [rid, Math.round(cost * 100) / 100]));
    const r = resp.json as { content?: Block[]; stop_reason?: string; id?: string };
    res.costVnd += cost; res.inputTokens += u.input + u.cacheRead + u.cacheWrite; res.outputTokens += u.output; res.cacheReadTokens += u.cacheRead;
    if (resp.requestId ?? r.id) res.requestIds.push(String(resp.requestId ?? r.id));
    await ledger(i, { input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, cost, ms: Date.now() - t0, error: r.stop_reason === "max_tokens" ? "OUTPUT_TRUNCATED" : null, mode: "real" });
    const content = r.content ?? [];
    const text = content.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n").trim();
    const calls = content.filter((b) => b.type === "tool_use").map((b) => ({ id: String(b.id), name: String(b.name), input: (b.input ?? {}) as Record<string, unknown> }));
    if (r.stop_reason === "max_tokens" && !text && !noThink) {
      // Bỏ khối bị cắt (thường là suy nghĩ/công cụ dở dang), hỏi lại cùng hội thoại: chỉ trả lời bằng chữ.
      noThink = true; textOnly = true;
      if (turn === limit) limit++;
      continue;
    }
    if (r.stop_reason !== "tool_use" || !calls.length) {
      res.text = text;
      res.stop = "end";
      const fix = r.stop_reason === "max_tokens" ? null : checkFinal(i, res);
      if (!fix) return res;
      // Sửa có giới hạn: 1 lượt chữ, không công cụ; giữ câu trả lời cũ nếu lượt sửa bị chặn ngân sách.
      messages.push({ role: "assistant", content: content.filter((b) => b.type === "text" || b.type === "thinking" || b.type === "redacted_thinking") });
      messages.push({ role: "user", content: [{ type: "text", text: fix }] });
      textOnly = true;
      if (turn === limit) limit++;
      continue;
    }
    messages.push({ role: "assistant", content });
    const results = await runTools(calls, i.tools, trace);
    // Đánh dấu cache ở kết quả mới nhất để lượt sau đọc lại toàn bộ hội thoại từ cache.
    for (const m of messages) for (const b of m.content) if (b.cache_control && b.type === "tool_result") delete b.cache_control;
    results[results.length - 1].cache_control = { type: "ephemeral" };
    messages.push({ role: "user", content: results });
  }
  if (!res.text) res.text = "(A01 chưa kịp trả lời đầy đủ trong giới hạn lượt xử lý — xem phần việc đã làm bên dưới.)";
  return res;
}
