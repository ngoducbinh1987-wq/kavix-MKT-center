#!/usr/bin/env node
/* KMC V4 — MCP server (stdio, không phụ thuộc gói ngoài) chạy cạnh Claude Code của A01 trên VPS.
   Chuyển lời gọi công cụ sang KMC: GET/POST {KMC_URL}/api/v4/a01/... với mã V4_A01_TOKEN.
   A01 không có mật khẩu DB; mọi quyền/ngân sách/duyệt/chống trùng được kiểm ở KMC.
   Biến: KMC_ENV_FILE (mặc định ~/.kmc-a01.env, quyền 600) chứa KMC_URL=… và V4_A01_TOKEN=…
   Mã lượt chạy: PAPERCLIP_RUN_ID (Paperclip cấp) → nếu không có thì tự sinh một mã cho tiến trình này.
   Tự kiểm: node kmc-mcp.mjs --selftest */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";

const envFile = process.env.KMC_ENV_FILE ?? `${homedir()}/.kmc-a01.env`;
const cfg = {};
try { for (const l of readFileSync(envFile, "utf8").split("\n")) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) cfg[m[1]] = m[2].trim(); } } catch { /* thiếu file → báo lỗi khi gọi */ }
const URL_ = (cfg.KMC_URL ?? process.env.KMC_URL ?? "").replace(/\/+$/, "");
const TOKEN = cfg.V4_A01_TOKEN ?? "";
const RUN_ID = (process.env.PAPERCLIP_RUN_ID || `local-${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`).slice(0, 80);
const ISSUE_ID = (process.env.PAPERCLIP_TASK_ID || process.env.PAPERCLIP_ISSUE_ID || "").slice(0, 80) || null;
const STARTED = Date.now();

async function kmc(method, path, body) {
  if (!URL_ || TOKEN.length < 32) throw new Error(`Thiếu KMC_URL hoặc V4_A01_TOKEN trong ${envFile}`);
  const r = await fetch(`${URL_}/api/v4/a01${path}`, { method, signal: AbortSignal.timeout(280_000),
    headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`KMC ${method} ${path} → HTTP ${r.status}: ${t.slice(0, 200)}`);
  return JSON.parse(t);
}

const FINISH = { name: "ket_thuc_luot", description: "Gọi MỘT lần ở cuối lượt làm việc: tóm tắt đã làm gì (chỉ việc có bằng chứng từ công cụ), việc chờ ai, rủi ro. KMC đóng phiên và ghi sổ.",
  input_schema: { type: "object", properties: { tom_tat: { type: "string" }, ket_qua: { type: "string", enum: ["succeeded", "failed"] } }, required: ["tom_tat"], additionalProperties: false } };
// Cập nhật issue Paperclip của chính lượt này (mã agent ngắn hạn Paperclip cấp: PAPERCLIP_API_URL/KEY). Không đọc/ghi issue khác.
const PC_URL = (process.env.PAPERCLIP_API_URL ?? "").replace(/\/+$/, ""), PC_KEY = process.env.PAPERCLIP_API_KEY ?? "";
const ISSUE = { name: "cap_nhat_issue", description: "Cập nhật issue Paperclip của lượt này: trạng thái (in_progress đang làm, in_review chờ CEO/người duyệt — ghi vào Paperclip là blocked kèm “Chờ duyệt”, vì phiếu duyệt nằm trong KMC; blocked bị chặn, ghi rõ chờ ai; done xong) kèm ghi chú ngắn bằng tiếng Việt cho CEO. Gọi trước ket_thuc_luot.",
  input_schema: { type: "object", properties: { trang_thai: { type: "string", enum: ["in_progress", "in_review", "blocked", "done"] }, ghi_chu: { type: "string" } }, required: ["trang_thai", "ghi_chu"], additionalProperties: false } };
// Paperclip chỉ cho nhân sự ghi CHÍNH MÌNH là người gỡ phiếu blocked (403 "Agents may only name themselves as an unblock owner",
// lượt 18:06–18:07 ngày 14/12/2026 khi ghi owner "board"). Mã nhân sự: PAPERCLIP_AGENT_ID (Paperclip cấp cho lượt) → nếu thiếu, hỏi /api/agents/me.
let selfAgentId = (process.env.PAPERCLIP_AGENT_ID ?? "").trim() || null;
async function agentId() {
  if (selfAgentId) return selfAgentId;
  const r = await fetch(`${PC_URL}/api/agents/me`, { signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${PC_KEY}` } });
  const j = r.ok ? await r.json().catch(() => null) : null;
  selfAgentId = (j && typeof j.id === "string" && j.id) || null;
  return selfAgentId;
}
async function updateIssue(args) {
  if (!ISSUE_ID || !PC_URL || !PC_KEY) return { ok: false, error: "Lượt này không gắn issue Paperclip (thiếu PAPERCLIP_TASK_ID/API)" };
  const want = args.trang_thai === "in_review" ? "blocked" : args.trang_thai;
  const me = want === "blocked" ? await agentId() : null;
  if (want === "blocked" && !me) return { ok: false, error: "Không xác định được mã nhân sự Paperclip của lượt này (thiếu PAPERCLIP_AGENT_ID, /api/agents/me không trả id)" };
  const r = await fetch(`${PC_URL}/api/issues/${encodeURIComponent(ISSUE_ID)}`, { method: "PATCH", signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${PC_KEY}`, "content-type": "application/json", "x-paperclip-run-id": process.env.PAPERCLIP_RUN_ID ?? "" },
    // Paperclip từ chối in_review khi issue không gắn người duyệt/phiếu của Paperclip (422, thấy ở lượt SOP-01 13/12/2026):
    // phiếu CEO nằm trong KMC, nên "chờ duyệt" ghi là blocked kèm lý do.
    // Paperclip bắt buộc unblockDescriptor khi chuyển blocked (422 ở lượt SOP-06 14/12/2026). Người gỡ = chính nhân sự này
    // (cùng dạng src/v3/paperclip.ts); ai thật sự cần làm gì (CEO, Sales…) nằm trong ghi chú.
    body: JSON.stringify({ status: want, comment: (args.trang_thai === "in_review" ? "Chờ duyệt (phiếu trong KMC): " : "") + String(args.ghi_chu ?? "").slice(0, 3900),
      ...(want === "blocked" ? { unblockDescriptor: { owner: { agentId: me }, action: String(args.ghi_chu || "Chờ CEO xem và quyết").slice(0, 2000) } } : {}) }) });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch { /* rỗng = thất bại */ }
  if (!r.ok || !j || j.status !== want) return { ok: false, error: `Paperclip HTTP ${r.status}: ${t.slice(0, 200) || "không có phản hồi"}` };
  return { ok: true, result: { issue: ISSUE_ID, trang_thai: j.status } };
}
let catalog = null;
async function tools() {
  catalog ??= (await kmc("GET", "/tools")).tools;
  return [...catalog, ISSUE, FINISH].map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema }));
}
async function call(name, args) {
  if (name === ISSUE.name) return updateIssue(args ?? {});
  if (name === FINISH.name) return kmc("POST", "/finish", { run_id: RUN_ID, summary: String(args.tom_tat ?? "").slice(0, 4000), status: args.ket_qua ?? "succeeded", duration_ms: Date.now() - STARTED });
  return kmc("POST", `/tools/${encodeURIComponent(name)}`, { run_id: RUN_ID, issue_id: ISSUE_ID, input: args ?? {} });
}

if (process.argv.includes("--selftest")) {
  try { const t = await tools(); console.log(`OK: ${t.length} công cụ từ ${URL_} (lượt ${RUN_ID})`); process.exit(0); }
  catch (e) { console.error(`LỖI: ${e.message}`); process.exit(1); }
}

const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const rl = createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined) return; // thông báo (notifications/*): không trả lời
  try {
    if (method === "initialize") return send({ jsonrpc: "2.0", id, result: { protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "kmc", version: "4.0.0" } } });
    if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") return send({ jsonrpc: "2.0", id, result: { tools: await tools() } });
    if (method === "tools/call") {
      const out = await call(params?.name, params?.arguments);
      const text = JSON.stringify(out.ok === false ? { loi: out.error, bang_chung: out.evidence } : (out.result ?? out)).slice(0, 12000);
      return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError: out.ok === false } });
    }
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Không hỗ trợ ${method}` } });
  } catch (e) {
    send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `Lỗi: ${e.message}` }], isError: true } });
  }
});
