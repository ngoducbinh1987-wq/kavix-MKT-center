/* KMC V3 — kiểm thử trên Postgres thật. Nhà cung cấp AI và Paperclip là máy chủ giả trong test (không gọi ra ngoài). */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { z } from "zod";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, fakeServer, approveBudget, drain, type FakeServer } from "./helpers";
import { POSITIONS, positionOf } from "@/v3/positions";
import { SKILLS, BY_PURPOSE, skillsFor } from "@/v3/skills";
import { V3_ON, v3Config } from "@/v3/config";
import { buildSystem, generateStructured, learnedOutputCap, type AgentConfigRow } from "@/core/ai/gateway";
import { estimateTokens } from "@/core/ai/context";
import { AGENT_SEEDS } from "@/agents/configs";
import { assertWorthSpending } from "@/v3/value";
import { nextBudgetDay, runOnceFor, runOnce, fireSchedules } from "@/worker/runner";
import { tick } from "@/worker/tick";
import { currentPlanner } from "@/v3/orchestrator";
import { handleHeartbeat, openFromIssue, parseMarker, syncIssues, reportCosts, agentIdsFromEnv, ensureAgentLinks, type PaperclipApi } from "@/v3/paperclip";
import { POST_ACTIONS, GET_ACTIONS, classifyNews, auditPage, newLines, pageText, decideByRegistry, engineLimitMin } from "@/v3/automation";
import { bearerOk } from "@/v3/auth";
import { remember, recall } from "@/v3/memory";
import { packFromMemory } from "@/agents/article_research";
import { ceoView, unitCosts, weeklyKpi } from "@/v3/ceo";
import { ensureGoals } from "@/core/engine/goals";
import { runEngine } from "@/core/engine/engine";
import { createWorkflowRun } from "@/core/workflows";
import { requestApproval } from "@/core/approvals";
import { a01SweepEscalations, escalateStuckTask } from "@/core/escalation";
import { rulePlan, v3Upgrade } from "@/agents/research_director";
import { runQaRules } from "@/core/qa/rules";
import { checkSignal, saveSignals } from "@/agents/market_scan";
import { unsupportedDeliverable } from "@/core/ceo-assignments";
import { outcomeOf, renderAnswer } from "@/agents/ceo_answer";

let org: string;
const db = <T,>(f: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId: org, actor: "system:test", role: "kmc_worker" }, f);
const setV3 = (v: Record<string, unknown> | null) => db((c) => c.query(
  "insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'v3',$2,'approved','test') on conflict (org_id, key) do update set value = excluded.value, updated_at = now()", [org, JSON.stringify(v ?? { enabled: false })]));
const set = (key: string, value: unknown) => db((c) => c.query(
  "insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,$2,$3,'approved','test') on conflict (org_id, key) do update set value = excluded.value", [org, key, JSON.stringify(value)]));
const P = POST_ACTIONS, ex = (() => { let n = 0; return () => `x${++n}`; })();

beforeAll(async () => {
  org = await resetDb();
  await makeUser(org, "ceo@v3.test", "ceo");
  await set("dealer_targets", { primary: ["Hà Nội", "Ninh Bình", "Phú Thọ", "Bắc Ninh", "Thái Nguyên"], secondary: [] });
  await approveBudget(org, 2_000_000);
});
afterAll(async () => { await closePool(); });
beforeEach(async () => { await setV3({ ...V3_ON }); });

describe("7 vị trí — giữ nguyên 11 mã cũ", () => {
  it("mỗi mã cũ thuộc đúng một vị trí; DB khớp code; tổng hạn mức = 2.000.000 đ", async () => {
    const all = POSITIONS.flatMap((p) => p.agents).sort();
    expect(all).toEqual(AGENT_SEEDS.map((a) => a.agent_id).sort());
    const rows = await q<{ position_id: string; agent_id: string }>(org, "select position_id, agent_id from kmc.position_members order by 2");
    expect(rows.length).toBe(11);
    for (const r of rows) expect(positionOf(r.agent_id)?.id).toBe(r.position_id);
    expect(Number((await q<{ v: string }>(org, "select sum(month_cap_vnd) v from kmc.positions"))[0].v)).toBe(2_000_000);
    // A12 (V4), A13/A14 (V4.3 Creative Studio) là chức danh mới, không thuộc 7 vị trí V3.
    expect((await q(org, "select 1 from kmc.agent_configs where is_current and agent_id not in ('A12','A13','A14')")).length).toBe(11);
  });
  it("mọi kỹ năng của vị trí đều có thật", () => { for (const p of POSITIONS) for (const s of p.skills) expect(SKILLS.map((x) => x.id)).toContain(s); });
});

describe("Kỹ năng — chỉ nạp đúng bước", () => {
  it("tối đa 2 kỹ năng mỗi lượt gọi và system prompt V3 không dài hơn V2.3", () => {
    const AG: Record<string, string> = { market_scan: "A02", prospect_discover: "A07", consult_plan: "A09", article_research: "A02", content_draft: "A04", content_revision: "A04", tech_answer: "A11", director_plan: "A01", ceo_answer: "A01", chat_reply: "A01", qa_review: "A10", registry_lookup: "A07" };
    for (const p of Object.keys(BY_PURPOSE)) expect(skillsFor(p).length).toBeLessThanOrEqual(2);
    let v2 = 0, v3 = 0;
    for (const [p, a] of Object.entries(AG)) {
      const cfg = AGENT_SEEDS.find((x) => x.agent_id === a)!;
      v2 += estimateTokens(buildSystem(cfg, p, false)); v3 += estimateTokens(buildSystem(cfg, p, true));
    }
    expect(v3).toBeLessThan(v2);
  });
  it("tắt V3 → system prompt y hệt V2.3", () => {
    const cfg = AGENT_SEEDS.find((x) => x.agent_id === "A04")!;
    expect(buildSystem(cfg, "content_draft", false)).toContain("CHUYÊN MÔN BIÊN TẬP KỸ THUẬT");
    expect(buildSystem(cfg, "content_draft", true)).toContain("KỸ NĂNG VIẾT KỸ THUẬT");
    expect(buildSystem(cfg, "content_draft", true)).toContain("QUY TẮC AN TOÀN");
  });
  it("thiếu cấu hình v3 → mọi thứ tắt", async () => { await setV3(null); expect(await db((c) => v3Config(c))).toMatchObject({ enabled: false, skills: false, orchestrator: "kmc", json_repair: false }); });
});

describe("Cổng chi tiêu", () => {
  it("việc tự đánh giá bị chặn khi vượt trần tháng; việc kinh doanh không bị ảnh hưởng", async () => {
    await db((c) => c.query("insert into kmc.llm_calls (org_id, agent_id, purpose, provider, model, tier, mode, request_hash, cost_vnd) values ($1,'A10','judge','anthropic','m','strong','real','h',59900)", [org]));
    const cfg = { ...V3_ON };
    await expect(db((c) => assertWorthSpending(c, cfg, "A10", "judge", null, 500))).rejects.toThrow(/tự đánh giá/);
    await expect(db((c) => assertWorthSpending(c, cfg, "A07", "prospect_discover", null, 500))).resolves.toBeUndefined();
  });
  it("vị trí hết hạn mức tháng → chặn đúng vị trí đó", async () => {
    await db((c) => c.query("update kmc.positions set month_cap_vnd = 100 where id = 'P5'"));
    await expect(db((c) => assertWorthSpending(c, { ...V3_ON }, "A06", "social_repurpose", null, 200))).rejects.toThrow(/BUDGET_EXCEEDED:ai:position:P5/);
    await expect(db((c) => assertWorthSpending(c, { ...V3_ON }, "A04", "content_draft", null, 200))).resolves.toBeUndefined();
    await db((c) => c.query("update kmc.positions set month_cap_vnd = 150000 where id = 'P5'"));
  });
});

describe("Sửa JSON bằng model rẻ", () => {
  let llm: FakeServer; const models: string[] = [], caps: number[] = []; let bad = 1;
  const S = z.object({ title: z.string(), points: z.array(z.object({ t: z.string() })) });
  const cfg = async () => ({ ...(await q(org, "select * from kmc.agent_configs where agent_id = 'A04' and is_current"))[0], start_tier: "strong", max_tier: "strong", max_escalations: 0 }) as unknown as AgentConfigRow;
  beforeAll(async () => {
    llm = await fakeServer((_r, body, res) => {
      const b = JSON.parse(body); models.push(b.model); caps.push(b.max_tokens);
      const good = { title: "Đúng", points: [{ t: "a" }] };
      const input = models.length <= bad ? { title: "Đúng", points: { khong_phai_mang: true } } : good;
      res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "m", content: [{ type: "tool_use", name: "x", input }], usage: { input_tokens: 1000, output_tokens: 500 } }));
    });
    process.env.ANTHROPIC_API_KEY = "test-key"; process.env.ANTHROPIC_API_BASE = llm.url; process.env.AI_MODE = "real";
    for (const [m, i, o] of [["cheap-m", 0.1, 0.5], ["strong-m", 2, 10]] as const) await db((c) => c.query("insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, source_ref, verified_by) values ($1,'anthropic',$2,$3,$4,26500,'test','test')", [org, m, i, o]));
    for (const t of ["cheap", "strong"]) await db((c) => c.query("insert into kmc.model_routes (org_id, tier, provider, model, enabled, updated_by) values ($1,$2,'anthropic',$3,true,'test') on conflict (org_id, tier) do update set model = excluded.model, provider = 'anthropic', enabled = true", [org, t, `${t}-m`]));
  });
  afterAll(async () => { await llm.close(); delete process.env.ANTHROPIC_API_KEY; delete process.env.AI_MODE; delete process.env.ANTHROPIC_API_BASE; });

  it("bật V3: 1 lượt mạnh lỗi + 1 lượt rẻ sửa được → có kết quả, tiền sửa nhỏ hơn 10% tiền gọi lại", async () => {
    models.length = 0; bad = 1;
    const r = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 50_000, config: await cfg(), instructions: "repair-1", schema: S, toolName: "content_draft", noCache: true });
    expect(r.mode).toBe("real"); expect(models).toEqual(["strong-m", "cheap-m"]);
    const c = await q<{ model: string; cost: number; error_code: string | null }>(org, "select model, cost_vnd::float cost, error_code from kmc.llm_calls where purpose = 'content_draft' order by created_at");
    expect(c[0].error_code).toMatch(/SCHEMA_INVALID/); expect(c[1].error_code).toBeNull(); expect(c[1].cost).toBeLessThan(c[0].cost * 0.1);
  });
  it("sửa không được → báo lỗi như cũ, không lặp vô hạn", async () => {
    models.length = 0; bad = 9;
    await expect(generateStructured({ orgId: org, taskId: null, maxCostVnd: 50_000, config: await cfg(), instructions: "repair-2", schema: S, toolName: "content_draft", noCache: true })).rejects.toThrow();
    expect(models.length).toBe(2);
  });
  it("trần token tự học đi vào lượt gọi thật; vượt hạn mức chi phí của việc hoặc tắt V3 thì dùng trần gốc", async () => {
    bad = 0; const base = { ...(await cfg()), max_tokens: 1500 } as AgentConfigRow;
    const call = (maxCostVnd: number) => { models.length = 0; caps.length = 0; return generateStructured({ orgId: org, taskId: null, maxCostVnd, config: base, instructions: "tran-hoc", schema: S, toolName: "buoc_tran_hoc", noCache: true }); };
    await call(50_000); expect(caps).toEqual([1500]);
    await db((c) => c.query("insert into kmc.llm_calls (org_id, agent_id, purpose, provider, model, tier, mode, request_hash, output_tokens, error_code) values ($1,'A04','buoc_tran_hoc','anthropic','strong-m','strong','real','h',5000,'OUTPUT_TRUNCATED')", [org]));
    await call(50_000); expect(caps).toEqual([9000]);
    await call(1_000); expect(caps).toEqual([1500]);
    await setV3(null); await call(50_000); expect(caps).toEqual([1500]);
  });
  it("tắt V3 → không gọi sửa", async () => {
    await setV3(null); models.length = 0; bad = 9;
    await expect(generateStructured({ orgId: org, taskId: null, maxCostVnd: 50_000, config: await cfg(), instructions: "repair-3", schema: S, toolName: "content_draft", noCache: true })).rejects.toThrow();
    expect(models).toEqual(["strong-m"]);
  });
});

describe("Hết hạn mức ngày (lỗi thật production 07/12)", () => {
  it("mốc chạy lại luôn sau 0 giờ Việt Nam", () => {
    expect(nextBudgetDay(new Date("2026-12-07T15:38:00Z"), 0).toISOString()).toBe("2026-12-07T17:02:00.000Z"); // 22:38 → 00:02 ngày 08
    expect(nextBudgetDay(new Date("2026-12-07T17:30:00Z"), 0).toISOString()).toBe("2026-12-08T17:02:00.000Z"); // 00:30 ngày 08 → 00:02 ngày 09
  });
  it("việc kẹt vì hạn mức ngày từ bản cũ → tự xếp lại, đóng yêu cầu CEO, không báo lặp", async () => {
    const run = await db((c) => createWorkflowRun(c, { orgId: org, workflowId: "W21", params: {}, createdBy: "test", runKey: "daycap" }));
    const id = run.rootId;
    await db((c) => c.query("update kmc.tasks set status = 'blocked', last_error = 'BUDGET_EXCEEDED: BUDGET_EXCEEDED:ai:day' where id = $1", [id]));
    await db((c) => requestApproval(c, { orgId: org, actionType: "escalation", targetType: "task", targetId: id, hash: "h".repeat(64), scope: { status: "blocked", summary: "Bị chặn (BUDGET_EXCEEDED): BUDGET_EXCEEDED:ai:day" }, summary: "Vướng mắc", requestedByAgent: "A07", ttlHours: 168 }));
    await a01SweepEscalations(org); await a01SweepEscalations(org);
    const t = (await q<{ status: string; next_run_at: Date }>(org, "select status, next_run_at from kmc.tasks where id = $1", [id]))[0];
    expect(t.status).toBe("queued"); expect(new Date(t.next_run_at).getTime()).toBeGreaterThan(Date.now());
    expect((await q(org, "select 1 from kmc.approvals where target_id = $1 and status = 'pending'", [id])).length).toBe(0);
    expect((await q(org, "select 1 from kmc.a01_decisions where task_id = $1", [id])).length).toBe(1);
  });
  it("hạn mức THÁNG vẫn lên CEO, nhưng quét 5 lần chỉ ghi 1 quyết định", async () => {
    const run = await db((c) => createWorkflowRun(c, { orgId: org, workflowId: "W21", params: {}, createdBy: "test", runKey: "monthcap" }));
    const t = { id: run.rootId, root_id: run.rootId, org_id: org, title: "x", agent_id: "A07", workflow_id: "W21" };
    const ap = await db((c) => escalateStuckTask(c, t, "blocked", { summary: "Bị chặn (BUDGET_EXCEEDED): BUDGET_EXCEEDED:ai:month", proposed_actions: [], missing_inputs: [] }));
    expect(ap).toBeTruthy();
    for (let i = 0; i < 5; i++) await a01SweepEscalations(org);
    expect((await q(org, "select 1 from kmc.a01_decisions where task_id = $1 and action = 'escalate_ceo'", [run.rootId])).length).toBe(1);
  });
});

describe("Một bộ điều phối duy nhất", () => {
  const AG = "11111111-1111-4111-8111-111111111111";
  const api = (issue: Partial<{ title: string; description: string }> = {}) => {
    const log: { patch: unknown[]; cost: unknown[] } = { patch: [], cost: [] };
    const a: PaperclipApi = { getIssue: async (id) => ({ id, title: issue.title ?? "x", description: issue.description ?? null, status: "todo" }), updateIssue: async (id, p) => { log.patch.push({ id, ...p }); }, reportCost: async (_c, e) => { log.cost.push(e); } };
    return { a, log };
  };
  beforeAll(async () => { await db((c) => c.query("insert into kmc.external_links (org_id, system, kind, external_id, local_ref, meta) values ($1,'paperclip','agent',$2,'P3','{\"company_id\":\"c1\"}') on conflict do nothing", [org, AG])); });

  it("KMC đang điều phối → nhịp Paperclip bị bỏ qua", async () => {
    expect(await currentPlanner(org)).toBe("kmc");
    expect(await handleHeartbeat(org, { agentId: AG, runId: "r-kmc" }, { api: null })).toMatchObject({ status: "ignored" });
  });
  it("Paperclip điều phối → tick KMC không lập lịch, không chạy engine; im lặng quá lâu → KMC lập lịch lại", async () => {
    await setV3({ ...V3_ON, orchestrator: "paperclip" });
    expect(await currentPlanner(org)).toBe("paperclip");
    const before = (await q(org, "select 1 from kmc.engine_runs")).length;
    const r = await tick({ windowMs: 1, maxTasks: 0 });
    expect(r.engine).toBe(0); expect(r.schedules).toBe(0);
    expect((await q(org, "select 1 from kmc.engine_runs")).length).toBe(before);
    expect(await currentPlanner(org, new Date(Date.now() + 14 * 3600_000))).toBe("kmc_fallback");
  });
  it("khoảng trống bình thường của lịch Paperclip (2 giờ, ban đêm) KHÔNG làm KMC lập lịch chồng; lỡ hẹn thật mới thay", async () => {
    await setV3({ ...V3_ON, orchestrator: "paperclip" });
    await q(org, "update kmc.org_settings set updated_at = '2026-11-01' where key = 'v3'");
    const beat = async (t: string) => { await q(org, "update kmc.orchestrator_heartbeats set status = 'ignored'"); await q(org, "insert into kmc.orchestrator_heartbeats (org_id, run_id, position_id, status, started_at) values ($1,$2,'P1','done',$3)", [org, `b-${t}`, t]); };
    const at = (t: string) => currentPlanner(org, new Date(`${t}+07:00`));
    await beat("2026-12-08T10:13:00+07:00");
    for (const t of ["2026-12-08T11:44:00", "2026-12-08T12:04:00", "2026-12-08T13:30:00"]) expect(await at(t)).toBe("paperclip");
    expect(await at("2026-12-08T13:36:00")).toBe("kmc_fallback"); // lỡ hẹn 12:05 quá 90 phút
    await beat("2026-12-08T22:05:10+07:00");
    for (const t of ["2026-12-09T01:00:00", "2026-12-09T06:00:00", "2026-12-09T07:30:00"]) expect(await at(t)).toBe("paperclip");
    expect(await at("2026-12-09T07:36:00")).toBe("kmc_fallback"); // lỡ hẹn 06:05 sáng
    await q(org, "update kmc.orchestrator_heartbeats set status = 'ignored'");
  });
  it("lịch đã do Paperclip chạy thì KMC không bắn lại; lịch sau nhịp cuối thì KMC bắn bù", async () => {
    await q(org, "update kmc.orchestrator_heartbeats set status = 'ignored'"); await q(org, "update kmc.schedules set enabled = false");
    await q(org, "insert into kmc.schedules (org_id, name, cron, workflow_id, params, enabled, created_at) values ($1,'thu-trung','13 10 * * *','W21','{}',true,'2026-11-01')", [org]);
    await q(org, "insert into kmc.orchestrator_heartbeats (org_id, run_id, position_id, status, started_at) values ($1,'b-x','P3','done','2026-12-08T10:13:05+07:00')", [org]);
    expect(await fireSchedules(new Date("2026-12-08T11:44:00+07:00"))).toBe(0);
    await q(org, "update kmc.orchestrator_heartbeats set started_at = '2026-12-08T08:05:00+07:00' where run_id = 'b-x'");
    expect(await fireSchedules(new Date("2026-12-08T11:44:00+07:00"))).toBe(1);
    await q(org, "update kmc.orchestrator_heartbeats set status = 'ignored'"); await q(org, "update kmc.schedules set enabled = false where name = 'thu-trung'");
  });
  it("14/12: Paperclip giữ nhịp → KMC chỉ bắn lịch _kmc_owned (bài web thứ Ba/Sáu), không tính nhịp Paperclip, không đưa khóa vào tham số", async () => {
    await q(org, "update kmc.schedules set enabled = false");
    await q(org, "insert into kmc.schedules (org_id, name, cron, workflow_id, params, enabled, created_at) values ($1,'pc-lo','13 9 * * *','W21','{}',true,'2026-11-01'), ($1,'web-tu-giu','0 8 * * 2,5','W03','{\"_kmc_owned\":true}',true,'2026-11-01')", [org]);
    await q(org, "insert into kmc.orchestrator_heartbeats (org_id, run_id, position_id, status, started_at) values ($1,'b-own','P1','done','2026-12-15T09:00:00+07:00')", [org]);
    // Thứ Ba 15/12 09:50: cả hai lịch đã đến giờ, nhưng chế độ Paperclip chỉ bắn lịch tự giữ, kể cả khi Paperclip vừa chạy sau giờ đó
    expect(await fireSchedules(new Date("2026-12-15T09:50:00+07:00"), { onlyKmcOwned: true })).toBe(1);
    expect(await fireSchedules(new Date("2026-12-15T10:20:00+07:00"), { onlyKmcOwned: true })).toBe(0);
    const run = await q<{ params: Record<string, unknown> }>(org, "select input_json as params from kmc.tasks where title = 'web-tu-giu' or (workflow_id = 'W03' and created_by = 'system:schedule:web-tu-giu') order by created_at limit 1");
    expect(run.length).toBe(1);
    expect(run[0].params).not.toHaveProperty("_kmc_owned");
    await q(org, "update kmc.orchestrator_heartbeats set status = 'ignored' where run_id = 'b-own'"); await q(org, "update kmc.schedules set enabled = false where name in ('pc-lo','web-tu-giu')");
  });
  it("cùng runId gọi 2 lần → chỉ xử lý 1 lần; nhân sự lạ → bỏ qua", async () => {
    await setV3({ ...V3_ON, orchestrator: "paperclip" });
    const one = await handleHeartbeat(org, { agentId: AG, runId: "r-1" }, { api: null, maxTasks: 0 });
    expect(one.status).toBe("done");
    expect((await handleHeartbeat(org, { agentId: AG, runId: "r-1" }, { api: null, maxTasks: 0 })).status).toBe("duplicate");
    expect((await handleHeartbeat(org, { agentId: "khong-co", runId: "r-2" }, { api: null })).status).toBe("ignored");
  });
  it("nối hệ thống thật: mã nhân sự lấy từ PAPERCLIP_AGENT_IDS (không có khóa); dữ liệu bẩn bị loại; ghi lại không tạo dòng mới", async () => {
    const P2 = "22222222-2222-4222-8222-222222222222";
    expect(agentIdsFromEnv("không phải JSON").agents).toEqual([]);
    expect(agentIdsFromEnv(JSON.stringify({ company_id: "c 1;drop", agents: { P2, P9: "x", P1: 5, P3: "a'b" } }))).toEqual({ companyId: null, agents: [["P2", P2]] });
    const raw = JSON.stringify({ company_id: "c2", agents: { P2 } });
    expect(await ensureAgentLinks(org, raw)).toBe(1);
    expect(await ensureAgentLinks(org, raw)).toBe(0);
    expect(await q(org, "select local_ref, meta->>'company_id' c from kmc.external_links where external_id = $1", [P2])).toEqual([{ local_ref: "P2", c: "c2" }]);
    await setV3({ ...V3_ON, orchestrator: "paperclip" });
    const P5 = "55555555-5555-4555-8555-555555555555";
    const prev = process.env.PAPERCLIP_AGENT_IDS;
    process.env.PAPERCLIP_AGENT_IDS = JSON.stringify({ company_id: "c2", agents: { P5 } });
    try { expect(await handleHeartbeat(org, { agentId: P5, runId: "r-env" }, { api: null, maxTasks: 0 })).toMatchObject({ status: "done", position: "P5" }); }
    finally { if (prev === undefined) delete process.env.PAPERCLIP_AGENT_IDS; else process.env.PAPERCLIP_AGENT_IDS = prev; }
  });
  it("phiếu chỉ mở quy trình trong quyền vị trí, đúng một lần; phiếu tự do → CMO phân rã (W10)", async () => {
    expect(parseMarker('Tìm [kmc:W15 {"province":"Hà Nội","category":"nha_thau_pccc"}]')).toEqual({ workflow: "W15", params: { province: "Hà Nội", category: "nha_thau_pccc" } });
    expect(parseMarker("[kmc:W99 {hỏng}]")).toBeNull();
    const P3 = POSITIONS.find((p) => p.id === "P3")!;
    await db(async (c) => {
      const a = await openFromIssue(c, org, P3, { id: "i-1", title: "[kmc:W15]", description: null, status: "todo" });
      const b = await openFromIssue(c, org, P3, { id: "i-1", title: "[kmc:W15]", description: null, status: "todo" });
      expect(a.opened).toBe(b.opened);
      expect((await openFromIssue(c, org, P3, { id: "i-2", title: "[kmc:W03]", description: null, status: "todo" })).opened).toBeNull();
      const w = await openFromIssue(c, org, POSITIONS[0], { id: "i-3", title: "Tăng lead nhà thầu PCCC Bắc Ninh", description: null, status: "todo" });
      expect((await c.query("select workflow_id from kmc.tasks where id = $1", [w.opened])).rows[0].workflow_id).toBe("W10");
    });
  });
  it("kết quả + chi phí thật báo về phiếu đúng một lần", async () => {
    const P3 = POSITIONS.find((p) => p.id === "P3")!;
    const { a, log } = api();
    await db((c) => c.query("update kmc.tasks set status = 'running' where root_id = (select local_ref::uuid from kmc.external_links where external_id = 'i-1')"));
    await db((c) => c.query("update kmc.tasks set status = 'succeeded', output_json = '{\"summary\":\"Tìm 8 doanh nghiệp\"}' where root_id = (select local_ref::uuid from kmc.external_links where external_id = 'i-1')"));
    expect(await syncIssues(org, P3, a, "r")).toBe(1); expect(await syncIssues(org, P3, a, "r")).toBe(0);
    expect(log.patch[0]).toMatchObject({ id: "i-1", status: "done" });
    await db((c) => c.query("insert into kmc.llm_calls (org_id, agent_id, purpose, provider, model, tier, mode, request_hash, cost_vnd, input_tokens, output_tokens) values ($1,'A07','prospect_discover','anthropic','cheap-m','cheap','real','h9',1325,10,10)", [org]));
    expect(await reportCosts(org, P3, "c1", AG, a, "r")).toBe(5); // 1.325 đ / 26.500 = 0,05 USD = 5 cent
    expect(await reportCosts(org, P3, "c1", AG, a, "r")).toBe(0);
  });
  it("hai bộ chạy song song trên cùng hàng đợi → mỗi việc chạy đúng một lần", async () => {
    await db((c) => c.query("update kmc.tasks set status = 'cancelled' where status = 'queued'"));
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push((await db((c) => createWorkflowRun(c, { orgId: org, workflowId: "W13", params: { i }, createdBy: "test", runKey: `par:${i}` }))).rootId);
    await Promise.all([...Array(4)].map(async () => { for (;;) if (!(await runOnceFor(["A01"]))) break; }).concat([...Array(4)].map(async () => { for (;;) if (!(await runOnce())) break; })));
    const runs = await q<{ task_id: string; n: number }>(org, "select task_id, count(*)::int n from kmc.agent_runs where task_id = any($1) group by 1", [ids]);
    expect(runs.length).toBe(12); expect(runs.every((r) => r.n === 1)).toBe(true);
  });
});

describe("Cửa n8n", () => {
  it("mã bí mật: thiếu, ngắn hoặc sai → đóng cửa", () => {
    const t = "x".repeat(40);
    expect(bearerOk(`Bearer ${t}`, t)).toBe(true); expect(bearerOk(`Bearer ${t}y`, t)).toBe(false); expect(bearerOk(`Bearer ${t}`, undefined)).toBe(false); expect(bearerOk("Bearer ngan", "ngan")).toBe(false); expect(bearerOk(null, t)).toBe(false);
  });
  const company = (n: number, o: Record<string, unknown> = {}) => ({ legal_name: `Công ty TNHH PCCC Số ${n} Thăng Long`, province: "Hà Nội", category: "nha_thau_pccc", tax_code: `01000000${10 + n}`, source_url: `https://danhba.example.vn/${n}`, ...o });
  it("nhập doanh nghiệp: có nguồn thì nhận, không nguồn thì loại, gửi lại không nhân đôi", async () => {
    const e = ex();
    const body = { workflow: "N07", execution_id: e, companies: [company(1), company(2), company(3, { source_url: "" })] };
    expect(await db((c) => P.companies(c, org, body))).toMatchObject({ created: 2, rejected: 1 });
    expect(await db((c) => P.companies(c, org, body))).toMatchObject({ duplicate: true });
    expect(await db((c) => P.companies(c, org, { ...body, execution_id: ex() }))).toMatchObject({ created: 0 });
  });
  it("xác minh MST: đúng tên mới xác minh, sai tên gắn cờ, không liên hệ ai", async () => {
    const qd = (await db((c) => GET_ACTIONS["verify-queue"](c, org))) as { companies: { id: string; tax_code: string }[] };
    expect(qd.companies.length).toBeGreaterThanOrEqual(2);
    const [a, b] = qd.companies;
    const nm = (await q<{ legal_name: string }>(org, "select legal_name from kmc.companies where id = $1", [a.id]))[0].legal_name;
    const r = await db((c) => P.verifications(c, org, { workflow: "N03", execution_id: ex(), results: [{ company_id: a.id, tax_code: a.tax_code, name: nm.toUpperCase(), url: "https://api.vietqr.io/v2/business/1" }, { company_id: b.id, tax_code: b.tax_code, name: "CÔNG TY CỔ PHẦN BÁNH KẸO HẢI HÀ", url: "https://api.vietqr.io/v2/business/2" }] }));
    expect(r).toMatchObject({ verified: 1, flagged: 1 });
    expect((await q(org, "select 1 from kmc.companies where verify_method = 'registry_api' and not outreach_approved")).length).toBe(1);
    expect(decideByRegistry({ id: "1", legal_name: "A", tax_code: null }, { tax_code: "0100000011", name: "A", url: "https://x.vn" }).verified).toBe(false);
  });
  it("trang đối thủ: lần đầu lưu mốc, đổi thật mới báo, đổi ngày giờ/lượt xem không báo", async () => {
    const id = (await db((c) => c.query("insert into kmc.watched_pages (org_id, url, label, kind, created_by) values ($1,'https://doithu.example.vn/','Hãng X','competitor','t') returning id", [org]))).rows[0].id as string;
    const send = (html: string, status = 200) => db((c) => P.pages(c, org, { workflow: "N02", execution_id: ex(), pages: [{ id, status, html }] }));
    const base = "<p>Cáp chống cháy dòng tiêu chuẩn cho công trình dân dụng</p><p>Cập nhật 07/12/2026 10:20 có 15 lượt xem trang này</p>";
    expect(await send(base)).toMatchObject({ changed: 0 });
    expect(await send(base.replace("07/12/2026 10:20 có 15", "08/12/2026 11:30 có 99"))).toMatchObject({ changed: 0 });
    expect(await send(base + "<p>Ra mắt dòng cáp chống cháy mới cho hệ thống báo cháy, áp dụng chính sách đại lý từ tháng 01/2027</p>")).toMatchObject({ changed: 1 });
    expect(await send("", 503)).toMatchObject({ failed: 1 });
    expect((await q<{ kind: string }>(org, "select kind from kmc.market_signals where source_url = 'https://doithu.example.vn/'")).length).toBe(1);
  });
  it("tin RSS: đúng tỉnh + đúng loại mới thành cơ hội; gửi lại không trùng", async () => {
    const P5 = ["Hà Nội", "Ninh Bình", "Phú Thọ", "Bắc Ninh", "Thái Nguyên"];
    expect(classifyNews("Bắc Ninh khởi công nhà máy linh kiện điện tử 50 ha", "", P5)).toMatchObject({ kind: "project", province: "Bắc Ninh" });
    expect(classifyNews("Mời thầu gói thầu hệ thống báo cháy trường học tại Phú Thọ", "", P5)).toMatchObject({ kind: "tender", province: "Phú Thọ" });
    expect(classifyNews("Cần Thơ khởi công nhà máy mới", "", P5)).toBeNull();
    expect(classifyNews("Hà Nội khai mạc lễ hội âm nhạc", "", P5)).toBeNull();
    expect(classifyNews("Ban hành quy chuẩn mới về PCCC cho nhà và công trình", "", P5)).toMatchObject({ kind: "regulation" });
    const items = [{ title: "Thái Nguyên khởi công khu công nghiệp 200 ha", link: "https://baothainguyen.vn/a", date: new Date().toUTCString(), summary: "Dự án nhà xưởng cần hệ thống điện và PCCC." }, { title: "Giá vàng hôm nay", link: "https://x.vn/b", date: null, summary: "" }];
    expect(await db((c) => P.news(c, org, { workflow: "N04", execution_id: ex(), items }))).toMatchObject({ fresh: 1, off_topic: 1 });
    expect(await db((c) => P.news(c, org, { workflow: "N04", execution_id: ex(), items }))).toMatchObject({ fresh: 0, dup: 1 });
  });
  it("kiểm tra SEO bằng luật", async () => {
    expect(auditPage("https://kavix.vn/", 404, "")[0]).toMatchObject({ code: "status", level: "cao" });
    const codes = auditPage("https://kavix.vn/x", 200, "<title>Ngắn</title><h1>a</h1><h1>b</h1><meta name='robots' content='noindex'>").map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["noindex", "desc_missing", "h1_many", "canonical", "cta"]));
    expect(newLines(pageText("<p>dòng cũ đủ dài hơn hai mươi lăm ký tự</p>"), pageText("<p>dòng cũ đủ dài hơn hai mươi lăm ký tự</p><p>dòng mới đủ dài hơn hai mươi lăm ký tự</p>"))).toEqual(["dòng mới đủ dài hơn hai mươi lăm ký tự"]);
    expect(await db((c) => P.seo(c, org, { workflow: "N05", execution_id: ex(), pages: [{ url: "https://kavix.vn/", status: 200, html: "<title>x</title>" }] }))).toMatchObject({ pages: 1 });
  });
  it("n8n không mở được quy trình ngoài danh sách và có trần lần/ngày", async () => {
    await expect(db((c) => P.trigger(c, org, { workflow: "N01", execution_id: ex(), kmc_workflow: "W03", key: "abc", params: {} }))).rejects.toThrow(/không được mở/);
    for (let i = 0; i < 2; i++) await db((c) => P.trigger(c, org, { workflow: "N01", execution_id: ex(), kmc_workflow: "W19", key: `k${i}`.padEnd(4, "x"), params: {} }));
    expect(await db((c) => P.trigger(c, org, { workflow: "N01", execution_id: ex(), kmc_workflow: "W19", key: "k9xx", params: {} }))).toMatchObject({ skipped: expect.stringContaining("2 lần") });
    await expect(db((c) => P.companies(c, org, { workflow: "sai", execution_id: "1", companies: [] }))).rejects.toThrow();
  });
  it("workflow lỗi → báo quản trị, 1 lần/ngày", async () => {
    for (let i = 0; i < 3; i++) await db((c) => P.run(c, org, { workflow: "N02", execution_id: ex(), status: "error", error: "ETIMEDOUT" }));
    expect((await q(org, "select 1 from kmc.notifications where kind = 'automation_error'")).length).toBe(1);
    expect(await db((c) => GET_ACTIONS.status(c, org))).toMatchObject({ kill_switch: 0 });
  });
  it("báo cáo thị trường tuần lập bằng SQL, 0 lượt gọi AI, tính vào KPI", async () => {
    const before = (await q(org, "select 1 from kmc.llm_calls")).length;
    await db((c) => P["weekly-report"](c, org, { workflow: "N06", execution_id: ex() }));
    expect((await q(org, "select 1 from kmc.llm_calls")).length).toBe(before);
    expect((await db((c) => weeklyKpi(c))).find((k) => k.key === "market_reports")!.actual).toBe(1);
  });
});

describe("Bộ nhớ dùng chung", () => {
  it("cùng chủ đề dùng lại được, khác chủ đề không lẫn, dữ kiện bị bác không dùng, không nguồn không lưu", async () => {
    const items = [...Array(14)].map((_, i) => ({ fact: `Điện trở vòng của cáp báo cháy cỡ ${i + 1} mm2 là ${i + 2} ohm trên km ở 20 độ`, source_url: `https://nguon${i % 6}.example.org/a`, source_title: `Nguồn ${i % 6}` }));
    expect(await db((c) => remember(c, org, "sụt áp cáp báo cháy 24V", items, "agent:A02", null))).toBe(14);
    expect(await db((c) => remember(c, org, "sụt áp cáp báo cháy 24V", items, "agent:A02", null))).toBe(0);
    expect(await db((c) => remember(c, org, "x", [{ fact: "không có nguồn đâu nhé", source_url: "" }], "agent:A02", null))).toBe(0);
    const got = await db((c) => recall(c, "tính sụt áp cáp báo cháy"));
    expect(got.length).toBe(14); expect(packFromMemory(got)?.sources.length).toBe(6);
    expect((await db((c) => recall(c, "đại lý vật tư điện Phú Thọ"))).length).toBe(0);
    await db((c) => c.query("update kmc.shared_findings set verification = 'rejected'"));
    expect((await db((c) => recall(c, "sụt áp cáp báo cháy"))).length).toBe(0);
  });
});

describe("Mục tiêu tuần và engine", () => {
  it("bật V3 → có đủ 5 KPI tuần; CEO sửa số nào thì giữ số đó; tắt V3 → không sinh thêm", async () => {
    await db((c) => ensureGoals(c, org));
    const g = Object.fromEntries((await q<{ metric: string; target: string }>(org, "select metric, target from kmc.goals where period = 'week'")).map((x) => [x.metric, Number(x.target)]));
    expect(g).toMatchObject({ dealers_sourced: 20, contractors_sourced: 50, opportunities: 10, articles_published: 5, market_reports: 1 });
    await db((c) => c.query("update kmc.goals set target = 33, source = 'ceo' where period = 'week' and metric = 'contractors_sourced'"));
    await db((c) => ensureGoals(c, org));
    expect(Number((await q<{ target: string }>(org, "select target from kmc.goals where period = 'week' and metric = 'contractors_sourced'"))[0].target)).toBe(33);
  });
  it("chậm nhịp → mở đúng quy trình, đúng nhóm khách, không lặp, không gọi AI khi lập kế hoạch", async () => {
    await db((c) => c.query("update kmc.tasks set status = 'cancelled' where status in ('queued','blocked')"));
    const fri = new Date(Date.parse((await q<{ d: string }>(org, "select (date_trunc('week', now() at time zone 'Asia/Ho_Chi_Minh') + interval '4 days 3 hours')::text d"))[0].d.replace(" ", "T") + "Z"));
    const calls = (await q(org, "select 1 from kmc.llm_calls")).length;
    await runEngine(org, { force: true, now: fri });
    const w15 = await q<{ input_json: { category: string; source: string } }>(org, "select input_json from kmc.tasks where workflow_id = 'W15' and created_by = 'agent:A01'");
    expect(w15.length).toBe(2);
    expect(w15.find((x) => x.input_json.source === "engine:dealers_sourced")!.input_json.category).toMatch(/^(npp|dai_ly)/);
    expect(w15.find((x) => x.input_json.source === "engine:contractors_sourced")!.input_json.category).toMatch(/^nha_thau/);
    await runEngine(org, { force: true, now: fri });
    expect((await q(org, "select 1 from kmc.tasks where workflow_id = 'W15' and created_by = 'agent:A01'")).length).toBe(2);
    expect((await q(org, "select 1 from kmc.llm_calls")).length).toBe(calls);
  });
  it("màn hình CEO đủ 7 câu trả lời; chưa có đơn thì doanh thu = N/A, không phải 0", async () => {
    const v = await db((c) => ceoView(c));
    expect(v.results.find((r) => r.unit === "vnd")!.value).toBeNull();
    expect(v.team.length).toBe(7); expect(v.kpi.length).toBe(5);
    const u = await db((c) => unitCosts(c));
    expect(u.per_qualified_lead).toBeNull(); expect(Math.round(u.productive + u.waste + u.evals)).toBe(Math.round(u.total));
  });
});

describe("CMO phân rã yêu cầu CEO", () => {
  it("tìm nhà thầu → đi tìm web đúng tỉnh + nhóm; nghiên cứu đối thủ → tự tìm nguồn, không hỏi CEO xin URL", () => {
    const tp = ["Hà Nội", "Bắc Ninh"];
    const a = rulePlan("Tìm thêm nhà thầu PCCC ở Bắc Ninh");
    expect(v3Upgrade("Tìm thêm nhà thầu PCCC ở Bắc Ninh", a.workflows, a.clarifications, tp).runs).toEqual([expect.objectContaining({ workflow_id: "W15", params: { province: "Bắc Ninh", category: "nha_thau_pccc" } })]);
    const two = "Tìm nhà thầu PCCC ở Thái Nguyên và nhà phân phối thiết bị điện"; const t2 = rulePlan(two);
    expect(v3Upgrade(two, t2.workflows, [], tp).runs.map((r) => r.params)).toEqual([{ province: "Thái Nguyên", category: "nha_thau_pccc" }, { province: "Thái Nguyên", category: "npp_tinh" }]);
    const b = rulePlan("Phát triển đại lý"); expect(v3Upgrade("Phát triển đại lý", b.workflows, b.clarifications, tp).runs.map((r) => r.params.province)).toEqual(tp);
    const c = rulePlan("Nghiên cứu đối thủ cáp chống cháy"); const r = v3Upgrade("Nghiên cứu đối thủ cáp chống cháy", c.workflows, c.clarifications, tp);
    expect(r.runs.map((x) => x.workflow_id)).toEqual(["W19"]); expect(r.clarifications.join()).not.toMatch(/URL/);
    const d = rulePlan("Phát triển đại lý tại Ninh Bình: https://a.vn"); expect(v3Upgrade("x", d.workflows, [], tp).runs[0].workflow_id).toBe("W02");
  });
});

describe("QA, bảo mật, rollback", () => {
  it("R16 chặn tiêu chuẩn đã bị thay, cho qua khi nói rõ đã thay", () => {
    const base = { title: "Tiêu đề bài viết đủ dài", meta: { cta: "Yêu cầu báo giá" }, claim_ids: [], claims: [], knownUrls: [], allowedHosts: ["kavix.vn"], otherBodies: [] };
    const has = (body: string) => runQaRules({ ...base, body: body.padEnd(400, " nội dung") }).findings.some((f) => f.rule === "R16_WITHDRAWN");
    expect(has("Hồ sơ cần đối chiếu TCVN 5738:2021.")).toBe(true);
    expect(has("TCVN 7568-14:2025 thay thế TCVN 5738:2021.")).toBe(false);
  });
  it("RLS ép buộc trên mọi bảng V3; tổ chức khác không đọc được", async () => {
    const t = ["positions", "position_members", "external_links", "orchestrator_heartbeats", "automation_runs", "watched_pages", "shared_findings"];
    const r = await q<{ relname: string; f: boolean }>(org, "select relname, relrowsecurity and relforcerowsecurity f from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'kmc' and relname = any($1)", [t]);
    expect(r.length).toBe(7); expect(r.every((x) => x.f)).toBe(true);
    const other = await withOrg({ orgId: "00000000-0000-4000-8000-000000000000", actor: "x" }, async (c) => (await c.query("select (select count(*) from kmc.positions) + (select count(*) from kmc.automation_runs) + (select count(*) from kmc.v3_position_performance) n")).rows[0].n);
    expect(Number(other)).toBe(0);
  });
  it("dừng khẩn cấp chặn cả đường nhận việc của V3", async () => {
    await db((c) => createWorkflowRun(c, { orgId: org, workflowId: "W13", params: {}, createdBy: "test", runKey: "ks" }));
    await withOrg(ctxOf(org), (c) => c.query("update kmc.control_flags set active = true, set_by = 'user:test' where scope = 'all'"));
    expect(await runOnceFor(["A01"])).toBeNull();
    await withOrg(ctxOf(org), (c) => c.query("update kmc.control_flags set active = false, set_by = 'user:test' where scope = 'all'"));
    await drain();
  });
  it("0030 lùi rồi tiến lại được; dữ liệu nghiệp vụ V2.3 còn nguyên", async () => {
    const count = async () => (await q<{ a: string; b: string; c: string }>(org, "select (select count(*) from kmc.companies) a, (select count(*) from kmc.tasks) b, (select count(*) from kmc.llm_calls) c"))[0];
    const before = await count();
    await closePool();
    const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
    await c.query("create schema if not exists kmc_meta; create table if not exists kmc_meta.migrations (name text primary key, sha256 text not null, applied_at timestamptz default now())");
    await c.query(readFileSync("db/rollback/0030_down.sql", "utf8"));
    await c.query(readFileSync("db/migrations/0030_v3_foundation.sql", "utf8"));
    await c.end();
    expect(await count()).toEqual(before);
    expect((await q(org, "select 1 from kmc.position_members")).length).toBe(11);
  });
});

describe("Sửa lỗi nêu trong hồ sơ đánh giá 08/12/2026", () => {
  it("L3 — trần token tự học: từng bị cắt cụt thì nới ngay từ đầu; tắt V3 hoặc chưa có lịch sử thì giữ trần cũ", async () => {
    const add = (purpose: string, out: number, err: string | null, model = "m-hoc") => db((c) => c.query("insert into kmc.llm_calls (org_id, agent_id, purpose, provider, model, tier, mode, request_hash, output_tokens, error_code) values ($1,'A07',$2,'anthropic',$3,'cheap','real','h',$4,$5)", [org, purpose, model, out, err]));
    expect(await db((c) => learnedOutputCap(c, "hoc_moi", "m-hoc"))).toBe(0);
    await add("hoc_moi", 1000, null); expect(await db((c) => learnedOutputCap(c, "hoc_moi", "m-hoc"))).toBe(1300);
    await add("hoc_moi", 4000, "OUTPUT_TRUNCATED"); expect(await db((c) => learnedOutputCap(c, "hoc_moi", "m-hoc"))).toBe(7200);
    await add("hoc_moi", 15000, "OUTPUT_TRUNCATED"); expect(await db((c) => learnedOutputCap(c, "hoc_moi", "m-hoc"))).toBe(16000);
    await add("hoc_khac", 900, "SCHEMA_INVALID"); expect(await db((c) => learnedOutputCap(c, "hoc_khac", "m-hoc"))).toBe(0);
    expect(await db((c) => learnedOutputCap(c, "hoc_moi", "model-khac"))).toBe(0);
  });
  it("KPI tuần chỉ đếm doanh nghiệp đã xác minh; hồ sơ mới có link nguồn chỉ hiện bên cạnh", async () => {
    const k0 = await db((c) => weeklyKpi(c)); const d0 = k0.find((x) => x.key === "dealers_sourced")!;
    const mk = async (name: string, verified: boolean) => db(async (c) => {
      const id = (await c.query("insert into kmc.companies (org_id, legal_name, normalized_name, province, category, status, verified_at, created_by) values ($1,$2,$2,'Hà Nội','npp_tinh','new',case when $3 then now() end,'test') returning id", [org, name, verified])).rows[0].id;
      await c.query("insert into kmc.company_evidence (org_id, company_id, source_url, source_name, captured_at, fact, created_by) values ($1,$2,'https://x.vn/a','x',now(),'nguồn','test')", [org, id]);
    });
    await mk("kpi chua xac minh", false); await mk("kpi da xac minh", true);
    const d1 = (await db((c) => weeklyKpi(c))).find((x) => x.key === "dealers_sourced")!;
    expect(d1.actual - d0.actual).toBe(1);
    expect(Number(d1.note!.match(/\d+/)![0]) - Number(d0.note!.match(/\d+/)![0])).toBe(2);
  });
  it("KPI chậm mà còn nhiều hồ sơ chờ → xác minh trước (W21), không đi tìm thêm cùng nhóm", async () => {
    await db((c) => c.query("update kmc.tasks set status = 'cancelled' where status in ('queued','blocked')"));
    await db((c) => c.query("insert into kmc.companies (org_id, legal_name, normalized_name, province, category, status, created_by) select $1, 'cho xac minh '||g, 'cho xac minh '||g, 'Hà Nội', 'nha_thau_pccc', 'new', 'test' from generate_series(1,40) g", [org]));
    await setV3({ ...V3_ON, max_discover_per_day: 9 });
    const n = async (wf: string) => (await q(org, "select 1 from kmc.tasks where workflow_id = $1 and created_by = 'agent:A01' and input_json->>'source' = 'engine:contractors_sourced'", [wf])).length;
    const w15 = await n("W15");
    const sun = new Date(Date.parse((await q<{ d: string }>(org, "select (date_trunc('week', now() at time zone 'Asia/Ho_Chi_Minh') + interval '13 days 3 hours')::text d"))[0].d.replace(" ", "T") + "Z"));
    await runEngine(org, { force: true, now: sun });
    expect(await n("W15")).toBe(w15);
    expect((await q(org, "select 1 from kmc.tasks where workflow_id = 'W21' and created_by = 'agent:A01'")).length).toBeGreaterThan(0);
  });
  it("cơ hội = dự án/gói thầu rõ tỉnh, rõ ngày; tin không ngày hoặc không tỉnh không tính", async () => {
    const opp = async () => (await db((c) => weeklyKpi(c))).find((x) => x.key === "opportunities")!.actual;
    const today = new Date().toISOString().slice(0, 10), b0 = await opp();
    const s = (n: string, p: object) => ({ type: "tender", title: `Gói thầu báo cháy ${n} tại Phú Thọ`, summary: "Hệ thống báo cháy trường học mới", source_url: `https://muasamcong.mpi.gov.vn/${n}`, date: today, province: "Phú Thọ", customer_category: "nha_thau_pccc", action: "Tìm nhà thầu dự thầu", ...p });
    await db((c) => saveSignals(c, org, null, [s("opp-a", {}), s("opp-b", { date: null }), s("opp-c", { title: "Gói thầu báo cháy opp-c", province: "Phú Thọ" })] as never, today));
    expect(await opp() - b0).toBe(1);
  });
  it("L8 — tỉnh phải có trong tin; gói bảo trì không giao việc; quy chuẩn lệch số hiệu hoặc không từ văn bản gốc thì đối chiếu trước", () => {
    const now = new Date("2026-12-08T00:00:00Z");
    const t = (o: object) => checkSignal({ type: "tender", title: "x", summary: "y", source_url: "https://a.vn/1", date: "2026-11-20", province: "Hà Nội", action: "Việc", ...o } as never, now);
    const bv = t({ title: "Mời chào giá Bảo trì, bảo dưỡng Hệ thống PCCC Bệnh viện 71 Trung ương", date: "2026-07-20", source_url: "https://benhvien71tw.vn/a" });
    expect(bv).toMatchObject({ province: null, stale: true, usable: false });
    expect(t({ title: "Gói thầu báo cháy trường học tại Bắc Giang" })).toMatchObject({ province: "Bắc Ninh", usable: true }); // tên cũ → tỉnh mới, sửa tỉnh AI gắn sai
    expect(t({ title: "Gói thầu BMS tòa nhà CMC Hà Nội" })).toMatchObject({ province: "Hà Nội", usable: true, agent: "A09" });
    expect(t({ title: "Gói thầu BMS Hà Nội", date: null }).usable).toBe(false);
    // 4 gói thầu thật trong hệ thống ngày 08/12/2026: đều phải bị loại
    expect(t({ title: "Mời thầu Hệ thống BMS - Điện nhẹ, Dự án CMC tại Hà Nội", summary: "Nguồn đăng cách đây khoảng 492 ngày", date: null })).toMatchObject({ stale: true, usable: false });
    expect(t({ title: "Mời thầu Hệ thống BMS, Dự án CMC tại Hà Nội", date: null, action: "Gói đã cũ; dùng làm mẫu chủ đầu tư" }).stale).toBe(true);
    expect(t({ title: "Mời thầu Gói số 04 tại Hà Nội", summary: "Ban hành ngày 5/10/2026; phát hành hồ sơ từ 9/10/2026 đến trước 15h00 ngày 27/10/2026", date: "2026-10-05" }).stale).toBe(true);
    expect(t({ title: "Chào giá PCCC Bệnh viện 71", summary: "Nguồn không ghi địa chỉ Hà Nội cụ thể trong đoạn trích." }).province).toBeNull();
    expect(t({ title: "Gói thầu báo cháy Hà Nội", summary: "Phát hành từ 01/12/2026 đến trước 9h00 ngày 20/12/2026; thời gian thực hiện hợp đồng 320 ngày" })).toMatchObject({ stale: false, usable: true });
    const r = (o: object) => checkSignal({ type: "regulation", title: "QCVN 10:2025/BCA", summary: "Quy chuẩn PCCC", source_url: "https://moc.gov.vn/a", date: "2026-11-20", action: "A03 viết bài", ...o } as never, now);
    expect(r({})).toMatchObject({ agent: "A03", action: "A03 viết bài" });
    const sai = r({ title: "QCVN 10:2026/BCA về trang bị PCCC", source_url: "https://kth-electric.com/a" });
    expect(sai.agent).toBe("A01"); expect(sai.confidence).toBeLessThanOrEqual(0.3); expect(sai.action).toMatch(/Đối chiếu văn bản gốc/);
    expect(r({ source_url: "https://pccc.vn/a" }).agent).toBe("A01");
  });
  it("L6 — CEO cần catalog/slide/video: không bao giờ ghi 'Hoàn thành'; việc chữ và câu hỏi không bị ảnh hưởng", () => {
    expect(unsupportedDeliverable("phòng marketing chuẩn bị cho tôi bộ catalog hoàn thiện để gửi cho khách hàng")).toBe("catalog");
    expect(unsupportedDeliverable("Làm cho anh video giới thiệu nhà máy")).toBe("video");
    for (const x of ["soạn nội dung catalog cho dòng F120", "catalog hiện tại có lỗi gì không?", "Tìm thêm nhà thầu PCCC ở Bắc Ninh", "kế hoạch tuần này như nào"]) expect(unsupportedDeliverable(x)).toBeNull();
    const a = { tra_loi: "Chưa có catalog để gửi khách anh ạ.", nhan_dinh: [], da_lam: [], chua_dat: [], ke_hoach: [], can_anh_quyet: [] };
    expect(outcomeOf({ ket_qua: "du" }, "catalog")).toBe("none");
    expect(outcomeOf({ ket_qua: "mot_phan" }, null)).toBe("partial"); expect(outcomeOf({}, null)).toBeUndefined();
    expect(renderAnswer(a, "https://x", "none")).toMatch(/^TÌNH TRẠNG: CHƯA CÓ/);
  });
  it("L4 — việc đã xong hoặc đã hủy thì phiếu báo CEO tự đóng, không báo lặp", async () => {
    for (const st of ["succeeded", "cancelled"]) {
      const run = await db((c) => createWorkflowRun(c, { orgId: org, workflowId: "W21", params: {}, createdBy: "test", title: `L4 ${st}`, runKey: `l4:${st}` }));
      await db(async (c) => {
        const t = (await c.query("update kmc.tasks set status = 'blocked', last_error = 'PRICE_COMMIT' where id = $1 returning *", [run.rootId])).rows[0];
        await escalateStuckTask(c, t, "blocked", { summary: "PRICE_COMMIT: cần CEO chốt giá", proposed_actions: [], missing_inputs: [] });
        for (const x of st === "succeeded" ? ["queued", "running", "succeeded"] : [st]) await c.query("update kmc.tasks set status = $2 where id = $1", [run.rootId, x]);
      });
      expect((await q(org, "select 1 from kmc.approvals where target_id = $1 and status = 'pending'", [run.rootId])).length).toBe(1);
      const n0 = (await q(org, "select 1 from kmc.a01_decisions where task_id = $1", [run.rootId])).length;
      await a01SweepEscalations(org); await a01SweepEscalations(org);
      expect((await q(org, "select 1 from kmc.approvals where target_id = $1 and status = 'pending'", [run.rootId])).length).toBe(0);
      expect((await q(org, "select 1 from kmc.a01_decisions where task_id = $1", [run.rootId])).length).toBe(n0);
    }
  });
});

describe("Cảnh báo vòng tự chủ khi Paperclip điều phối", () => {
  const at = (h: number, m: number) => new Date(Date.UTC(2026, 11, 10, h - 7, m));
  it("KMC tự điều phối: 60 phút", () => expect(engineLimitMin(false, at(20, 0))).toBe(60));
  it("đúng nhịp thì không báo; lỡ nhịp quá 30 phút thì báo; ban đêm không báo", () => {
    // 21:00, nhịp 20:05 đã chạy → vòng chạy cách 55 phút < ngưỡng 65
    expect(engineLimitMin(true, at(21, 0))).toBe(65);
    // 21:00, nhịp 20:05 lỡ → vòng gần nhất 18:05 = 175 phút > 65 → báo
    expect(175 > engineLimitMin(true, at(21, 0))).toBe(true);
    // 20:20: nhịp 20:05 mới qua 15 phút → chưa báo dù vòng gần nhất 18:05 (135 phút)
    expect(135 > engineLimitMin(true, at(20, 20))).toBe(false);
    // 03:00 đêm: nhịp gần nhất 22:05 hôm trước (295 phút) → ngưỡng 305, không báo
    expect(engineLimitMin(true, at(3, 0))).toBe(305);
  });
});
