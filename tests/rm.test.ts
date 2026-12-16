import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { z } from "zod";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, drain, fakeServer, approveBudget, anthropicReply, asDefiner, type FakeServer } from "./helpers";
import { decide, type JobRequest, type RmState } from "@/rm/decide";
import { classify, DEFAULT_CONFIG, windowAt, nextIctAt, ictHour } from "@/rm/policy";
import { parseStatusLine, maxState, anonRef, type QuotaSnapshot } from "@/rm/quota";
import { dailyAllowance, recomputeLimit, proposeAgentAllowance, crossedLevels } from "@/rm/allowance";
import { admit, gate, ensureBgAllowance, rmSettings, RmDecisionError } from "@/rm/gate";
import { setMode, setOperator, setEmergency, manualQuota } from "@/rm/admin";
import { ingestQuota, sign, verifySignature } from "@/rm/ingest";
import { runMorningReport, rmFundAlerts, buildMorningReport } from "@/rm/report";
import { generateStructured, type AgentConfigRow } from "@/core/ai/gateway";
import { generateBackground } from "@/creative/providers";
import { CREATIVE_DEFAULTS } from "@/creative/settings";
import { createWorkflowRun } from "@/core/workflows";

/** AI Resource Manager — đồng hồ giả lập (now truyền vào), provider giả (fake server), DB kiểm thử. Không tiêu tiền thật, không gửi tin khách. */

// 23:00 giờ VN ngày 16/12/2026 (ngoài giờ CEO) và 10:00 (giờ CEO)
const NIGHT = new Date("2026-12-16T16:00:00Z");
const DAY = new Date("2026-12-16T03:00:00Z");
const h = (d: Date, hours: number) => new Date(d.getTime() + hours * 3600_000);
const ACC = anonRef("max-ceo");
const snap = (w: "five_hour" | "seven_day", used: number, now: Date, o: Partial<QuotaSnapshot> = {}): QuotaSnapshot =>
  ({ window: w, usedPct: used, resetsAt: h(now, w === "five_hour" ? 3 : 72), measuredAt: h(now, -0.05), origin: "VERIFIED", accountRef: ACC, ...o });
const job = (o: Partial<JobRequest> = {}): JobRequest => ({
  jobId: "j1", idempotencyKey: "k1", agentId: "A01", purpose: "sop_run", taskType: "other", priority: "P3", pool: "marketing", deadline: null, dataClass: "internal",
  source: "claude_max", provider: "anthropic", model: null, weight: "heavy", estCostVnd: 0, ...o });
const st = (now: Date, snaps: QuotaSnapshot[], o: Partial<RmState> = {}): RmState => ({
  now, operator: "auto", emergency: null, duplicateInflight: false, providerReady: true, priceKnown: true, max: maxState(snaps, now, ACC), running: { heavy: 0, light: 0 }, ...o });

describe("Chính sách thuần (đồng hồ giả lập)", () => {
  it("TH1: phiên còn 12%, tuần còn 80% → hoãn batch Max nhưng GPT có ngân sách riêng vẫn chạy", () => {
    const snaps = [snap("five_hour", 88, NIGHT), snap("seven_day", 20, NIGHT)];
    const d = decide(job(), st(NIGHT, snaps));
    expect(d.decision).toBe("DEFER");
    expect(d.reasonCode).toBe("SESSION_RESERVE");
    expect(d.nextCheckAt!.getTime()).toBeGreaterThan(snaps[0].resetsAt.getTime()); // sau mốc reset, cần số đo mới
    const gpt = decide(job({ source: "openai_api", provider: "openai", model: "gpt", agentId: "A14", pool: "design", taskType: "creative_review", weight: "light", estCostVnd: 800 }),
      st(NIGHT, snaps, { fund: { scope: "ai:bg:openai_api:day", limit: 10000, used: 0, remaining: 10000 } }));
    expect(gpt.decision).toBe("RUN");
  });

  it("biên 25 / 40 / 60 % tuần, 0% đã dùng hợp lệ, thiếu trường, snapshot cũ, sai tài khoản, hai mốc reset khác nhau", () => {
    const at = (weekLeft: number, o: Partial<JobRequest> = {}, extra: Partial<RmState> = {}) =>
      decide(job(o), st(NIGHT, [snap("five_hour", 10, NIGHT), snap("seven_day", 100 - weekLeft, NIGHT)], extra));
    expect(at(61).decision).toBe("RUN");
    expect(at(60, {}, { bgVolume: { done: 7, planned: 10 } }).reasonCode).toBe("WEEK_REDUCED");   // 60% → giảm 30%
    expect(at(60, {}, { bgVolume: { done: 6, planned: 10 } }).decision).toBe("RUN");
    expect(at(41, {}, { bgVolume: { done: 6, planned: 10 } }).decision).toBe("RUN");
    expect(at(40).reasonCode).toBe("WEEK_NEAR_DEADLINE_ONLY");                                       // 40% → chỉ gần hạn
    expect(at(40, { priority: "P2", deadline: h(NIGHT, 5) }).decision).toBe("RUN");
    expect(at(26).reasonCode).toBe("WEEK_NEAR_DEADLINE_ONLY");
    expect(at(25, { deadline: h(NIGHT, 5) }).reasonCode).toBe("WEEK_LOW");                          // ≤25% dừng P3–P5
    expect(at(25, { priority: "P2", deadline: h(NIGHT, 5) }).decision).toBe("RUN");
    // 0% đã dùng là số hợp lệ (còn 100%), không bị coi là thiếu dữ liệu
    expect(decide(job(), st(NIGHT, [snap("five_hour", 0, NIGHT), snap("seven_day", 0, NIGHT)])).decision).toBe("RUN");
    // thiếu cửa sổ tuần → không suy ra còn 100%
    expect(decide(job(), st(NIGHT, [snap("five_hour", 10, NIGHT)])).reasonCode).toBe("QUOTA_UNKNOWN");
    // snapshot cũ hơn 15 phút
    expect(decide(job(), st(NIGHT, [snap("five_hour", 10, NIGHT, { measuredAt: h(NIGHT, -0.3) }), snap("seven_day", 10, NIGHT)])).reasonCode).toBe("QUOTA_UNKNOWN");
    // sai tài khoản
    expect(decide(job(), st(NIGHT, [snap("five_hour", 10, NIGHT, { accountRef: anonRef("khac") }), snap("seven_day", 10, NIGHT, { accountRef: anonRef("khac") })])).reasonCode).toBe("QUOTA_UNKNOWN");
    // đã qua mốc reset → không coi là đủ quota
    expect(decide(job(), st(NIGHT, [snap("five_hour", 10, NIGHT, { resetsAt: h(NIGHT, -0.1) }), snap("seven_day", 10, NIGHT)])).reasonCode).toBe("QUOTA_UNKNOWN");
    // hai mốc reset khác nhau: hết phiên → hẹn xét lại sau reset 5 giờ, không phải reset tuần
    const s2 = [snap("five_hour", 85, NIGHT, { resetsAt: h(NIGHT, 1) }), snap("seven_day", 10, NIGHT, { resetsAt: h(NIGHT, 100) })];
    const d2 = decide(job(), st(NIGHT, s2));
    expect(d2.reasonCode).toBe("SESSION_RESERVE");
    expect(d2.nextCheckAt!.getTime()).toBeLessThan(h(NIGHT, 2).getTime());
    // biên đúng 20% phiên
    expect(decide(job(), st(NIGHT, [snap("five_hour", 80, NIGHT), snap("seven_day", 10, NIGHT)])).reasonCode).toBe("SESSION_RESERVE");
    expect(decide(job(), st(NIGHT, [snap("five_hour", 79, NIGHT), snap("seven_day", 10, NIGHT)])).decision).toBe("RUN");
  });

  it("07–21 h ưu tiên CEO: cấm tự khởi chạy batch Max nặng; nhu cầu CEO dự kiến được trừ trước", () => {
    const snaps = [snap("five_hour", 10, DAY), snap("seven_day", 10, DAY)];
    const d = decide(job(), st(DAY, snaps));
    expect(d.reasonCode).toBe("OUTSIDE_WINDOW");
    expect(ictHour(d.nextCheckAt!)).toBe(22);
    expect(windowAt(NIGHT)).toBe("design");
    expect(decide(job(), st(NIGHT, [snap("five_hour", 30, NIGHT), snap("seven_day", 10, NIGHT)], { ceoExpectedPct: 55 })).reasonCode).toBe("SESSION_RESERVE");
    // việc trực tiếp của CEO dùng Max không bị chặn (RM không chặn tương tác)
    expect(decide(job({ priority: "P0" }), st(DAY, snaps)).decision).toBe("RUN");
  });

  it("Max hết không tự chuyển sang API; P1 còn quỹ riêng vẫn chạy; hết quỹ P1 thì chuyển người", () => {
    const snaps = [snap("five_hour", 100, NIGHT), snap("seven_day", 100, NIGHT)];
    const d = decide(job(), st(NIGHT, snaps));
    expect(d.decision).toBe("DEFER");
    expect(d.explanation).not.toMatch(/chuyển sang API(?! )/);
    const sales = job({ source: "anthropic_api", agentId: "A01S", priority: "P1", pool: "sales", taskType: "sales_reply", weight: "light", estCostVnd: 300 });
    expect(decide(sales, st(NIGHT, snaps, { fund: { scope: "ai:agent:A01S:day", limit: 5000, used: 100, remaining: 4900 } })).decision).toBe("RUN");
    const out = decide(sales, st(NIGHT, snaps, { fund: { scope: "ai:agent:A01S:day", limit: 5000, used: 4900, remaining: 100 } }));
    expect(out.decision).toBe("HUMAN_HANDOFF");
    expect(out.explanation).toContain("chuyển nhân viên Sales");
  });

  it("Ưu tiên CEO chỉ hoãn việc nền cạnh tranh; Tiết kiệm; Tạm dừng nền; dừng khẩn theo phạm vi", () => {
    const snaps = [snap("five_hour", 10, NIGHT), snap("seven_day", 10, NIGHT)];
    expect(decide(job(), st(NIGHT, snaps, { operator: "ceo_priority" })).reasonCode).toBe("MODE_CEO_PRIORITY");
    const gpt = job({ source: "openai_api", provider: "openai", weight: "light", estCostVnd: 10 });
    expect(decide(gpt, st(NIGHT, snaps, { operator: "ceo_priority" })).decision).toBe("RUN");
    expect(decide(job({ priority: "P5" }), st(NIGHT, snaps, { operator: "saver" })).reasonCode).toBe("MODE_SAVER");
    expect(decide(job({ priority: "P1", source: "anthropic_api", weight: "light" }), st(NIGHT, snaps, { operator: "pause_background" })).decision).toBe("RUN");
    expect(decide(job(), st(NIGHT, snaps, { operator: "pause_background" })).reasonCode).toBe("MODE_PAUSE_BACKGROUND");
    const em = { active: true, scope: "source:claude_max", reason: "test" };
    expect(decide(job({ priority: "P0" }), st(NIGHT, snaps, { emergency: em })).decision).toBe("BLOCK");
    expect(decide(gpt, st(NIGHT, snaps, { emergency: em })).decision).toBe("RUN");
  });

  it("dữ liệu CRM/giá nội bộ/cá nhân không sang Gemini Free; trùng; thiếu giá; retry; vòng sửa; đồng thời; quỹ 90/100%", () => {
    const g = job({ source: "gemini_free", provider: "gemini", dataClass: "crm", priority: "P2", weight: "light" });
    expect(decide(g, st(NIGHT, [])).reasonCode).toBe("DATA_CLASS_FORBIDDEN");
    const api = job({ source: "anthropic_api", weight: "light", estCostVnd: 100 });
    expect(decide(api, st(NIGHT, [], { duplicateInflight: true })).reasonCode).toBe("DUPLICATE_INFLIGHT");
    expect(decide(api, st(NIGHT, [], { priceKnown: false })).reasonCode).toBe("PRICE_UNKNOWN");
    expect(decide(job({ ...api, retryCount: 3 }), st(NIGHT, [])).reasonCode).toBe("RETRY_LIMIT");
    expect(decide(job({ ...api, revisionRound: 3 }), st(NIGHT, [])).reasonCode).toBe("REVISION_LIMIT");
    expect(decide(api, st(NIGHT, [], { running: { heavy: 0, light: 1 } })).reasonCode).toBe("CONCURRENCY_LIGHT");
    expect(decide(job({ ...api, priority: "P1" }), st(NIGHT, [], { running: { heavy: 5, light: 5 } })).decision).toBe("RUN");
    expect(decide(job({ ...api, priority: "P4" }), st(NIGHT, [], { fund: { scope: "ai:bg:anthropic_api:day", limit: 1000, used: 900, remaining: 100 } })).reasonCode).toBe("FUND_90_OPTIONAL");
    expect(decide(job({ ...api, priority: "P3" }), st(NIGHT, [], { fund: { scope: "ai:bg:anthropic_api:day", limit: 1000, used: 1000, remaining: 0 } })).reasonCode).toBe("FUND_EXHAUSTED");
    expect(crossedLevels(760, 1000, [50, 75, 90, 100])).toEqual([50, 75]);
    // ảnh mới phải dự trù lượt GPT duyệt
    const img = job({ source: "image_api", provider: "openai", agentId: "A13", pool: "design", taskType: "creative_design", weight: "heavy", estCostVnd: 1000, reviewEstVnd: 3000, priority: "P2" });
    expect(decide(img, st(NIGHT, [], { fund: { scope: "x", limit: 20000, used: 0, remaining: 20000 }, reviewFund: { scope: "ai:agent:A14:day", limit: 10000, used: 8000, remaining: 2000 } })).reasonCode).toBe("REVIEW_NOT_FUNDED");
    expect(decide(job({ taskType: "library_fill", priority: "P4", source: "anthropic_api", weight: "light" }), st(NIGHT, [], { libraryDaysCovered: 31 })).reasonCode).toBe("LIBRARY_ENOUGH");
  });

  it("phân loại ưu tiên do backend: CEO → P0, Sales → P1, đến hạn 24 h → P2, thi → P5, kế thừa việc gốc", () => {
    expect(classify({ purpose: "content_draft", agentId: "A04", now: DAY, task: { created_by: "user:x", creator_role: "ceo" } }).priority).toBe("P0");
    expect(classify({ purpose: "sales_reply", agentId: "A01S", now: DAY }).priority).toBe("P1");
    expect(classify({ purpose: "content_draft", agentId: "A04", now: DAY, task: { created_by: "system", due_at: h(DAY, 10) } }).priority).toBe("P2");
    expect(classify({ purpose: "content_draft", agentId: "A04", now: DAY, task: { created_by: "system", due_at: h(DAY, 100) } }).priority).toBe("P3");
    expect(classify({ purpose: "exam_judge", agentId: "A10", now: DAY }).priority).toBe("P5");
    expect(classify({ purpose: "a12_audit", agentId: "A12", now: DAY, task: { created_by: "system", due_at: h(DAY, 200), root_priority: "P0" } }).priority).toBe("P0");
  });

  it("TH2: 30 còn lại, 2 giữ chỗ chưa phản ánh, 8 dự phòng, 10 ngày → 2/ngày; trần ngày còn 1,20 → 1,20; đổi số dư không cấp lại tiền đã dùng", () => {
    const base = { available: 30, unreflectedReserved: 2, protectP01: 0, reserve: 8, daysLeft: 10, capsRemaining: [] as number[] };
    expect(dailyAllowance(base).amount).toBe(2);
    expect(dailyAllowance({ ...base, capsRemaining: [1.2] }).amount).toBe(1.2);
    expect(dailyAllowance({ ...base, available: 5 }).amount).toBe(0); // chặn dưới 0
    // đã dùng 1,5 hôm nay; số dư cập nhật còn 25 → hạn mức = 1,5 + (25−2−8)/10 = 3,0 (không cộng lại 2 đã cấp)
    expect(recomputeLimit(1.5, { ...base, available: 25 })).toBe(3);
    const p = proposeAgentAllowance({ agentId: "A13", jobsNeeded: 4, p90Cost: null, samples: 1, fallbackCost: 3000, approvedCap: 10000 });
    expect(p).toMatchObject({ amount: 10000, estimated: true });
    expect(proposeAgentAllowance({ agentId: "A14", jobsNeeded: 3, p90Cost: 500, samples: 9, fallbackCost: 3000, approvedCap: 10000 })).toMatchObject({ amount: 1500, estimated: false });
  });

  it("statusLine: chỉ lấy rate_limits, kiểm epoch giây và miền 0–100", () => {
    const now = new Date("2026-12-16T00:00:00Z"), sec = Math.floor(now.getTime() / 1000);
    const p = parseStatusLine({ session_id: "s", transcript_path: "/x", rate_limits: { five_hour: { used_percentage: 0, resets_at: sec + 3600 }, seven_day: { used_percentage: 41.2, resets_at: (sec + 86400) * 1000 } } }, now);
    expect(p.windows).toEqual([{ window: "five_hour", usedPct: 0, resetsAt: new Date((sec + 3600) * 1000) }]);
    expect(p.problems.join()).toContain("sai đơn vị");
    expect(parseStatusLine({ rate_limits: { five_hour: { used_percentage: 120, resets_at: sec + 60 } } }, now).windows).toEqual([]);
    expect(parseStatusLine({}, now).problems[0]).toContain("Không có rate_limits");
    expect(nextIctAt(NIGHT, 0.1).getTime()).toBeGreaterThan(NIGHT.getTime());
  });
});

let org: string, org2: string, ceo: string, admin: string;
let llm: FakeServer;
const S = z.object({ answer: z.string() });
const cfg = async (agent: string) => (await q(org, "select * from kmc.agent_configs where agent_id = $1 and is_current", [agent]))[0] as unknown as AgentConfigRow;
const rmSet = (value: Record<string, unknown>) => withOrg(ctxOf(org), (c) => c.query(
  `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'resource_manager',$2,'approved','test')
   on conflict (org_id, key) do update set value = excluded.value`, [org, JSON.stringify(value)]));

describe("Cơ sở dữ liệu kiểm thử (giữ chỗ nguyên tử, đối soát, quyền, kênh đồng bộ)", () => {
  beforeAll(async () => {
    org = await resetDb();
    org2 = await asDefiner(async (c) => (await c.query("insert into kmc.organizations (slug, name) values ('khac','Khác') returning id")).rows[0].id);
    ceo = await makeUser(org, "ceo@rm.vn", "ceo");
    admin = await makeUser(org, "admin@rm.vn", "admin");
    llm = await fakeServer((_req, _body, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(anthropicReply({ answer: "ok" })); });
    process.env.ANTHROPIC_API_BASE = llm.url;
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-0000000000000000";
    await approveBudget(org, 100000);
    await withOrg(ctxOf(org), async (c) => {
      await c.query(`insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, source_ref, verified_by) values ($1,'anthropic','fake-cheap',1,5,26000,'test','test')`, [org]);
      await c.query(`insert into kmc.model_routes (org_id, tier, provider, model, updated_by) values ($1,'cheap','anthropic','fake-cheap','test'), ($1,'strong','anthropic','fake-cheap','test')`, [org]);
    });
  });
  afterAll(async () => { await llm.close(); delete process.env.ANTHROPIC_API_KEY; delete process.env.RM_QUOTA_INGEST_SECRET; await closePool(); });

  it("chưa có cài đặt (trước migration / tắt) → OFF, không ghi gì, luồng cũ chạy nguyên vẹn", async () => {
    const r = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 5000, config: await cfg("A04"), instructions: "off-1", schema: S, toolName: "content_draft" });
    expect(r.mode).toBe("real");
    expect((await q(org, "select count(*)::int n from kmc.rm_decisions"))[0].n).toBe(0);
  });

  it("SHADOW: ghi quyết định dự kiến, không đổi luồng thật (kể cả khi quyết định là DEFER)", async () => {
    await rmSet({ mode: "shadow", operator: "pause_background", enforce: [] });
    const before = llm.hits.length;
    const r = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 5000, config: await cfg("A04"), instructions: "shadow-1", schema: S, toolName: "content_draft" });
    expect(r.mode).toBe("real");
    expect(llm.hits.length).toBe(before + 1);
    const d = (await q<{ decision: string; mode: string; applied: boolean; reservation_id: string | null; explanation: string; checks: unknown }>(org, "select * from kmc.rm_decisions order by created_at desc limit 1"))[0];
    expect(d).toMatchObject({ decision: "DEFER", mode: "shadow", applied: false });
    expect(d.reservation_id).not.toBeNull();
    expect(JSON.stringify(d)).not.toContain("sk-ant-test"); // không ghi khóa vào sổ
  });

  it("ENFORCE + Tạm dừng việc nền: worker hoãn việc (giữ checkpoint, không tốn lượt thử), không gọi model", async () => {
    await rmSet({ mode: "enforce", operator: "pause_background", enforce: ["api_background"] });
    const before = llm.hits.length;
    const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10", params: { request: "Đề xuất hướng đi tháng tới" }, createdBy: "test", runKey: "rm-pause" }));
    await drain(3);
    const t = (await q<{ status: string; attempts: number; last_error: string; next_run_at: Date }>(org, "select status, attempts, last_error, next_run_at from kmc.tasks where id = $1", [run.rootId]))[0];
    expect(t.status).toBe("queued");
    expect(t.attempts).toBe(0);
    expect(t.last_error).toContain("Hoãn theo Resource Manager");
    expect(new Date(t.next_run_at).getTime()).toBeGreaterThan(Date.now());
    expect(llm.hits.length).toBe(before);
    // Tiếp tục → chạy được
    await rmSet({ mode: "enforce", operator: "auto", enforce: ["api_background"] });
    await q(org, "update kmc.tasks set next_run_at = now() where id = $1", [run.rootId]);
    await drain(3);
    expect(llm.hits.length).toBeGreaterThan(before);
  });

  it("hạn mức nền ngày tính một lần (restart không nhân đôi); ENFORCE thêm phạm vi ai:bg vào giữ chỗ", async () => {
    await rmSet({ mode: "enforce", operator: "auto", enforce: ["api_background"], config: { bgReserveVnd: { anthropic_api: 1000 } } });
    const a = await withOrg(ctxOf(org), async (c) => ensureBgAllowance(c, org, "anthropic_api", await rmSettings(c)));
    const b = await withOrg(ctxOf(org), async (c) => ensureBgAllowance(c, org, "anthropic_api", await rmSettings(c)));
    expect(a!.limit).toBe(b!.limit);
    expect((await q(org, "select count(*)::int n from kmc.budgets where scope = 'ai:bg:anthropic_api:day'"))[0].n).toBe(1);
    expect((await q(org, "select count(*)::int n from kmc.audit_logs where action = 'rm.bg_allowance'"))[0].n).toBe(1);
    const r = await withOrg(ctxOf(org), (c) => admit(c, { orgId: org, agentId: "A04", purpose: "content_draft", taskId: null, provider: "anthropic", model: "fake-cheap", kind: "text", estCostVnd: 10, idempotencyKey: "bg-1" }));
    expect(r.applied).toBe(true);
    expect(r.extraScopes).toEqual(["ai:bg:anthropic_api:day"]);
  });

  it("TH3: hai worker cùng xin 750 đ khi quỹ còn 1.000 đ → chỉ một được giữ chỗ", async () => {
    await withOrg(ctxOf(org), (c) => c.query("update kmc.budgets set limit_amount = 1000, spent = 0, reserved = 0 where scope = 'ai:bg:anthropic_api:day'"));
    const one = () => withOrg(ctxOf(org), async (c) => (await c.query("select kmc.reserve_budget_v2($1, $2, 750, null) id", [["ai:day", "ai:month"], ["ai:bg:anthropic_api:day"]])).rows[0].id as string);
    const res = await Promise.allSettled([one(), one()]);
    expect(res.filter((x) => x.status === "fulfilled").length).toBe(1);
    expect(String((res.find((x) => x.status === "rejected") as PromiseRejectedResult).reason)).toContain("BUDGET_EXCEEDED:ai:bg:anthropic_api:day");
    const rid = (res.find((x) => x.status === "fulfilled") as PromiseFulfilledResult<string>).value;
    // hết credits giữa job (nhà cung cấp từ chối, không tính phí) → trả chỗ
    await q(org, "select kmc.release_budget($1)", [rid]);
    await q(org, "select kmc.release_budget($1)", [rid]); // gọi lặp không trả hai lần
    expect((await q<{ reserved: string }>(org, "select reserved from kmc.budgets where scope = 'ai:bg:anthropic_api:day'"))[0].reserved).toBe("0.00");
  });

  it("timeout chưa rõ phí / crash sau gọi → 'unknown', chặn chi tiếp, không hoàn ngân sách sớm; đổi ngày khi còn giữ chỗ đối soát đúng kỳ cũ", async () => {
    const rid = (await q<{ id: string }>(org, "select kmc.reserve_budget_v2($1, $2, 200, null) id", [["ai:day", "ai:month"], ["ai:bg:anthropic_api:day"]]))[0].id;
    await q(org, "select kmc.settle_budget($1, null)", [rid]);
    await expect(q(org, "select kmc.reserve_budget_v2($1, $2, 10, null)", [["ai:day", "ai:month"], ["ai:bg:anthropic_api:day"]])).rejects.toThrow(/BUDGET_COST_UNKNOWN/);
    await q(org, "select kmc.reconcile_reservation($1, 180)", [rid]); // CEO/Admin đối soát theo hóa đơn → mở lại
    // crash sau gọi: giữ chỗ quá 30 phút → reaper đánh dấu 'unknown'
    const rid2 = (await q<{ id: string }>(org, "select kmc.reserve_budget_v2($1, '{}', 50, null) id", [["ai:day", "ai:month"]]))[0].id;
    await asDefiner((c) => c.query("update kmc.cost_reservations set created_at = now() - interval '31 minutes' where id = $1", [rid2]));
    await asDefiner((c) => c.query("select kmc.flag_stale_reservations(30)"));
    expect((await q<{ status: string }>(org, "select status from kmc.cost_reservations where id = $1", [rid2]))[0].status).toBe("unknown");
    await q(org, "select kmc.reconcile_reservation($1, 50)", [rid2]);
    // đổi ngày: giữ chỗ hôm qua, đối soát hôm nay → trừ vào dòng của kỳ giữ chỗ, không đụng hạn mức hôm nay
    const rid3 = (await q<{ id: string }>(org, "select kmc.reserve_budget_v2($1, $2, 100, null) id", [["ai:day"], ["ai:bg:anthropic_api:day"]]))[0].id;
    await asDefiner((c) => c.query("update kmc.budgets set period_start = period_start - 1 where scope in ('ai:day','ai:bg:anthropic_api:day') and period_start = (now() at time zone 'Asia/Ho_Chi_Minh')::date"));
    await withOrg(ctxOf(org), async (c) => ensureBgAllowance(c, org, "anthropic_api", await rmSettings(c)));
    await q(org, "select kmc.settle_budget($1, 90)", [rid3]);
    const rows = await q<{ period_start: Date; spent: string; reserved: string }>(org, "select period_start, spent, reserved from kmc.budgets where scope = 'ai:bg:anthropic_api:day' order by period_start");
    expect(rows.length).toBe(2);
    expect(Number(rows[0].spent)).toBeGreaterThanOrEqual(90);
    expect(Number(rows[1].spent)).toBe(0);
    expect(Number(rows[0].reserved)).toBe(0);
  });

  it("webhook lặp: cùng khóa đang giữ chỗ → DUPLICATE_INFLIGHT", async () => {
    const one = () => withOrg(ctxOf(org), (c) => admit(c, { orgId: org, agentId: "A01S", purpose: "sales_reply", taskId: null, provider: "anthropic", model: "fake-cheap", kind: "text", estCostVnd: 10, idempotencyKey: "msg-123" }));
    const a = await one();
    expect(a.decision).toBe("RUN");
    const rid = (await q<{ id: string }>(org, "select kmc.reserve_budget_v2($1, '{}', 10, null) id", [["ai:day", "ai:month"]]))[0].id;
    await q(org, "update kmc.rm_decisions set reservation_id = $2 where id = $1", [a.id, rid]);
    const b = await one();
    expect(b.reasonCode).toBe("DUPLICATE_INFLIGHT");
    await q(org, "select kmc.release_budget($1)", [rid]);
  });

  it("dừng khẩn chặn đường gọi trực tiếp (ảnh) trước khi giữ chỗ/gọi mạng; chỉ CEO mở lại; audit trước/sau", async () => {
    await rmSet({ mode: "enforce", operator: "auto", enforce: ["creative", "api_background"] });
    await expect(withOrg(ctxOf(org), (c) => setEmergency(c, org, { actor: `user:${admin}`, role: "admin" }, true, "pool:design", "kiểm thử"))).resolves.toBeTypeOf("number");
    let fetched = 0;
    process.env.OPENAI_API_KEY = "sk-test-openai";
    const s = { ...CREATIVE_DEFAULTS, enabled: true, ai_generation: true, image_providers: [{ id: "openai" as const, enabled: true, model: "img-1", price_vnd_per_image: 1000, price_verified_by: "user:ceo", price_verified_at: "2026-12-16" }] };
    const err = await generateBackground(org, s, { prompt: "nền xám", width: 64, height: 64 }, { purpose: "creative_bg", f: (async () => { fetched++; throw new Error("x"); }) as never }).catch((e) => e);
    expect(err).toBeInstanceOf(RmDecisionError);
    expect(err.message).toContain("EMERGENCY_STOP");
    expect(fetched).toBe(0);
    await expect(withOrg(ctxOf(org), (c) => setEmergency(c, org, { actor: `user:${admin}`, role: "admin" }, false, "pool:design", ""))).rejects.toThrow(/Chỉ CEO/);
    await withOrg(ctxOf(org), (c) => setEmergency(c, org, { actor: `user:${ceo}`, role: "ceo" }, false, "pool:design", ""));
    const logs = await q<{ action: string; detail: { before: unknown; after: unknown } }>(org, "select action, detail from kmc.audit_logs where action like 'rm.emergency%' order by created_at");
    expect(logs.map((l) => l.action)).toEqual(["rm.emergency.on", "rm.emergency.off"]);
    expect(logs[0].detail.before).toBeDefined();
    expect(logs[0].detail.after).toBeDefined();
    delete process.env.OPENAI_API_KEY;
  });

  it("phân quyền: Admin không đổi chế độ thực thi; CEO bật ENFORCE phải chọn nhóm; RLS tách tổ chức", async () => {
    await expect(withOrg(ctxOf(org), (c) => setMode(c, org, { actor: "user:a", role: "admin" }, "enforce", ["sales"]))).rejects.toThrow(/Chỉ CEO/);
    await expect(withOrg(ctxOf(org), (c) => setMode(c, org, { actor: "user:c", role: "ceo" }, "enforce", []))).rejects.toThrow(/ít nhất một nhóm/);
    await withOrg(ctxOf(org), (c) => setOperator(c, org, { actor: "user:a", role: "admin" }, "ceo_priority"));
    await expect(withOrg(ctxOf(org), (c) => setOperator(c, org, { actor: "user:m", role: "marketing" }, "auto"))).rejects.toThrow(/quyền/);
    expect((await q(org2, "select count(*)::int n from kmc.rm_decisions"))[0].n).toBe(0); // tổ chức khác không thấy sổ quyết định
    await withOrg(ctxOf(org), (c) => setOperator(c, org, { actor: "user:a", role: "admin" }, "auto"));
  });

  it("gate ENFORCE ném RmDecisionError có hạn xét lại; P1 hết quỹ riêng → HUMAN_HANDOFF", async () => {
    await rmSet({ mode: "enforce", operator: "auto", enforce: ["sales"] });
    await withOrg(ctxOf(org), (c) => c.query("insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by) values ($1,'ai:agent:A01S:day',5,kmc.budget_period('ai:agent:A01S:day'),'user:ceo') on conflict (org_id, scope, period_start) do update set limit_amount = 5, spent = 0, reserved = 0", [org]));
    const e = await gate({ orgId: org, agentId: "A01S", purpose: "sales_reply", taskId: null, provider: "anthropic", model: "fake-cheap", kind: "text", estCostVnd: 300, idempotencyKey: "p1-x" }).catch((x) => x);
    expect(e).toBeInstanceOf(RmDecisionError);
    expect(e.code).toBe("RM_HANDOFF");
  });

  it("kênh đồng bộ statusLine: chữ ký HMAC, chống phát lại, sai đơn vị bị loại; nhập tay có hạn dùng", async () => {
    const secret = "x".repeat(40), now = Date.now(), sec = Math.floor(now / 1000);
    const body = JSON.stringify({ account_ref: ACC, measured_at: sec, rate_limits: { five_hour: { used_percentage: 23.5, resets_at: sec + 3600 }, seven_day: { used_percentage: 41.2, resets_at: (sec + 86400) * 1000 } } });
    const nonce = "a".repeat(32), ts = String(sec);
    expect(verifySignature(secret, { ts, nonce, sig: sign(secret, ts, nonce, body) }, body, now)).toBeNull();
    expect(verifySignature(secret, { ts, nonce, sig: sign(secret, ts, nonce, body + " ") }, body, now)).toBe("Sai chữ ký");
    expect(verifySignature(secret, { ts: String(sec - 400), nonce, sig: sign(secret, String(sec - 400), nonce, body) }, body, now)).toContain("lệch");
    expect(verifySignature(undefined, { ts, nonce, sig: "x" }, body, now)).toContain("chưa bật");
    const r = await withOrg({ ...ctxOf(org), role: "kmc_worker" as const }, (c) => ingestQuota(c, org, nonce, body));
    expect(r.saved).toBe(1);
    expect(r.problems.join()).toContain("sai đơn vị");
    await expect(withOrg({ ...ctxOf(org), role: "kmc_worker" as const }, (c) => ingestQuota(c, org, nonce, body))).rejects.toThrow(/phát lại/);
    await withOrg(ctxOf(org), (c) => manualQuota(c, org, { actor: `user:${ceo}`, role: "ceo" }, { window: "seven_day", usedPct: 0, resetsAt: new Date(now + 86400_000), validHours: 99 }));
    const m = (await q<{ origin: string; valid_until: Date; measured_at: Date }>(org, "select origin, valid_until, measured_at from kmc.rm_quota_snapshots where origin = 'MANUAL'"))[0];
    expect((new Date(m.valid_until).getTime() - new Date(m.measured_at).getTime()) / 3600_000).toBeLessThanOrEqual(6.01);
    await expect(withOrg(ctxOf(org), (c) => manualQuota(c, org, { actor: "u", role: "ceo" }, { window: "five_hour", usedPct: 101, resetsAt: new Date(now + 3600_000), validHours: 1 }))).rejects.toThrow(/0–100/);
  });

  it("báo cáo 06:30 và cảnh báo quỹ: một lần/ngày qua nửa đêm, gộp trùng, không cần LLM", async () => {
    await rmSet({ mode: "shadow", operator: "auto", enforce: [] });
    const at0630 = nextIctAt(new Date(), 6.6);
    expect(await withOrg(ctxOf(org), (c) => runMorningReport(c, org, at0630))).toBe(true);
    expect(await withOrg(ctxOf(org), (c) => runMorningReport(c, org, new Date(at0630.getTime() + 60_000)))).toBe(false);
    expect(await withOrg(ctxOf(org), (c) => runMorningReport(c, org, new Date(at0630.getTime() - 3600_000)))).toBe(false); // trước 06:30
    const body = await withOrg(ctxOf(org), (c) => buildMorningReport(c, at0630));
    expect(body.actions.length).toBeGreaterThan(0);
    await withOrg(ctxOf(org), (c) => c.query("update kmc.budgets set spent = limit_amount * 0.92, reserved = 0 where scope = 'ai:month' and period_start = kmc.budget_period('ai:month')"));
    const n1 = await withOrg(ctxOf(org), (c) => rmFundAlerts(c, org));
    const n2 = await withOrg(ctxOf(org), (c) => rmFundAlerts(c, org));
    expect(n1).toBeGreaterThan(0);
    expect(n2).toBe(0);
    const kinds = await q<{ kind: string }>(org, "select distinct kind from kmc.notifications where kind like 'rm_%'");
    expect(kinds.map((k) => k.kind).sort()).toEqual(["rm_fund_alert", "rm_report"]);
  });

  it("rollback 0110 gỡ module, sổ chi phí còn nguyên; áp lại được", async () => {
    const before = (await q<{ n: number }>(org, "select count(*)::int n from kmc.llm_calls"))[0].n;
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query(readFileSync(join(process.cwd(), "db/rollback/0110_down.sql"), "utf8"));
      expect((await c.query("select to_regclass('kmc.rm_decisions') t")).rows[0].t).toBeNull();
      expect((await c.query("select count(*)::int n from kmc.llm_calls")).rows[0].n).toBe(before);
      await c.query(readFileSync(join(process.cwd(), "db/migrations/0110_ai_resource_manager.sql"), "utf8"));
      expect((await c.query("select to_regclass('kmc.rm_decisions') t")).rows[0].t).not.toBeNull();
    } finally { await c.end(); }
    // module tắt (không có dòng cài đặt cho org mới tạo trước đó? migration chèn lại SHADOW cho mọi org) → luồng thật vẫn chạy
    const r = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 5000, config: await cfg("A04"), instructions: "after-rollback", schema: S, toolName: "content_draft" });
    expect(r.mode).toBe("real");
  });
});

void DEFAULT_CONFIG;
