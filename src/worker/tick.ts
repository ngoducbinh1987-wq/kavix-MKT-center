/* Serverless worker (Vercel): one bounded "tick" instead of a long-running loop.
   - /api/cron/tick (every minute, from Supabase pg_cron or Vercel Cron): maintenance + schedules + outbox + Batch API + ready tasks
   - kick(): right after a user action / webhook, process ready tasks in the background (next/server after())
   Tasks are only STARTED while enough time is left for the slowest step (model timeout 90–150 s), so a function is
   not killed mid-call. If it is anyway, the lease expires and the reaper re-queues the task (at-least-once, idempotent steps). */
import { escalateStaleApprovals, a01SweepEscalations } from "@/core/escalation";
import { syncMes } from "@/core/mes";
import { runEngine } from "@/core/engine/engine";
import { syncContentPerformance, runMonthlyContentReport } from "@/core/performance";
import { ensureContentPlan } from "@/core/pillars";
import { runOnce, fireSchedules, maintenance, dispatchAllOutboxes, batchWork, defaultOrgIds } from "./runner";
import { syncGoogle, syncMeta } from "@/core/sync";
import { assignmentSweep } from "@/core/ceo-assignments";
import { emailNotifications } from "@/core/mailer";
import { currentPlanner } from "@/v3/orchestrator";
import { syncPaperclip, ensureAgentLinks } from "@/v3/paperclip";
import { creativePlanTick, creativeLearningTick } from "@/creative/plan";
import { probeVideoWorker } from "@/video/probe";
import { adsCycle } from "@/v31/ads/runner";
import { runPeriodicAdsReports } from "@/v31/ads/report";
import { scheduleOps } from "@/v32/ops";
import { remindOverdueLeads } from "@/v31/leads/sla";
import { withOrg } from "@/lib/db";
import { salesTick } from "@/v41/cycle";
import { SYSTEM_ACTOR } from "@/pricing/store";
import { refreshIndices, indicesDue } from "@/pricing/indices";
import { modelWeeklyRun } from "@/pricing/modelStore";
import { videoAutoTick } from "@/video/auto";
import { rmFundAlerts, runMorningReport } from "@/rm/report";
import { rmSettings } from "@/rm/gate";
import { runV42Learning } from "@/v42/learning";

const START_WINDOW_MS = Number(process.env.TICK_START_WINDOW_MS ?? 100_000); // stop claiming new tasks after this
const MAX_TASKS = Number(process.env.TICK_MAX_TASKS ?? 20);

export interface TickResult { engine: number; reaped: number; schedules: number; outbox: number; batch_submitted: number; batch_done: number; tasks: number; synced: number; emailed: number; ms: number; errors: string[] }

async function drainReady(t0: number, windowMs: number, max: number, errors: string[]): Promise<number> {
  let n = 0;
  while (n < max && Date.now() - t0 < windowMs) {
    try {
      if (!(await runOnce())) break;
      n++;
    } catch (e) {
      errors.push(`task: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
      break;
    }
  }
  return n;
}

export async function tick(opts: { windowMs?: number; maxTasks?: number } = {}): Promise<TickResult> {
  const t0 = Date.now();
  const errors: string[] = [];
  const step = async <T>(name: string, fn: () => Promise<T>, empty: T): Promise<T> => {
    try { return await fn(); } catch (e) { errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)); return empty; }
  };
  const reaped = await step("maintenance", maintenance, 0);
  // V3.1: nhắc Sales lead quá hạn (0 đ AI) và vòng quảng cáo (đồng bộ 6 giờ/lần, trần cứng, luật lãng phí, thực hiện lệnh đã duyệt).
  await step("lead_sla", async () => { let n = 0; for (const id of await defaultOrgIds()) n += await withOrg({ orgId: id, actor: "system:sla", role: "kmc_worker" }, (c) => remindOverdueLeads(c, id)); return n; }, 0);
  await step("ads", async () => { let n = 0; for (const id of await defaultOrgIds()) n += (await adsCycle(id)).executed; return n; }, 0);
  // KMC 4.1: Sales Inbox (đọc Messenger, soạn nháp khi CEO bật, nhắc chăm sóc). Không gửi gì ở đây: gửi chỉ qua outbox sau khi duyệt.
  await step("sales", async () => { let n = 0; for (const id of await defaultOrgIds()) { await salesTick(id); n++; } return n; }, 0);
  await step("a01_ops", async () => { let n = 0; for (const id of await defaultOrgIds()) n += await withOrg({ orgId: id, actor: "system:a01-ops", role: "kmc_worker" }, (c) => scheduleOps(c, id)); return n; }, 0);
  await step("ads_reports", async () => { let n = 0; for (const id of await defaultOrgIds()) n += await withOrg({ orgId: id, actor: "system:ads-report", role: "kmc_worker" }, (c) => runPeriodicAdsReports(c, id)); return n; }, 0);
  if (process.env.PAPERCLIP_AGENT_IDS) await step("paperclip_links", async () => { let n = 0; for (const id of await defaultOrgIds()) n += await ensureAgentLinks(id); return n; }, 0);
  // V3: khi Paperclip giữ nhịp, KMC không lập lịch/kế hoạch nữa — chỉ thực thi hàng đợi (không có hai bộ điều phối cùng lúc).
  const kmcPlans = await step("planner", async () => { for (const id of await defaultOrgIds()) if ((await currentPlanner(id)) === "paperclip") return false; return true; }, true);
  // Paperclip giữ nhịp: KMC chỉ bắn các lịch tự giữ (_kmc_owned) mà Paperclip không có routine.
  const schedules = await step("schedules", () => fireSchedules(new Date(), { onlyKmcOwned: !kmcPlans }), 0);
  const outbox = await step("outbox", dispatchAllOutboxes, 0);
  const b = await step("batch", batchWork, { submitted: 0, completed: 0 });
  const synced = await step("google_sync", async () => {
    let n = 0;
    for (const id of await defaultOrgIds()) n += [...(await syncGoogle(id)), ...(await syncMeta(id))].filter((r) => r.ok).length;
    return n;
  }, 0);
  // 14/12/2026: số liệu từng bài web + Facebook, ngày 1 lần (0 đ AI); báo cáo tháng ngày 1.
  await step("content_perf", async () => { let n = 0; for (const id of await defaultOrgIds()) n += (await syncContentPerformance(id)).scored ?? 0; return n; }, 0);
  await step("content_report", async () => { let n = 0; for (const id of await defaultOrgIds()) n += await withOrg({ orgId: id, actor: "system:content-report", role: "kmc_worker" }, (c) => runMonthlyContentReport(c, id)); return n; }, 0);
  // 14/12/2026: A01 lập kế hoạch chủ đề web tháng (60/20/20) và gửi CEO duyệt — tháng hiện tại nếu chưa có, tháng sau từ ngày 25.
  await step("content_plan", async () => { let n = 0; for (const id of await defaultOrgIds()) n += (await withOrg({ orgId: id, actor: "agent:A01", role: "kmc_worker" }, (c) => ensureContentPlan(c, id))) ? 1 : 0; return n; }, 0);
  // 14/12/2026: So sánh giá F120 theo tuần — 08:00 thứ Hai giờ VN (0 đ AI). Chỉ đọc giá Kavix, không ghi; lỗi không xóa kết quả cũ.
  // 14/12/2026 22:23 CEO: tỷ giá bán USD Vietcombank + đồng LME bình quân tháng tự cập nhật (nguồn công khai, 0 đ). Tối đa 1 lần/giờ đến khi thành công trong ngày.
  await step("pricing_indices", async () => {
    let n = 0;
    for (const id of await defaultOrgIds()) {
      const ctx = { orgId: id, actor: SYSTEM_ACTOR, role: "kmc_worker" as const };
      const today = await withOrg(ctx, (c) => indicesDue(c));
      if (today) n += (await withOrg(ctx, (c) => refreshIndices(c, id, today))).added;
    }
    return n;
  }, 0);
  // 15/12/2026 00:29 CEO bỏ mục So sánh F120 → không chạy so sánh tuần cũ nữa (dữ liệu cũ giữ nguyên). Bảng so sánh giá chạy ở bước pricing_model.
  // 15/12/2026 CEO: bảng giá theo Excel đã duyệt tự tính lại mỗi tuần (thứ Hai 08:00 giờ VN), LME + tỷ giá tự cập nhật (0 đ AI).
  await step("pricing_model", async () => {
    let n = 0;
    for (const id of await defaultOrgIds()) if (await withOrg({ orgId: id, actor: SYSTEM_ACTOR, role: "kmc_worker" }, (c) => modelWeeklyRun(c, id))) n++;
    return n;
  }, 0);
  // 15/12/2026 CEO: KMC tự làm video từ Thư viện theo kế hoạch A01 (chỉ khi video_studio.auto_mode bật). Đăng vẫn cần CEO duyệt từng video.
  // V4.3 P14: ảnh cho chủ đề tuần đã duyệt (1 chủ đề/tick) + Học Creative hằng tuần (cờ learning).
  await step("creative_plan", async () => { let n = 0; for (const id of await defaultOrgIds()) n += await creativePlanTick(id); return n; }, 0);
  await step("creative_learning", async () => { let n = 0; for (const id of await defaultOrgIds()) n += await withOrg({ orgId: id, actor: "agent:A13", role: "kmc_worker" }, (c) => creativeLearningTick(c, id)); return n; }, 0);
  await step("video_worker_probe", async () => { let n = 0; for (const id of await defaultOrgIds()) n += await withOrg({ orgId: id, actor: "system:video", role: "kmc_worker" }, (c) => probeVideoWorker(c, id)); return n; }, 0);
  await step("video_auto", async () => { let n = 0; for (const id of await defaultOrgIds()) n += await withOrg({ orgId: id, actor: "agent:A01", role: "kmc_worker" }, (c) => videoAutoTick(c, id)); return n; }, 0);
  // AI Resource Manager: cảnh báo quỹ 50/75/90/100% trong KMC + báo cáo 06:30 (code, 0 đ AI). Lỗi RM không ảnh hưởng bước khác.
  await step("rm", async () => { let n = 0; for (const id of await defaultOrgIds()) n += await withOrg({ orgId: id, actor: "system:rm", role: "kmc_worker" }, async (c) => (await rmSettings(c)).mode === "off" ? 0 : (await rmFundAlerts(c, id)) + ((await runMorningReport(c, id)) ? 1 : 0)); return n; }, 0);
  await step("mes_sync", async () => { let n = 0; for (const id of await defaultOrgIds()) n += (await syncMes(id))?.products ?? 0; return n; }, 0);
  // V4.2 (cờ v42.lesson_pipeline): gom bài học từ lỗi gọi AI + bài thi A01, ≤ 1 lần/6 giờ, chạy cả khi Paperclip điều phối (0 đ AI).
  await step("v42_learning", async () => { let n = 0; for (const id of await defaultOrgIds()) { const r = await withOrg({ orgId: id, actor: "system:v42", role: "kmc_worker" }, (c) => runV42Learning(c, id)); if (r) n += r.failure + r.exam; } return n; }, 0);
  // KMC 2.0: phát hiện sự kiện + lập việc (SQL/rule, không gọi AI). Việc AI nó tạo chạy ngay ở bước dưới.
  const engine = !kmcPlans ? 0 : await step("engine", async () => { let n = 0; for (const id of await defaultOrgIds()) n += (await runEngine(id)).new_events; return n; }, 0);
  const tasks = await drainReady(t0, opts.windowMs ?? START_WINDOW_MS, opts.maxTasks ?? MAX_TASKS, errors);
  await step("escalation", async () => {
    let n = 0;
    for (const id of await defaultOrgIds()) { await a01SweepEscalations(id); n += await escalateStaleApprovals(id); n += await assignmentSweep(id); }
    return n;
  }, 0);
  if (!kmcPlans) await step("paperclip_sync", async () => { let n = 0; for (const id of await defaultOrgIds()) n += await syncPaperclip(id); return n; }, 0);
  // Email last, so a CEO report produced by this tick goes out in the same tick.
  const emailed = await step("email", async () => {
    let n = 0;
    for (const id of await defaultOrgIds()) n += await emailNotifications(id);
    return n;
  }, 0);
  return { engine, reaped, schedules, outbox, batch_submitted: b.submitted, batch_done: b.completed, tasks, synced, emailed, ms: Date.now() - t0, errors };
}

/** Fast path after an event: only run ready tasks (no maintenance), short window. Never throws. */
export async function kick(windowMs = 60_000): Promise<number> {
  const errors: string[] = [];
  const n = await drainReady(Date.now(), windowMs, 10, errors);
  if (errors.length) console.error("[kick]", errors.join("; "));
  return n;
}
