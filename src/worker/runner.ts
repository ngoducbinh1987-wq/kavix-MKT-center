import os from "node:os";
import parser from "cron-parser";
import { lastPaperclipBeat } from "@/v3/orchestrator";
import { withOrg, withSystem } from "@/lib/db";
import { AppError, randomToken, sha256 } from "@/lib/util";
import { redactSecretsInText } from "@/lib/audit";
import { RmDecisionError } from "@/rm/gate";
import { generateStructured, ProviderRejected, DeferredToBatch, type AgentConfigRow, type CallInfo } from "@/core/ai/gateway";
import { processBatches } from "@/core/ai/batch";
import { AgentOutputSchema, notificationBody, sanitizeProposals, type AgentOutput } from "@/core/ai/schema";
import { createWorkflowRun, propagateBlocked } from "@/core/workflows";
import { dispatchOutbox } from "@/core/outbox";
import { handlerFor } from "@/agents/registry";
import type { HandlerCtx, TaskRow, Usage } from "@/agents/ctx";
import { notifyRoles } from "@/agents/ctx";
import { escalateStuckTask } from "@/core/escalation";

export const WORKER_ID = `${os.hostname()}:${process.pid}:${randomToken(4)}`;
const LEASE_SEC = Number(process.env.WORKER_LEASE_SEC ?? 60);
const TASK_TIMEOUT_MS = Number(process.env.TASK_TIMEOUT_MS ?? 5 * 60_000);

class CancelledError extends Error {}

/** Errors that must not be retried: they need a human (budget, price, config, permissions). */
const BLOCKING_CODES = /^(BUDGET_|PRICE_UNKNOWN|TASK_NO_COST_ALLOWANCE|TASK_COST_CAP|SCHEMA_INVALID|NO_TOOL_OUTPUT|OUTPUT_TRUNCATED|OUTPUT_TOO_LONG_SYNC|PROVIDER_TIMEOUT|USAGE_MISSING|RESERVATION_|LLM_CALL_LIMIT|CONTEXT_TOO_LARGE|EVAL_CAP|RM_BLOCK|RM_HANDOFF)/;
/** Hạn mức NGÀY (cả phòng hoặc một nhân sự) tự mở lại lúc 0 giờ: chờ rồi chạy tiếp, không báo CEO từng việc. */
export const DAY_CAP = /BUDGET_EXCEEDED:ai:(day|agent:A\d\d:day)/;
/** 00:02–00:22 giờ Việt Nam kế tiếp (rải ra để không dồn cùng lúc). */
export function nextBudgetDay(now = new Date(), jitterMin = Math.floor(Math.random() * 20)): Date {
  const ict = new Date(now.getTime() + 7 * 3600_000);
  return new Date(Date.UTC(ict.getUTCFullYear(), ict.getUTCMonth(), ict.getUTCDate() + 1) - 7 * 3600_000 + (2 + jitterMin) * 60_000);
}
const BATCH_POLL_SEC = Number(process.env.BATCH_POLL_SEC ?? 600);

function errCode(e: unknown): string {
  if (e instanceof AppError) return e.code;
  const m = e instanceof Error ? e.message : String(e);
  const b = m.match(/(BUDGET_[A-Z_]+(?::[\w:]+)?)/);
  if (b) return b[1].split(":")[0];
  if (e instanceof ProviderRejected) return (e as ProviderRejected & { retryable?: boolean }).retryable ? "PROVIDER_RETRYABLE" : "PROVIDER_REJECTED";
  return "ERROR";
}

/** V3: nhận việc của một vị trí (nhóm mã nhân sự). Cùng khóa với runOnce nên không bao giờ chạy trùng một việc. */
export async function runOnceFor(agents: string[]): Promise<TaskRow | null> {
  const task: TaskRow | undefined = await withSystem("kmc_worker", async (c) => (await c.query("select * from kmc.claim_next_task_for($1, $2, $3)", [WORKER_ID, LEASE_SEC, agents])).rows[0]);
  if (!task) return null;
  await runTask(task);
  return task;
}

/** Claim and run one task. Returns false when the queue is empty. */
export async function runOnce(): Promise<boolean> {
  const task: TaskRow | undefined = await withSystem("kmc_worker", async (c) => (await c.query("select * from kmc.claim_next_task($1, $2)", [WORKER_ID, LEASE_SEC])).rows[0]);
  if (!task) return false;
  await runTask(task);
  return true;
}

export async function runTask(task: TaskRow) {
  const orgCtx = { orgId: task.org_id, actor: `agent:${task.agent_id}`, role: "kmc_worker" as const };
  const db = <T,>(fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>(orgCtx, fn);
  const config: AgentConfigRow | undefined = await db(async (c) => (await c.query("select * from kmc.agent_configs where agent_id = $1 and is_current", [task.agent_id])).rows[0]);
  const runId: string = await db(async (c) =>
    (await c.query(
      "insert into kmc.agent_runs (org_id, task_id, attempt, agent_id, agent_config_id, prompt_version, mode, input_hash, status) values ($1,$2,$3,$4,$5,$6,'rules',$7,'running') returning id",
      [task.org_id, task.id, task.attempts, task.agent_id, config?.id ?? null, config?.prompt_version ?? null, sha256(JSON.stringify(task.input_json))],
    )).rows[0].id,
  );

  const usage: Usage = { calls: 0, cacheHits: 0, escalations: 0, real: 0, mock: 0, provider: null, model: null, inputTokens: 0, outputTokens: 0, costVnd: 0, requestIds: [] };
  const started = Date.now();
  let leaseLost = false;
  const hb = setInterval(async () => {
    try {
      const ok = await withSystem("kmc_worker", async (c) => (await c.query("select kmc.heartbeat_task($1,$2,$3) ok", [task.id, WORKER_ID, LEASE_SEC])).rows[0].ok);
      if (!ok) leaseLost = true;
    } catch { /* transient */ }
  }, Math.max(2000, (LEASE_SEC * 1000) / 3));

  const finishRun = (status: string, code?: string, msg?: string) =>
    db((c) => c.query(
      `update kmc.agent_runs set status = $2, mode = $3, provider = $4, model = $5, input_tokens = $6, output_tokens = $7, cost_vnd = $8,
         latency_ms = $9, error_code = $10, error_message = $11, external_request_id = $12, ended_at = now() where id = $1`,
      [runId, status, usage.real ? "real" : usage.mock ? "mock" : "rules", usage.provider, usage.model, usage.real ? usage.inputTokens : null,
        usage.real ? usage.outputTokens : null, usage.costVnd, Date.now() - started, code ?? null, msg ? redactSecretsInText(msg).slice(0, 1000) : null, usage.requestIds.join(",") || null],
    ));

  /** Final write is conditional on still owning the lease (another worker may have taken over). */
  const finalize = async (fn: (c: import("pg").PoolClient) => Promise<void>) =>
    db(async (c) => {
      const own = await c.query("select 1 from kmc.tasks where id = $1 and status = 'running' and lease_owner = $2 for update", [task.id, WORKER_ID]);
      if (!own.rowCount) return false;
      await fn(c);
      return true;
    });

  try {
    if (!config || !config.enabled) throw new AppError("AGENT_DISABLED", `Agent ${task.agent_id} chưa được bật`);
    const handler = handlerFor(task.workflow_id, task.step_key);
    if (!handler) throw new AppError("NO_HANDLER", `Chưa có xử lý cho bước ${task.workflow_id}:${task.step_key}`);
    const h: HandlerCtx = {
      task, config, orgId: task.org_id, actor: orgCtx.actor, db, usage,
      async checkpoint() {
        if (leaseLost) throw new CancelledError("lease lost");
        const r = await db(async (c) => (await c.query("select cancel_requested from kmc.tasks where id = $1", [task.id])).rows[0]);
        if (r?.cancel_requested) throw new CancelledError("cancelled");
      },
      async llm(a) {
        await this.checkpoint();
        // per-task cap on LLM calls (escalations count inside the gateway); logic work never needs a model
        if (usage.calls >= (config.max_llm_calls ?? 3)) throw new AppError("LLM_CALL_LIMIT", `Vượt giới hạn ${config.max_llm_calls ?? 3} lượt gọi AI cho một nhiệm vụ`);
        usage.calls++;
        // CEO guidance given in the conversation for this task (A01 attaches it when re-running) reaches every agent's prompt.
        const notes = (task.input_json as { ceo_notes?: string[] } | null)?.ceo_notes;
        if (notes?.length) a = { ...a, instructions: `${a.instructions}\n\nCHỈ ĐẠO / THÔNG TIN BỔ SUNG CỦA CEO CHO VIỆC NÀY (làm theo; nếu trái quy tắc an toàn/claim thì nêu rõ):\n- ${notes.slice(-5).join("\n- ")}` };
        const res = await generateStructured({ ...a, orgId: task.org_id, taskId: task.id, campaignId: task.campaign_id, maxCostVnd: Number(task.max_cost_vnd) - usage.costVnd, config }).catch((e) => {
          for (const x of (e as { aiCalls?: CallInfo[] }).aiCalls ?? []) {
            usage.real++; usage.provider = x.provider; usage.model = x.model; usage.inputTokens += x.inputTokens; usage.outputTokens += x.outputTokens; usage.costVnd += x.costVnd;
            if (x.requestId) usage.requestIds.push(x.requestId);
          }
          throw e;
        });
        if (res.mode === "real" || res.mode === "batch" || res.mode === "cache_hit") {
          usage.real++; usage.provider = res.provider; usage.model = res.model; usage.inputTokens += res.inputTokens ?? 0; usage.outputTokens += res.outputTokens ?? 0; usage.costVnd += res.costVnd;
          if (res.requestId) usage.requestIds.push(res.requestId);
          if (res.mode === "cache_hit") usage.cacheHits++;
          if (res.escalated) usage.escalations++;
        }
        if (res.mode === "mock") usage.mock++;
        return res;
      },
    };
    const raw = await Promise.race([
      handler(h),
      new Promise<never>((_r, rej) => setTimeout(() => rej(new AppError("TIMEOUT", `Quá thời gian ${TASK_TIMEOUT_MS / 1000}s`)), TASK_TIMEOUT_MS)),
    ]);
    const output: AgentOutput = sanitizeProposals(AgentOutputSchema.parse(raw));
    if (usage.mock) output.warnings.unshift("CHẾ ĐỘ MOCK — kết quả AI mô phỏng, không dùng cho vận hành thật");
    const status = output.status;
    const written = await finalize(async (c) => {
      for (const e of output.evidence) {
        await c.query(
          `insert into kmc.evidence_sources (org_id, task_id, url_or_doc_ref, source_type, captured_at, fact, is_inference, confidence, hash, created_by)
           values ($1,$2,$3,$4,$5,$6,$7,$8, encode(sha256(convert_to($3 || $6, 'UTF8')), 'hex'), $9)`,
          [task.org_id, task.id, e.source_ref, /^https?:/.test(e.source_ref) ? "web" : "internal_doc", e.captured_at, e.fact, e.is_inference, e.confidence, orgCtx.actor],
        );
      }
      await c.query("update kmc.tasks set status = $2, output_json = $3, lease_owner = null, last_error = $4 where id = $1",
        [task.id, status, JSON.stringify(output), status === "succeeded" ? null : output.summary]);
      if (status === "blocked" || status === "failed") await propagateBlocked(c, task.id, `Bước trước (${task.title}) ${status}: ${output.summary}`);
      if (status === "needs_review" || status === "blocked") {
        // Not resolved by the agent (nor by A01's data-driven fill-in) → next level: an approval item the CEO decides.
        // A01 handles it (retry / launch / assign to the owning role) — the CEO only gets budget/price decisions.
        const esc = await escalateStuckTask(c, task, status, output);
        if (esc) await notifyRoles(c, task.org_id, ["marketing"], `task_${status}`, `${status === "blocked" ? "Bị chặn" : "Cần xem"}: ${task.title}`, notificationBody(output), `/approvals/${esc}`, `task:${task.id}:${status}`);
      }
    });
    await finishRun(written ? (status === "blocked" ? "blocked" : status === "failed" ? "failed" : "succeeded") : "cancelled", written ? undefined : "LEASE_LOST");
  } catch (e) {
    const code = errCode(e);
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof DeferredToBatch) {
      // waiting for the provider Batch API: not a failure, does not consume an attempt
      await finalize(async (c) => { await c.query("update kmc.tasks set status = 'queued', attempts = greatest(0, attempts - 1), lease_owner = null, last_error = $2, next_run_at = now() + make_interval(secs => $3) where id = $1", [task.id, "Đang chờ kết quả Batch API (rẻ hơn, không gấp)", BATCH_POLL_SEC]); });
      await finishRun("blocked", "DEFERRED_BATCH", msg);
    } else if (e instanceof RmDecisionError && e.code === "RM_DEFER") {
      // Resource Manager hoãn (cửa sổ, quota Max, hạn mức nền, ưu tiên CEO…): không phải lỗi, không tốn lượt thử; giữ nguyên đầu vào (checkpoint).
      const at = e.nextCheckAt ?? new Date(Date.now() + 15 * 60_000);
      await finalize(async (c) => { await c.query("update kmc.tasks set status = 'queued', attempts = greatest(0, attempts - 1), lease_owner = null, last_error = $2, next_run_at = $3 where id = $1", [task.id, `Hoãn theo Resource Manager: ${msg}`.slice(0, 500), at]); });
      await finishRun("blocked", "RM_DEFER", msg);
    } else if (DAY_CAP.test(msg)) {
      const at = nextBudgetDay();
      await finalize(async (c) => {
        await c.query("update kmc.tasks set status = 'queued', attempts = greatest(0, attempts - 1), lease_owner = null, last_error = $2, next_run_at = $3 where id = $1", [task.id, "Hết hạn mức AI ngày — tự chạy lại sau 0 giờ", at]);
        await notifyRoles(c, task.org_id, ["ceo", "admin"], "budget_day", "Đã dùng hết hạn mức AI hôm nay", "Các việc dùng AI còn lại tự chạy tiếp sau 0 giờ. Anh không cần làm gì.", "/analytics/cost", `budget_day:${at.toISOString().slice(0, 10)}`);
      });
      await finishRun("blocked", "BUDGET_DAY", msg);
    } else if (e instanceof CancelledError) {
      await finalize(async (c) => { await c.query("update kmc.tasks set status = 'cancelled', lease_owner = null, last_error = $2 where id = $1", [task.id, msg]); await propagateBlocked(c, task.id, "Bước trước bị hủy"); });
      await finishRun("cancelled", "CANCELLED", msg);
    } else if (BLOCKING_CODES.test(code) || code === "AGENT_DISABLED" || code === "NO_HANDLER") {
      await finalize(async (c) => {
        await c.query("update kmc.tasks set status = 'blocked', lease_owner = null, last_error = $2 where id = $1", [task.id, `${code}: ${msg}`]);
        await propagateBlocked(c, task.id, `Bước trước bị chặn: ${code}`);
        const esc = await escalateStuckTask(c, task, "blocked", { summary: `Bị chặn (${code}): ${msg}`, proposed_actions: [], missing_inputs: [] });
        if (esc) await notifyRoles(c, task.org_id, ["admin"], "task_blocked", `Bị chặn (${code}): ${task.title}`, msg, `/approvals/${esc}`, `task:${task.id}:blocked`);
      });
      await finishRun("blocked", code, msg);
    } else if (task.attempts < task.max_attempts) {
      const retryAfter = (e as { retryAfterSec?: number }).retryAfterSec;
      const delay = retryAfter ?? Math.min(600, 2 ** task.attempts * 15 + Math.floor(Math.random() * 10));
      await finalize(async (c) => { await c.query("update kmc.tasks set status = 'queued', lease_owner = null, last_error = $2, next_run_at = now() + make_interval(secs => $3) where id = $1", [task.id, `${code}: ${msg}`, delay]); });
      await finishRun("failed", code, msg);
    } else {
      await finalize(async (c) => {
        await c.query("update kmc.tasks set status = 'failed', lease_owner = null, last_error = $2 where id = $1", [task.id, `${code}: ${msg}`]);
        await c.query("insert into kmc.dead_letters (org_id, source_type, source_id, reason, payload) values ($1,'task',$2,$3,$4)", [task.org_id, task.id, `${code}: ${msg}`.slice(0, 500), JSON.stringify({ attempts: task.attempts })]);
        await propagateBlocked(c, task.id, "Bước trước thất bại");
        const esc = await escalateStuckTask(c, task, "failed", { summary: `Thất bại sau ${task.attempts} lần: ${msg}`, proposed_actions: [], missing_inputs: [] });
        if (esc) await notifyRoles(c, task.org_id, ["admin"], "task_failed", `Thất bại sau ${task.attempts} lần: ${task.title}`, msg, `/approvals/${esc}`, `task:${task.id}:failed`);
      });
      await finishRun("failed", code, msg);
    }
  } finally {
    clearInterval(hb);
  }
}

/** Fire due schedules once per fire time (Asia/Ho_Chi_Minh). Missed fires older than 2h are skipped, not back-filled. */
/** Lịch KMC tự giữ cả khi Paperclip điều phối: params._kmc_owned = true (CEO 14/12/2026: lịch viết + đăng bài web thứ Ba/Sáu).
 *  Paperclip không có routine cho việc này nên không chạy trùng. Khóa _kmc_owned không được chuyển vào tham số quy trình. */
export const KMC_OWNED = "_kmc_owned";

export async function fireSchedules(now = new Date(), opts: { onlyKmcOwned?: boolean } = {}) {
  const all = await withSystem("kmc_worker", async (c) => (await c.query("select * from kmc.list_enabled_schedules()")).rows);
  const schedules = opts.onlyKmcOwned ? all.filter((s) => s.params?.[KMC_OWNED] === true) : all;
  let fired = 0;
  for (const s of schedules) {
    const owned = s.params?.[KMC_OWNED] === true;
    const params = Object.fromEntries(Object.entries(s.params ?? {}).filter(([k]) => k !== KMC_OWNED));
    let prev: Date;
    try {
      prev = parser.parseExpression(s.cron, { tz: s.timezone, currentDate: now }).prev().toDate();
    } catch { continue; }
    if (now.getTime() - prev.getTime() > 2 * 3600_000) continue;
    if (s.last_fired_for && new Date(s.last_fired_for) >= prev) continue;
    if (new Date(s.created_at) > prev) continue;
    // Paperclip còn chạy sau giờ này → lịch đó do Paperclip lo, KMC không bắn lại (không chạy hai lần một việc khi đổi bộ điều phối).
    const beat = owned ? null : await lastPaperclipBeat(s.org_id);
    if (beat && beat >= prev) continue;
    const won = await withSystem("kmc_worker", async (c) => (await c.query("select kmc.mark_schedule_fired($1,$2) ok", [s.id, prev])).rows[0].ok);
    if (!won) continue;
    await withOrg({ orgId: s.org_id, actor: `system:schedule:${s.name}`, role: "kmc_worker" }, (c) =>
      createWorkflowRun(c, { orgId: s.org_id, workflowId: s.workflow_id, params, createdBy: `system:schedule:${s.name}`, runKey: `schedule:${s.id}:${prev.toISOString()}`, title: s.name }),
    );
    fired++;
  }
  return fired;
}

export async function batchWork() {
  return processBatches();
}

export async function maintenance() {
  const reaped = await withSystem("kmc_worker", async (c) => (await c.query("select kmc.reap_expired_leases() n")).rows[0].n);
  await withSystem("kmc_worker", (c) => c.query("select kmc.flag_stale_reservations(30)"));
  return reaped as number;
}

export async function defaultOrgIds(): Promise<string[]> {
  const orgs = await withSystem("kmc_worker", async (c) => (await c.query("select kmc.org_id_by_slug($1) id", [process.env.DEFAULT_ORG_SLUG ?? "kavix"])).rows);
  return orgs.map((o) => o.id as string | null).filter((id): id is string => !!id);
}

export async function dispatchAllOutboxes() {
  let n = 0;
  for (const id of await defaultOrgIds()) n += await dispatchOutbox(id);
  return n;
}
