/* KMC V3 — cầu nối Paperclip (dịch vụ chạy riêng, gọi qua API).
   Paperclip: sơ đồ 7 vị trí, mục tiêu, lịch (routine), phiếu việc, ngân sách, tạm dừng nhân sự.
   KMC: bộ não + dữ liệu + cổng duyệt + sổ chi phí. Paperclip đánh thức vị trí (HTTP adapter) → KMC mở quy trình được phép, chạy, báo kết quả + chi phí về phiếu.
   Không gửi dữ liệu khách hàng sang Paperclip: chỉ tiêu đề việc, trạng thái, tóm tắt ngắn và chi phí. */
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { redactSecretsInText } from "@/lib/audit";
import { createWorkflowRun, WORKFLOWS } from "@/core/workflows";
import { runEngine } from "@/core/engine/engine";
import { runOnceFor } from "@/worker/runner";
import { positionById, type Position } from "./positions";
import { currentPlanner } from "./orchestrator";

const W = (orgId: string) => ({ orgId, actor: "system:paperclip", role: "kmc_worker" as const });

export interface PaperclipIssue { id: string; title: string; description: string | null; status: string; identifier?: string | null }
export interface PaperclipApi {
  getIssue(id: string): Promise<PaperclipIssue>;
  updateIssue(id: string, patch: { status?: string; comment?: string; unblockDescriptor?: { owner: { agentId: string }; action: string } }, runId?: string): Promise<void>;
  reportCost(companyId: string, e: { agentId: string; provider: string; model: string; inputTokens: number; outputTokens: number; costCents: number; occurredAt: string }, runId?: string): Promise<void>;
}

/** Khóa API của từng vị trí: PAPERCLIP_AGENT_KEYS = {"P1":"…","P2":"…"}. */
export function apiFor(positionId: string): PaperclipApi | null {
  const base = process.env.PAPERCLIP_API_URL?.replace(/\/+$/, "");
  let key: string | undefined;
  try { key = (JSON.parse(process.env.PAPERCLIP_AGENT_KEYS ?? "{}") as Record<string, string>)[positionId]; } catch { key = undefined; }
  if (!base || !key) return null;
  const call = async (method: string, path: string, body?: unknown, runId?: string) => {
    const res = await fetch(`${base}/api${path}`, { method, signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${key}`, ...(body ? { "content-type": "application/json" } : {}), ...(runId ? { "x-paperclip-run-id": runId } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (!res.ok) throw new Error(`Paperclip ${method} ${path.split("?")[0]} → HTTP ${res.status}: ${redactSecretsInText(text.slice(0, 200))}`);
    return text ? JSON.parse(text) : null;
  };
  return {
    getIssue: (id) => call("GET", `/issues/${encodeURIComponent(id)}`),
    updateIssue: async (id, patch, runId) => { await call("PATCH", `/issues/${encodeURIComponent(id)}`, patch, runId); },
    reportCost: async (companyId, e, runId) => { await call("POST", `/companies/${companyId}/cost-events`, { ...e, billingType: "metered_api" }, runId); },
  };
}

/** Phiếu ghi sẵn quy trình: [kmc:W15 {"category":"nha_thau_pccc"}] hoặc [kmc:ENGINE]. */
export function parseMarker(text: string): { workflow: string; params: Record<string, unknown> } | null {
  const m = /\[kmc:(ENGINE|W\d{2})(?:\s+(\{[^\]]*\}))?\]/.exec(text);
  if (!m) return null;
  try { return { workflow: m[1], params: m[2] ? (JSON.parse(m[2]) as Record<string, unknown>) : {} }; } catch { return null; }
}

export interface HeartbeatInput { agentId: string; runId: string; issueId?: string | null }
export interface HeartbeatResult { status: "done" | "ignored" | "duplicate" | "failed"; reason?: string; position?: string; opened?: string | null; tasks: number; synced: number }

/** Mở việc từ phiếu Paperclip. Chỉ quy trình nằm trong quyền của vị trí; phiếu tự do của CEO → W10 (CMO phân rã). Một phiếu chỉ mở đúng một lần. */
export async function openFromIssue(c: PoolClient, orgId: string, pos: Position, is: PaperclipIssue): Promise<{ opened: string | null; note: string }> {
  const prev = (await c.query("select local_ref from kmc.external_links where system = 'paperclip' and kind = 'issue' and external_id = $1", [is.id])).rows[0];
  if (prev) return { opened: prev.local_ref, note: "đã mở" };
  const mk = parseMarker(`${is.title}\n${is.description ?? ""}`);
  if (mk && !pos.workflows.includes(mk.workflow)) return { opened: null, note: `${pos.name} không có quyền mở ${mk.workflow}` };
  let ref: string;
  if (mk?.workflow === "ENGINE") ref = "ENGINE";
  else {
    const wf = mk?.workflow ?? "W10";
    if (!WORKFLOWS[wf]) return { opened: null, note: `Không có quy trình ${wf}` };
    const run = await createWorkflowRun(c, { orgId, workflowId: wf, params: mk ? mk.params : { request: `${is.title}\n${is.description ?? ""}`.trim().slice(0, 2000) },
      createdBy: `paperclip:${pos.id}`, runKey: `paperclip:${is.id}`, title: is.title.replace(/\[kmc:[^\]]*\]/g, "").trim().slice(0, 120) || WORKFLOWS[wf].name });
    ref = run.rootId;
  }
  await c.query("insert into kmc.external_links (org_id, system, kind, external_id, local_ref, meta) values ($1,'paperclip','issue',$2,$3,$4) on conflict do nothing", [orgId, is.id, ref, JSON.stringify({ position: pos.id, title: is.title.slice(0, 200), state: "open" })]);
  return { opened: ref, note: mk ? `mở ${mk.workflow}` : "CEO giao việc → CMO phân rã (W10)" };
}

/** Phiếu đã có kết quả bên KMC → cập nhật trạng thái + tóm tắt về Paperclip (mỗi phiếu đúng một lần). */
export async function syncIssues(orgId: string, pos: Position, api: PaperclipApi, runId: string | undefined, engineNote?: string): Promise<number> {
  const self = await withOrg(W(orgId), async (c) => (await c.query("select external_id from kmc.external_links where system = 'paperclip' and kind = 'agent' and local_ref = $1 order by updated_at desc limit 1", [pos.id])).rows[0]?.external_id as string | undefined);
  // Paperclip bắt buộc phiếu "blocked" phải ghi ai gỡ; nhân sự chỉ được ghi chính mình.
  const wait = (action: string) => ({ unblockDescriptor: { owner: { agentId: self ?? "" }, action } });
  const rows = await withOrg(W(orgId), async (c) => (await c.query(
    "select id, external_id, local_ref, meta from kmc.external_links where system = 'paperclip' and kind = 'issue' and meta->>'position' = $1 and meta->>'state' in ('open','waiting','blocked') order by created_at limit 20", [pos.id])).rows);
  let n = 0;
  for (const r of rows) {
    const st = r.local_ref === "ENGINE" ? { state: "done" as const, text: engineNote ?? "Đã chạy vòng lập kế hoạch." } : await withOrg(W(orgId), (c) => rootState(c, r.local_ref));
    if (st.state === "open") {
      // Việc nhiều bước (chờ lô AI, chờ nhân sự khác) chưa xong trong nhịp này: báo rõ đang chờ, nếu không Paperclip sẽ gọi lại liên tục rồi tự khóa phiếu
      // (lỗi thật khi thử 07/12/2026). KMC tự đóng phiếu khi xong (tick → syncPaperclip).
      if (r.meta.state === "open" && runId) {
        await api.updateIssue(r.external_id, { status: "blocked", comment: "KMC đang chạy tiếp các bước còn lại. Phiếu tự đóng khi có kết quả; không cần làm gì.", ...wait("Chờ KMC chạy xong (tự động).") }, runId);
        await withOrg(W(orgId), (c) => c.query("update kmc.external_links set meta = meta || '{\"state\":\"waiting\"}', updated_at = now() where id = $1", [r.id]));
      }
      continue;
    }
    if (st.state === r.meta.state) continue;
    await api.updateIssue(r.external_id, { status: st.state, comment: st.text.slice(0, 1500), ...(st.state === "blocked" ? wait("Xem việc vướng trong KMC: trang Phê duyệt hoặc Việc của AI.") : {}) }, runId);
    await withOrg(W(orgId), (c) => c.query("update kmc.external_links set meta = meta || $2, updated_at = now() where id = $1", [r.id, JSON.stringify({ state: st.state })]));
    n++;
  }
  return n;
}

async function rootState(c: PoolClient, rootId: string): Promise<{ state: "open" | "done" | "blocked" | "cancelled"; text: string }> {
  const t = (await c.query("select title, status, last_error, output_json->>'summary' summary from kmc.tasks where root_id = $1 or root_id in (select k.root_id from kmc.tasks k join kmc.tasks p on p.id = k.parent_id where p.root_id = $1) order by created_at", [rootId])).rows as { title: string; status: string; last_error: string | null; summary: string | null }[];
  if (!t.length) return { state: "blocked", text: "Không tìm thấy việc trong KMC." };
  if (t.some((x) => ["queued", "running"].includes(x.status))) return { state: "open", text: "" };
  if (t.every((x) => x.status === "cancelled")) return { state: "cancelled", text: "Việc đã bị hủy trong KMC." };
  const bad = t.find((x) => ["blocked", "failed"].includes(x.status));
  if (bad) return { state: "blocked", text: `Vướng ở "${bad.title}": ${redactSecretsInText(bad.last_error ?? bad.summary ?? "không rõ").slice(0, 400)}` };
  return { state: "done", text: t.map((x) => `- ${x.title}: ${x.summary ?? x.status}`).join("\n") };
}

/** Chi phí AI thật của vị trí → Paperclip (để ngân sách + tạm dừng bên đó có số đúng). Cộng dồn, phần lẻ dưới 1 cent giữ lại lần sau. */
export async function reportCosts(orgId: string, pos: Position, companyId: string, agentId: string, api: PaperclipApi, runId: string): Promise<number> {
  const x = await withOrg(W(orgId), async (c) => {
    const link = (await c.query("select id, meta from kmc.external_links where system = 'paperclip' and kind = 'agent' and external_id = $1", [agentId])).rows[0];
    const since = (link.meta.cost_until as string | undefined) ?? "1970-01-01";
    const s = (await c.query(`select coalesce(sum(cost_vnd),0)::float vnd, coalesce(sum(input_tokens),0)::int i, coalesce(sum(output_tokens),0)::int o, max(created_at) t, max(created_at)::text t_exact,
                                     coalesce(max(model),'n/a') model, coalesce(max(provider),'anthropic') provider from kmc.llm_calls where agent_id = any($1) and created_at > $2 and cost_vnd > 0`, [pos.agents, since])).rows[0];
    const rate = Number((await c.query("select coalesce(max(usd_vnd), 26500)::float r from kmc.model_prices")).rows[0].r);
    return { link, s, cents: ((Number(link.meta.cost_rest ?? 0)) + (s.vnd / rate) * 100) };
  });
  const whole = Math.floor(x.cents);
  if (!x.s.t) return 0;
  if (whole > 0) await api.reportCost(companyId, { agentId, provider: x.s.provider, model: x.s.model, inputTokens: x.s.i, outputTokens: x.s.o, costCents: whole, occurredAt: new Date(x.s.t).toISOString() }, runId);
  await withOrg(W(orgId), (c) => c.query("update kmc.external_links set meta = meta || $2, updated_at = now() where id = $1", [x.link.id, JSON.stringify({ cost_until: x.s.t_exact, cost_rest: x.cents - whole })]));
  return whole;
}

/** Mã nhân sự Paperclip ↔ vị trí, đọc từ biến PAPERCLIP_AGENT_IDS do lệnh `kavix noi-that` đặt ở Vercel:
    {"company_id":"…","agents":{"P1":"…",…}}. Chỉ có mã, không có khóa. Thay cho `npm run v3:link` khi không vào được DB từ máy chủ Paperclip. */
export function agentIdsFromEnv(raw = process.env.PAPERCLIP_AGENT_IDS): { companyId: string | null; agents: [string, string][] } {
  let j: unknown;
  try { j = JSON.parse(raw ?? "{}"); } catch { return { companyId: null, agents: [] }; }
  const o = (j && typeof j === "object" ? j : {}) as { company_id?: unknown; agents?: unknown };
  const companyId = typeof o.company_id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(o.company_id) ? o.company_id : null;
  const agents = Object.entries(o.agents && typeof o.agents === "object" ? (o.agents as Record<string, unknown>) : {})
    .filter((e): e is [string, string] => /^P[1-7]$/.test(e[0]) && typeof e[1] === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(e[1]));
  return { companyId, agents };
}

/** Ghi liên kết nhân sự từ biến môi trường (chỉ ghi khi khác). Trả số dòng đã thêm/sửa. */
export async function ensureAgentLinks(orgId: string, raw = process.env.PAPERCLIP_AGENT_IDS): Promise<number> {
  const { companyId, agents } = agentIdsFromEnv(raw);
  if (!agents.length) return 0;
  const meta = JSON.stringify(companyId ? { company_id: companyId, source: "env" } : { source: "env" });
  return withOrg(W(orgId), async (c) => {
    let n = 0;
    for (const [pid, id] of agents) n += (await c.query(
      `insert into kmc.external_links (org_id, system, kind, external_id, local_ref, meta) values ($1,'paperclip','agent',$2,$3,$4::jsonb)
       on conflict (org_id, system, kind, external_id) do update set local_ref = excluded.local_ref, meta = kmc.external_links.meta || excluded.meta, updated_at = now()
       where kmc.external_links.local_ref is distinct from excluded.local_ref or not (kmc.external_links.meta @> excluded.meta)`,
      [orgId, id, pid, meta])).rowCount ?? 0;
    return n;
  });
}

/** Một nhịp của Paperclip. Idempotent theo runId. */
export async function handleHeartbeat(orgId: string, h: HeartbeatInput, opts: { api?: PaperclipApi | null; windowMs?: number; maxTasks?: number } = {}): Promise<HeartbeatResult> {
  const findLink = () => withOrg(W(orgId), async (c) => (await c.query("select local_ref, meta from kmc.external_links where system = 'paperclip' and kind = 'agent' and external_id = $1", [h.agentId])).rows[0]);
  let link = await findLink();
  if (!link && (await ensureAgentLinks(orgId))) link = await findLink();
  const pos = link ? positionById(link.local_ref) : null;
  const planner = await currentPlanner(orgId);
  const accept = !!pos && planner !== "kmc";
  const won = await withOrg(W(orgId), async (c) => (await c.query(
    "insert into kmc.orchestrator_heartbeats (org_id, run_id, position_id, issue_id, status, ended_at) values ($1,$2,$3,$4,$5, case when $5 = 'ignored' then now() end) on conflict do nothing returning id",
    [orgId, h.runId, pos?.id ?? null, h.issueId ?? null, accept ? "running" : "ignored"])).rows[0]?.id as string | undefined);
  if (!won) return { status: "duplicate", tasks: 0, synced: 0 };
  if (!accept) return { status: "ignored", reason: pos ? "KMC đang tự điều phối (v3.orchestrator = kmc)" : "Nhân sự Paperclip chưa liên kết vị trí", tasks: 0, synced: 0 };

  const api = opts.api !== undefined ? opts.api : apiFor(pos.id);
  let tasks = 0, synced = 0, opened: string | null = null, engineNote: string | undefined;
  const notes: string[] = [];
  try {
    if (h.issueId && api) {
      const is = await api.getIssue(h.issueId);
      const o = await withOrg(W(orgId), (c) => openFromIssue(c, orgId, pos, is));
      opened = o.opened; notes.push(o.note);
      if (!o.opened) await api.updateIssue(h.issueId, { status: "cancelled", comment: `Không mở được: ${o.note}.` }, h.runId);
      if (o.opened === "ENGINE" && o.note !== "đã mở") {
        const e = await runEngine(orgId, { force: true });
        engineNote = e.ran ? `Vòng lập kế hoạch: ${e.detected} tình huống, ${e.new_events} mới, mở ${e.workflows_created} quy trình, ${e.actions_code} việc xử lý bằng code (0 đ).${e.notes.length ? `\n${e.notes.slice(0, 6).join("\n")}` : ""}` : `Không chạy: ${e.reason}`;
      }
    }
    // Quy trình nhiều nhân sự (ví dụ W09: QA lập số → CMO viết báo cáo): chạy cả các bước của nhân sự khác trong đúng quy trình vừa mở.
    const agentsOf = async () => opened && opened !== "ENGINE" ? await withOrg(W(orgId), async (c) => (await c.query("select distinct agent_id a from kmc.tasks where root_id = $1 or root_id in (select k.root_id from kmc.tasks k join kmc.tasks p on p.id = k.parent_id where p.root_id = $1)", [opened])).rows.map((r) => r.a as string)) : [];
    const t0 = Date.now();
    while (tasks < (opts.maxTasks ?? 10) && Date.now() - t0 < (opts.windowMs ?? 100_000) && (await runOnceFor([...new Set([...pos.agents, ...(await agentsOf())])]))) tasks++;
    if (api) {
      synced = await syncIssues(orgId, pos, api, h.runId, engineNote);
      if (link.meta.company_id) await reportCosts(orgId, pos, link.meta.company_id, h.agentId, api, h.runId).catch((e) => notes.push(`Chi phí chưa báo được: ${(e as Error).message.slice(0, 120)}`));
    }
    await withOrg(W(orgId), (c) => c.query("update kmc.orchestrator_heartbeats set status = 'done', tasks_run = $2, detail = $3, ended_at = now() where id = $1", [won, tasks, JSON.stringify({ opened, synced, notes })]));
    return { status: "done", position: pos.id, opened, tasks, synced };
  } catch (e) {
    const msg = redactSecretsInText((e as Error).message).slice(0, 400);
    await withOrg(W(orgId), (c) => c.query("update kmc.orchestrator_heartbeats set status = 'failed', tasks_run = $2, detail = $3, ended_at = now() where id = $1", [won, tasks, JSON.stringify({ error: msg, notes })]));
    return { status: "failed", reason: msg, position: pos.id, opened, tasks, synced };
  }
}

/** Gọi từ tick: đóng các phiếu Paperclip đã có kết quả bên KMC (kể cả khi không có nhịp mới). */
export async function syncPaperclip(orgId: string): Promise<number> {
  const open = await withOrg(W(orgId), async (c) => (await c.query("select distinct meta->>'position' p from kmc.external_links where system = 'paperclip' and kind = 'issue' and meta->>'state' in ('waiting','blocked') and updated_at > now() - interval '14 days'")).rows.map((r) => r.p as string));
  let n = 0;
  for (const id of open) {
    const pos = positionById(id), api = pos ? apiFor(id) : null;
    if (pos && api) n += await syncIssues(orgId, pos, api, undefined);
  }
  return n;
}
