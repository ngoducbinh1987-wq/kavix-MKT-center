/* Điểm kiểm soát dùng chung trước mọi lệnh gọi model (gateway, vòng A01, Batch, ảnh, phiên A01 Max).
   OFF: không làm gì. SHADOW (mặc định): tính + ghi quyết định dự kiến, KHÔNG đổi luồng thật, lỗi của RM không bao giờ chặn.
   ENFORCE (bật theo nhóm max | api_background | creative | sales): DEFER/BLOCK/HUMAN_HANDOFF thành lỗi có mã → worker hoãn/chặn.
   Mọi giới hạn hiện có (reserve_budget_v2, kill switch, cổng duyệt) giữ nguyên ở mọi chế độ. */
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { AppError, sha256 } from "@/lib/util";
import { classify, ictDay, isBackground, mergeConfig, sourceOf, POLICY_VERSION, type DataClass, type EnforceGroup, type OperatorMode, type Priority, type RmConfig, type RmMode, type Source, type Weight, pRank } from "./policy";
import { decide, type Decision, type Fund, type JobRequest } from "./decide";
import { maxState, type QuotaSnapshot } from "./quota";
import { dailyAllowance, daysLeftInclusive, monthEndIct } from "./allowance";

export interface RmSettings {
  mode: RmMode;
  operator: OperatorMode;
  enforce: EnforceGroup[];
  config: RmConfig;
  expectedAccount: string | null;
  emergency: { active: boolean; scope: string; reason: string } | null;
  credits: Record<string, { balance_vnd?: number; cycle_end?: string; measured_at?: string; credits_only_verified?: boolean; shared_external?: boolean }>;
}

export async function rmSettings(c: PoolClient): Promise<RmSettings> {
  const v = (await c.query("select value from kmc.org_settings where key = 'resource_manager'")).rows[0]?.value ?? null;
  // Chưa có dòng cài đặt (migration 0110 chưa áp) → OFF: không chạm bảng RM, không đổi gì.
  const mode: RmMode = !v ? "off" : v.mode === "enforce" || v.mode === "off" ? v.mode : "shadow";
  const operator: OperatorMode = ["ceo_priority", "saver", "pause_background"].includes(v?.operator) ? v.operator : "auto";
  const enforce = Array.isArray(v?.enforce) ? v.enforce.filter((g: string) => ["max", "api_background", "creative", "sales"].includes(g)) : [];
  return {
    mode, operator, enforce, config: mergeConfig(v?.config),
    expectedAccount: typeof v?.expected_account === "string" && /^[0-9a-f]{16}$/.test(v.expected_account) ? v.expected_account : null,
    emergency: v?.emergency?.active ? { active: true, scope: String(v.emergency.scope ?? "all"), reason: String(v.emergency.reason ?? "") } : null,
    credits: v?.credits && typeof v.credits === "object" ? v.credits : {},
  };
}

export async function latestSnapshots(c: PoolClient): Promise<QuotaSnapshot[]> {
  const r = await c.query(
    `select distinct on (account_ref, quota_window) account_ref, quota_window, used_pct, resets_at, measured_at, origin, valid_until
       from kmc.rm_quota_snapshots where source = 'claude_max' and measured_at > now() - interval '8 days'
      order by account_ref, quota_window, measured_at desc`);
  return r.rows.map((x) => ({ window: x.quota_window, usedPct: Number(x.used_pct), resetsAt: new Date(x.resets_at), measuredAt: new Date(x.measured_at), origin: x.origin, accountRef: x.account_ref, validUntil: x.valid_until ? new Date(x.valid_until) : null }));
}

export interface AdmitInput {
  orgId: string;
  agentId: string;
  purpose: string;
  taskId: string | null;
  provider: string | null;
  model: string | null;
  kind: "text" | "image" | "session";
  estCostVnd: number;
  idempotencyKey: string;
  weight?: Weight;
  actorRole?: string | null;
  batch?: boolean;
  dataClass?: DataClass;
  reviewEstVnd?: number;
  revisionRound?: number;
  retryCount?: number;
  now?: Date;
}
export interface AdmitResult extends Decision {
  id: string | null;
  mode: RmMode;
  applied: boolean;
  priority: Priority;
  source: Source;
  /** Phạm vi giữ chỗ thêm (chỉ khi ENFORCE áp cho việc nền API): hạn mức nền ngày. */
  extraScopes: string[];
}

export class RmDecisionError extends AppError {
  constructor(public readonly result: AdmitResult) {
    super(result.decision === "DEFER" ? "RM_DEFER" : result.decision === "HUMAN_HANDOFF" ? "RM_HANDOFF" : "RM_BLOCK", `${result.reasonCode}: ${result.explanation}`);
  }
  get nextCheckAt() { return this.result.nextCheckAt; }
}

const bgScope = (s: Source) => `ai:bg:${s}:day`;
const PAID: Source[] = ["anthropic_api", "openai_api", "image_api"];

/** Quỹ còn lại = nhỏ nhất của các trần (đã duyệt, kỳ hiện tại). */
async function fundOf(c: PoolClient, scopes: string[]): Promise<Fund | null> {
  const r = (await c.query(
    `select scope, limit_amount::float l, (spent + reserved)::float u from kmc.budgets
      where scope = any($1) and approved_by is not null and period_start = kmc.budget_period(scope)`, [scopes])).rows;
  if (!r.length) return null;
  const tight = r.reduce((a, b) => (b.l - b.u < a.l - a.u ? b : a));
  return { scope: tight.scope, limit: tight.l, used: tight.u, remaining: Math.max(0, Math.round((tight.l - tight.u) * 100) / 100) };
}

/** Hạn mức nền ngày cho một nguồn API: tính MỘT lần/ngày (restart không nhân đôi), lưu thành dòng budgets 'ai:bg:<nguồn>:day'. */
export async function ensureBgAllowance(c: PoolClient, orgId: string, source: Source, s: RmSettings, now = new Date()): Promise<Fund | null> {
  if (!PAID.includes(source)) return null;
  const scope = bgScope(source);
  const have = await fundOf(c, [scope]);
  if (have) return have;
  const today = ictDay(now);
  const month = (await c.query(`select limit_amount::float l, spent::float sp, reserved::float rs from kmc.budgets where scope = 'ai:month' and approved_by is not null and period_start = kmc.budget_period('ai:month')`)).rows[0];
  const day = await fundOf(c, ["ai:day"]);
  if (!month) return null; // chưa có trần tháng đã duyệt → AI trả phí vốn đã bị chặn (fail closed ở giữ chỗ)
  const cr = s.credits[source];
  const fresh = cr?.balance_vnd != null && cr.measured_at && now.getTime() - Date.parse(cr.measured_at) < 24 * 3600_000;
  const monthLeft = month.l - month.sp - month.rs;
  const available = fresh ? Math.min(Number(cr!.balance_vnd), month.l - month.sp) : month.l - month.sp;
  const unreflected = fresh ? month.rs : month.rs;
  const cycleEnd = fresh && cr!.cycle_end && /^\d{4}-\d{2}-\d{2}$/.test(cr!.cycle_end) ? cr!.cycle_end : monthEndIct(today);
  const a = dailyAllowance({
    available, unreflectedReserved: unreflected, protectP01: s.config.p01ProtectVnd[source] ?? 0, reserve: s.config.bgReserveVnd[source] ?? 0,
    daysLeft: daysLeftInclusive(today, cycleEnd), capsRemaining: [monthLeft, ...(day?.remaining != null ? [day.remaining] : [])],
  });
  const ins = await c.query(
    `insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by) values ($1,$2,$3,kmc.budget_period($2),'system:rm')
     on conflict (org_id, scope, period_start) do nothing returning id`, [orgId, scope, Math.floor(a.amount)]);
  if (ins.rowCount) await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:rm','rm.bg_allowance','budget',$2,$3)",
    [orgId, scope, JSON.stringify({ day: today, amount: Math.floor(a.amount), formula: a.formula, source: fresh ? "MANUAL" : "ai:month" })]);
  return fundOf(c, [scope]);
}

function groupOf(job: Pick<JobRequest, "source" | "priority" | "pool">): EnforceGroup {
  if (job.source === "claude_max") return "max";
  if (job.priority === "P1") return "sales";
  if (job.pool === "design") return "creative";
  return "api_background";
}

/** Đánh giá + ghi sổ. Chạy trong transaction org hiện có (ngắn, không chờ mạng). */
export async function admit(c: PoolClient, i: AdmitInput): Promise<AdmitResult> {
  const now = i.now ?? new Date();
  const s = await rmSettings(c);
  const source = sourceOf(i.provider, i.kind);
  if (s.mode === "off") {
    const cl0 = classify({ purpose: i.purpose, agentId: i.agentId, now, actorRole: i.actorRole ?? null });
    return { decision: "RUN", reasonCode: "RM_OFF", explanation: "Resource Manager đang tắt", nextCheckAt: null, checks: [], id: null, mode: "off", applied: false, priority: cl0.priority, source, extraScopes: [] };
  }
  const task = i.taskId ? (await c.query(
    `select t.created_by, t.due_at, t.workflow_id, u.role creator_role, rt.created_by root_by, ru.role root_role, rt.due_at root_due
       from kmc.tasks t left join kmc.users u on t.created_by = 'user:' || u.id::text
       left join kmc.tasks rt on rt.id = t.root_id and rt.id <> t.id left join kmc.users ru on rt.created_by = 'user:' || ru.id::text
      where t.id = $1`, [i.taskId])).rows[0] : null;
  const rootP = task?.root_by ? classify({ purpose: "root", agentId: i.agentId, now, task: { created_by: task.root_by, creator_role: task.root_role, due_at: task.root_due ? new Date(task.root_due) : null } }).priority : null;
  const cl = classify({ purpose: i.purpose, agentId: i.agentId, now, actorRole: i.actorRole ?? null,
    task: task ? { created_by: task.created_by, creator_role: task.creator_role, due_at: task.due_at ? new Date(task.due_at) : null, workflow_id: task.workflow_id, root_priority: rootP && pRank(rootP) <= 1 ? rootP : null } : null });
  const bg = isBackground(cl.priority);
  const weight: Weight = i.weight ?? (i.kind !== "text" || i.estCostVnd >= 5000 ? "heavy" : "light");
  const job: JobRequest = {
    jobId: i.taskId ?? i.idempotencyKey, idempotencyKey: i.idempotencyKey, agentId: i.agentId, purpose: i.purpose, taskType: cl.taskType, priority: cl.priority, pool: cl.pool,
    deadline: task?.due_at ? new Date(task.due_at) : null, dataClass: i.dataClass ?? (cl.pool === "sales" ? "crm" : "internal"), source, provider: i.provider, model: i.model,
    weight, estCostVnd: Math.max(0, Math.ceil(i.estCostVnd)), retryCount: i.retryCount, revisionRound: i.revisionRound, batch: i.batch, reviewEstVnd: i.reviewEstVnd,
  };
  const ks = (await c.query("select scope, reason from kmc.control_flags where active and scope = 'all' limit 1")).rows[0];
  const emergency = s.emergency ?? (ks ? { active: true, scope: "all", reason: ks.reason ?? "kill switch" } : null);
  const dup = (await c.query(
    `select 1 from kmc.rm_decisions d join kmc.cost_reservations r on r.id = d.reservation_id
      where d.idempotency_key = $1 and r.status = 'reserved' and d.created_at > now() - interval '1 hour' limit 1`, [i.idempotencyKey])).rowCount! > 0;
  const priceKnown = !PAID.includes(source) || source === "image_api" || (i.provider && i.model ? (await c.query("select 1 from kmc.model_prices where provider = $1 and model = $2", [i.provider, i.model])).rowCount! > 0 : false);
  const keyEnv = i.provider === "anthropic" ? "ANTHROPIC_API_KEY" : i.provider === "openai" ? "OPENAI_API_KEY" : i.provider === "gemini" ? "GEMINI_API_KEY" : null;
  const providerReady = i.kind === "session" || !keyEnv || !!process.env[keyEnv];
  const run = (await c.query(
    `select count(*) filter (where d.weight = 'heavy')::int heavy, count(*) filter (where d.weight = 'light')::int light from kmc.rm_decisions d
       join kmc.cost_reservations r on r.id = d.reservation_id
      where d.decision = 'RUN' and d.priority not in ('P0','P1') and r.status = 'reserved' and d.created_at > now() - interval '30 minutes'`)).rows[0];
  const maxRunning = source === "claude_max" ? Number((await c.query("select count(*) n from kmc.tasks where step_key = 'a01_session' and status = 'running' and started_at > now() - interval '2 hours' and created_by = 'system:paperclip'")).rows[0].n) : 0;
  let fund: Fund | null = null, reviewFund: Fund | null = null;
  if (PAID.includes(source)) {
    fund = bg ? await ensureBgAllowance(c, i.orgId, source, s, now) : await fundOf(c, ["ai:day", "ai:month", `ai:agent:${i.agentId}:day`]);
    if (i.reviewEstVnd) reviewFund = await fundOf(c, ["ai:day", "ai:month", "ai:agent:A14:day"]);
  }
  const cr = s.credits[source];
  let maxSt, maxBgLastHour = 0, bgVolume;
  if (source === "claude_max") {
    maxSt = maxState(await latestSnapshots(c), now, s.expectedAccount, s.config);
    const v = (await c.query(
      `select count(*) filter (where created_at > now() - interval '1 hour')::int h,
              count(*) filter (where (created_at at time zone 'Asia/Ho_Chi_Minh')::date = (now() at time zone 'Asia/Ho_Chi_Minh')::date)::int today,
              count(*) filter (where created_at > now() - interval '7 days' and created_at < date_trunc('day', now()))::int week
         from kmc.rm_decisions where source = 'claude_max' and decision = 'RUN' and priority not in ('P0','P1')`)).rows[0];
    maxBgLastHour = v.h;
    bgVolume = { done: v.today, planned: Math.max(1, Math.round(v.week / 7)) };
  }
  const d = decide(job, {
    now, cfg: s.config, operator: s.operator, emergency, duplicateInflight: dup, providerReady, providerWhy: providerReady ? undefined : `thiếu ${keyEnv}`,
    priceKnown: !!priceKnown, creditsOnlyRequired: false, creditsOnlyVerified: cr?.credits_only_verified === true,
    max: maxSt, maxBgLastHour, bgVolume, fund, reviewFund,
    running: { heavy: Number(run.heavy) + maxRunning, light: Number(run.light) },
  });
  const applied = s.mode === "enforce" && s.enforce.includes(groupOf(job));
  const id = (await c.query(
    `insert into kmc.rm_decisions (org_id, job_id, idempotency_key, agent_id, purpose, task_type, priority, pool, source, provider, model, weight, est_cost_vnd,
       decision, reason_code, explanation, next_check_at, mode, applied, policy_version, checks, task_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) returning id`,
    [i.orgId, job.jobId.slice(0, 120), i.idempotencyKey.slice(0, 200), i.agentId, i.purpose.slice(0, 80), cl.taskType, cl.priority, cl.pool, source, i.provider, i.model, weight, job.estCostVnd,
      d.decision, d.reasonCode, d.explanation.slice(0, 600), d.nextCheckAt, s.mode, applied, POLICY_VERSION, JSON.stringify(d.checks), i.taskId])).rows[0].id as string;
  const extraScopes = applied && d.decision === "RUN" && bg && PAID.includes(source) ? [bgScope(source)] : [];
  return { ...d, id, mode: s.mode, applied, priority: cl.priority, source, extraScopes };
}

/** Bản an toàn cho đường gọi thật: tự mở transaction ngắn; SHADOW không bao giờ ném lỗi; ENFORCE ném RmDecisionError khi không RUN.
 *  Lỗi nội bộ của RM: SHADOW bỏ qua (ghi log); ENFORCE chặn (fail closed). */
export async function gate(i: AdmitInput, actor = `agent:${i.agentId}`): Promise<AdmitResult | null> {
  let r: AdmitResult;
  try {
    r = await withOrg({ orgId: i.orgId, actor, role: "kmc_worker" }, (c) => admit(c, i));
  } catch (e) {
    const enforced = await withOrg({ orgId: i.orgId, actor, role: "kmc_worker" }, async (c) => (await rmSettings(c)).mode === "enforce").catch(() => false);
    console.error("[rm] lỗi điểm kiểm soát", (e as Error).message?.slice(0, 200));
    if (enforced) throw new AppError("RM_BLOCK", `RM_ERROR: Resource Manager không đánh giá được (${(e as Error).message?.slice(0, 120)}) — chặn để an toàn`);
    return null;
  }
  if (r.applied && r.decision !== "RUN") throw new RmDecisionError(r);
  return r;
}

export async function linkReservation(orgId: string, decisionId: string | null | undefined, reservationId: string, actor = "system:rm") {
  if (!decisionId) return;
  await withOrg({ orgId, actor, role: "kmc_worker" }, (c) => c.query("update kmc.rm_decisions set reservation_id = $2 where id = $1", [decisionId, reservationId])).catch(() => undefined);
}

export const idemKey = (...parts: (string | null | undefined)[]) => sha256(parts.map((p) => p ?? "").join("|")).slice(0, 40);
