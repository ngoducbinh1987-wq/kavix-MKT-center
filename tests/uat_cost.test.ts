import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { z } from "zod";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, drain, fakeServer, approveBudget, anthropicReply, type FakeServer } from "./helpers";
import { generateStructured, DeferredToBatch, type AgentConfigRow } from "@/core/ai/gateway";
import { processBatches } from "@/core/ai/batch";
import { createWorkflowRun } from "@/core/workflows";
import { decideApproval } from "@/core/approvals";

/** Token & cost optimisation: routing/escalation, result + prompt caching, limits, budget manager (80% alert, campaign cap,
 *  carry-over), Batch API (Anthropic + OpenAI), event-driven re-queue. Providers are local fake servers (not real APIs). */

let org: string, ceo: string, tech: string;
let llm: FakeServer;
let replies: ((body: Record<string, unknown>) => unknown)[] = [];
const seen: Record<string, unknown>[] = [];

const S = z.object({ answer: z.string() });
async function cfg(agent = "A04"): Promise<AgentConfigRow> {
  return (await q(org, "select * from kmc.agent_configs where agent_id = $1 and is_current", [agent]))[0] as unknown as AgentConfigRow;
}
async function newVersion(agent: string, patch: Record<string, unknown>) {
  await withOrg(ctxOf(org), async (c) => {
    const cur = (await c.query("select * from kmc.agent_configs where agent_id = $1 and is_current", [agent])).rows[0];
    const v = { ...cur, ...patch };
    await c.query("update kmc.agent_configs set is_current = false where id = $1", [cur.id]);
    await c.query(
      `insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools, max_tokens, daily_cap_vnd, enabled, created_by,
        start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'test',$16,$17,$18,$19,$20,$21,$22)`,
      [org, agent, cur.version + 1, v.name, v.priority, v.mission, v.system_prompt, v.prompt_version, v.model_tier, v.provider, v.model, v.tools, v.max_tokens, v.daily_cap_vnd, v.enabled,
        v.start_tier, v.max_tier, v.max_input_tokens, v.max_llm_calls, v.max_escalations, v.cache_ttl_hours, v.batch_allowed]);
  });
}

beforeAll(async () => {
  org = await resetDb();
  ceo = await makeUser(org, "ceo@test.vn", "ceo");
  tech = await makeUser(org, "tech@test.vn", "technical");
  llm = await fakeServer((req, body, res) => {
    const b = body ? JSON.parse(body) : {};
    seen.push(b);
    const next = replies.shift();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(next ? next(b) : JSON.parse(anthropicReply({ answer: "ok" }))));
  });
  process.env.ANTHROPIC_API_BASE = llm.url;
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-0000000000000000";
  await approveBudget(org, 100000);
  await newVersion("A04", { start_tier: "cheap" }); // these tests exercise cheap → strong routing (live A04 starts strong)
  await withOrg(ctxOf(org), async (c) => {
    await c.query(`insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, source_ref, verified_by) values
      ($1,'anthropic','fake-cheap',1,5,26000,'test','test'), ($1,'anthropic','fake-strong',3,15,26000,'test','test')`, [org]);
    await c.query(`insert into kmc.model_routes (org_id, tier, provider, model, updated_by) values ($1,'cheap','anthropic','fake-cheap','test'), ($1,'strong','anthropic','fake-strong','test')`, [org]);
  });
});
afterAll(async () => { await llm.close(); delete process.env.ANTHROPIC_API_KEY; await closePool(); });

/** These tests are about the draft step; W03 research is covered by expert.test.ts. */
const skipResearch = async (id: string) => {
  await q(org, "delete from kmc.task_dependencies where depends_on_id = $1", [id]);
  await q(org, "update kmc.tasks set status = 'cancelled' where id = $1", [id]);
};
const reply = (input: unknown, usage: Record<string, number> = { input_tokens: 1000, output_tokens: 200 }) => () => ({ id: "m", content: [{ type: "tool_use", input }], usage });

describe("Routing & escalation (cheap first)", () => {
  it("defaults to the cheap route; escalates once to strong only when the quality check fails", async () => {
    replies = [reply({ answer: "tốt nhất thị trường" }), reply({ answer: "phù hợp công trình" })];
    seen.length = 0;
    const r = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A04"), instructions: "route-1", schema: S, toolName: "t",
      quality: (o) => (/tốt nhất/.test(o.answer) ? ["từ tuyệt đối"] : []) });
    expect(seen.map((b) => b.model)).toEqual(["fake-cheap", "fake-strong"]);
    expect(r.mode).toBe("real");
    if (r.mode === "real") { expect(r.escalated).toBe(true); expect(r.tier).toBe("strong"); expect(r.calls.length).toBe(2); }
    const led = await q<{ tier: string; escalated: boolean }>(org, "select tier, escalated from kmc.llm_calls where purpose = 't' order by created_at");
    expect(led.map((x) => `${x.tier}:${x.escalated}`)).toEqual(["cheap:false", "strong:true"]);
  });
  it("agents limited to the cheap tier never escalate; no cheap route => model is not called at all", async () => {
    replies = [reply({ answer: "tốt nhất" })];
    seen.length = 0;
    const r = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A02"), instructions: "route-2", schema: S, toolName: "t2", quality: () => ["bad"] });
    expect(seen.length).toBe(1);
    if (r.mode === "real") { expect(r.escalated).toBe(false); expect(r.qualityProblems).toEqual(["bad"]); }
    await withOrg(ctxOf(org), (c) => c.query("update kmc.model_routes set enabled = false where tier = 'cheap'"));
    const r2 = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A04"), instructions: "route-3", schema: S, toolName: "t3" });
    expect(r2.mode).toBe("unavailable");
    await withOrg(ctxOf(org), (c) => c.query("update kmc.model_routes set enabled = true where tier = 'cheap'"));
  });
});

describe("Caching", () => {
  it("prompt caching markers only when cache prices are verified; cached tokens billed at the cache rate", async () => {
    replies = [reply({ answer: "a" })];
    seen.length = 0;
    await generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A04"), staticContext: "CLAIM ĐÃ DUYỆT ...", instructions: "pc-1", schema: S, toolName: "pc" });
    expect(JSON.stringify(seen[0])).not.toContain("cache_control");
    await withOrg(ctxOf(org), (c) => c.query("update kmc.model_prices set cache_read_usd_per_mtok = 0.1, cache_write_usd_per_mtok = 1.25 where model = 'fake-cheap'"));
    replies = [reply({ answer: "b" }, { input_tokens: 200, output_tokens: 100, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0 })];
    seen.length = 0;
    const r = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A04"), staticContext: "CLAIM ĐÃ DUYỆT ...", instructions: "pc-2", schema: S, toolName: "pc" });
    expect(JSON.stringify(seen[0])).toContain("cache_control");
    if (r.mode === "real") expect(Math.round(r.costVnd)).toBe(Math.round(((200 * 1 + 100 * 5 + 4000 * 0.1) / 1e6) * 26000));
    const row = (await q<{ cache_read_tokens: number; saved_vnd: string }>(org, "select cache_read_tokens, saved_vnd from kmc.llm_calls where purpose = 'pc' order by created_at desc limit 1"))[0];
    expect(row.cache_read_tokens).toBe(4000);
    expect(Number(row.saved_vnd)).toBeGreaterThan(0);
  });
  it("context is cut to max_input_tokens (untrusted data first); impossible fits are refused before any call", async () => {
    await newVersion("A02", { max_input_tokens: 2600 }); // V2.3: system prompt có thêm kiến thức ngành + chuyên môn vai trò
    replies = [reply({ answer: "c" })];
    seen.length = 0;
    await generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A02"), instructions: "ctx", untrusted: [{ source: "https://x.vn", text: "đoạn văn dài ".repeat(2000) }], schema: S, toolName: "ctx" });
    expect(JSON.stringify(seen[0]).length).toBeLessThan(14000);
    await expect(generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A02"), instructions: "y".repeat(9000), schema: S, toolName: "ctx2" })).rejects.toMatchObject({ code: "CONTEXT_TOO_LARGE" });
  });
});

describe("Token Budget Manager", () => {
  it("80% alert once, block at 100%, campaign cap enforced, caps carry over to a new period", async () => {
    await withOrg(ctxOf(org), (c) => c.query("update kmc.budgets set limit_amount = 10000, spent = 8000, reserved = 0 where scope = 'ai:month'"));
    replies = [reply({ answer: "d" }, { input_tokens: 100, output_tokens: 10 })];
    await generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A10"), instructions: "bud-1", schema: S, toolName: "bud" });
    const n1 = await q(org, "select * from kmc.notifications where kind = 'budget_alert' and user_id = $1", [ceo]);
    expect(n1.length).toBe(1);
    replies = [reply({ answer: "e" }, { input_tokens: 100, output_tokens: 10 })];
    await generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A10"), instructions: "bud-2", schema: S, toolName: "bud" });
    expect((await q(org, "select * from kmc.notifications where kind = 'budget_alert' and user_id = $1", [ceo])).length).toBe(1); // no duplicate
    await withOrg(ctxOf(org), (c) => c.query("update kmc.budgets set spent = 9999 where scope = 'ai:month'"));
    await expect(generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A10"), instructions: "bud-3", schema: S, toolName: "bud" })).rejects.toThrow(/BUDGET_EXCEEDED:ai:month/);
    expect((await q(org, "select * from kmc.llm_calls where mode = 'blocked'")).length).toBeGreaterThan(0);
    await withOrg(ctxOf(org), (c) => c.query("update kmc.budgets set limit_amount = 100000, spent = 0 where scope = 'ai:month'"));

    // campaign cap (optional scope, enforced when it exists) + per-campaign tracking
    const camp = (await withOrg(ctxOf(org), async (c) => (await c.query("insert into kmc.campaigns (org_id, name, objective, created_by) values ($1,'Đại lý miền Bắc','test','test') returning id", [org])).rows[0].id)) as string;
    replies = [reply({ answer: "f" })];
    await generateStructured({ orgId: org, taskId: null, campaignId: camp, maxCostVnd: 50000, config: await cfg("A10"), instructions: "camp-1", schema: S, toolName: "camp" });
    expect((await q(org, "select * from kmc.llm_calls where campaign_id = $1", [camp])).length).toBe(1);
    await withOrg(ctxOf(org), (c) => c.query("insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by) values ($1, $2, 1, kmc.budget_period($2), 'ceo')", [org, `ai:campaign:${camp}:month`]));
    await expect(generateStructured({ orgId: org, taskId: null, campaignId: camp, maxCostVnd: 50000, config: await cfg("A10"), instructions: "camp-2", schema: S, toolName: "camp" })).rejects.toThrow(/BUDGET_EXCEEDED:ai:campaign/);

    // carry-over: an approved cap from the previous month applies to the new month automatically
    await withOrg(ctxOf(org), (c) => c.query("update kmc.budgets set period_start = period_start - interval '1 month' where scope = 'ai:month'"));
    replies = [reply({ answer: "g" })];
    await generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A10"), instructions: "carry", schema: S, toolName: "carry" });
    const rows = await q<{ n: number }>(org, "select count(*)::int n from kmc.budgets where scope = 'ai:month'");
    expect(rows[0].n).toBe(2);
  });

  it("per-task LLM call limit blocks the task instead of looping", async () => {
    await newVersion("A01", { max_llm_calls: 0 });
    const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10", params: { request: "Đề xuất hướng đi tháng tới" }, createdBy: "test", runKey: "limit" }));
    await drain();
    const t = (await q<{ status: string; last_error: string }>(org, "select status, last_error from kmc.tasks where id = $1", [run.rootId]))[0];
    expect(t.status).toBe("blocked");
    expect(t.last_error).toContain("LLM_CALL_LIMIT");
  });
});

describe("Batch API + event-driven", () => {
  it("Anthropic: non-urgent draft is deferred, submitted as a batch, cached at the discounted price, then completes", async () => {
    process.env.BATCH_MIN_WAIT_SEC = "0";
    await withOrg(ctxOf(org), (c) => c.query("update kmc.model_prices set batch_discount = 0.5 where model = 'fake-cheap'"));
    const batchReqs: { custom_id: string; params: Record<string, unknown> }[] = [];
    const ab = await fakeServer((req, body, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      if (req.method === "POST" && req.url === "/v1/messages/batches") { batchReqs.push(...JSON.parse(body).requests); res.end(JSON.stringify({ id: "msgbatch_1", processing_status: "in_progress" })); return; }
      if (req.url === "/v1/messages/batches/msgbatch_1") { res.end(JSON.stringify({ id: "msgbatch_1", processing_status: "ended", results_url: `${ab.url}/results/msgbatch_1` })); return; }
      if (req.method === "POST" && req.url === "/v1/messages") { res.end(anthropicReply({ findings: [] })); return; } // A10 AI review (sync)
      if (req.url === "/results/msgbatch_1") {
        res.end(batchReqs.map((r) => JSON.stringify({ custom_id: r.custom_id, result: { type: "succeeded", message: { id: "m", content: [{ type: "tool_use", input: {
          title: "Hồ sơ kỹ thuật cáp tín hiệu cho nhà thầu", meta_title: "Hồ sơ kỹ thuật cáp tín hiệu", meta_description: "Danh mục hồ sơ kỹ thuật cáp tín hiệu nhà thầu cần chuẩn bị khi trình duyệt và nghiệm thu công trình.",
          slug: "ho-so-ky-thuat-cap-tin-hieu", body_markdown: "Nhà thầu cần chuẩn bị catalogue, datasheet và chứng từ lô hàng. ".repeat(8) + "\n\nLiên hệ để nhận báo giá KAVIX.", claim_ids: [] } }], usage: { input_tokens: 2000, output_tokens: 800 } } } })).join("\n"));
      }
    });
    process.env.ANTHROPIC_API_BASE = ab.url;
    await newVersion("A04", { batch_allowed: true });
    const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W03", params: { keyword: "hồ sơ kỹ thuật cáp tín hiệu cho nhà thầu", audience: "nha_thau" }, createdBy: "test", runKey: "batch-a" }));
    await skipResearch(run.taskIds.research); // research has its own test (expert.test.ts)
    await drain();
    let draft = (await q<{ status: string; attempts: number; last_error: string }>(org, "select status, attempts, last_error from kmc.tasks where id = $1", [run.taskIds.draft]))[0];
    expect(draft.status).toBe("queued");
    expect(draft.last_error).toContain("Batch API");
    expect(draft.attempts).toBe(0); // waiting does not consume retries
    const res = await processBatches(); // submit + poll (the fake provider finishes immediately)
    expect(res).toEqual({ submitted: 1, completed: 1 });
    await drain();
    draft = (await q<{ status: string; attempts: number; last_error: string }>(org, "select status, attempts, last_error from kmc.tasks where id = $1", [run.taskIds.draft]))[0];
    expect(draft.status).toBe("succeeded");
    const led = await q<{ mode: string; cost_vnd: string; saved_vnd: string }>(org, "select mode, cost_vnd, saved_vnd from kmc.llm_calls where purpose = 'content_draft' order by created_at");
    expect(led.map((x) => x.mode)).toEqual(["batch", "cache_hit"]);
    expect(Math.round(Number(led[0].cost_vnd))).toBe(Math.round(((2000 * 1 + 800 * 5) / 1e6) * 26000 * 0.5));
    expect(Number(led[0].saved_vnd)).toBeGreaterThan(0);
    expect((await q(org, "select * from kmc.llm_batches where status = 'ended'")).length).toBe(1);
    await ab.close();
    process.env.ANTHROPIC_API_BASE = llm.url;
  });

  it("OpenAI: batch file upload → batch → output file → result cache", async () => {
    let uploaded = "";
    const ob = await fakeServer((req, body, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/v1/files" && req.method === "POST") { uploaded = body; res.end(JSON.stringify({ id: "file-in" })); return; }
      if (req.url === "/v1/batches" && req.method === "POST") { res.end(JSON.stringify({ id: "batch_oa", status: "validating" })); return; }
      if (req.url === "/v1/batches/batch_oa") { res.end(JSON.stringify({ id: "batch_oa", status: "completed", output_file_id: "file-out" })); return; }
      if (req.url === "/v1/files/file-out/content") {
        const ids = [...uploaded.matchAll(/"custom_id":"([^"]+)"/g)].map((m) => m[1]);
        res.end(ids.map((id) => JSON.stringify({ custom_id: id, response: { status_code: 200, body: { id: "c", choices: [{ message: { content: JSON.stringify({ answer: "từ batch OpenAI" }) } }], usage: { prompt_tokens: 500, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 0 } } } } })).join("\n"));
      }
    });
    process.env.OPENAI_API_BASE = ob.url;
    process.env.OPENAI_API_KEY = "test-openai-key";
    await withOrg(ctxOf(org), async (c) => {
      await c.query("insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, batch_discount, source_ref, verified_by) values ($1,'openai','fake-oa',1,4,26000,0.5,'test','test')", [org]);
    });
    const tid = (await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: "test", runKey: "oa" }))).rootId;
    const base = await cfg("A03");
    const cfgOa = { ...base, batch_allowed: true };
    const args = { orgId: org, taskId: tid, maxCostVnd: 50000, config: cfgOa, instructions: "oa-batch", schema: S, toolName: "oa", batch: true, routeOverride: { cheap: { provider: "openai", model: "fake-oa" } } };
    await expect(generateStructured(args)).rejects.toBeInstanceOf(DeferredToBatch);
    await processBatches();
    await processBatches();
    expect(uploaded).toContain("/v1/chat/completions");
    const r = await generateStructured(args);
    expect(r.mode).toBe("cache_hit");
    if (r.mode === "cache_hit") expect(r.output.answer).toBe("từ batch OpenAI");
    await ob.close();
    delete process.env.OPENAI_API_KEY;
  });

  it("18/12: trần tháng ngoài gói ai:extra:month — chặn OpenAI khi có dòng CEO duyệt và vượt; không chặn Claude (trong credits gói Max); chưa có dòng → không chặn", async () => {
    const ob = await fakeServer((req, body, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "c", choices: [{ message: { content: JSON.stringify({ answer: "oa" }) } }], usage: { prompt_tokens: 100, completion_tokens: 10 } }));
    });
    process.env.OPENAI_API_BASE = ob.url;
    process.env.OPENAI_API_KEY = "test-openai-key";
    await withOrg(ctxOf(org), (c) => c.query("insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, source_ref, verified_by) values ($1,'openai','fake-oa',1,4,26000,'test','test') on conflict do nothing", [org]));
    const oa = { orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A10"), schema: S, toolName: "extra", routeOverride: { cheap: { provider: "openai", model: "fake-oa" } } };
    // chưa có dòng ai:extra:month → phạm vi tùy chọn, không chặn (hành vi như trước)
    expect(await generateStructured({ ...oa, instructions: "extra-1" })).toMatchObject({ output: { answer: "oa" } });
    await withOrg(ctxOf(org), (c) => c.query("insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by) values ($1,'ai:extra:month',1,kmc.budget_period('ai:extra:month'),'ceo:test')", [org]));
    await expect(generateStructured({ ...oa, instructions: "extra-2" })).rejects.toThrow(/BUDGET_EXCEEDED:ai:extra:month/);
    // Claude (Anthropic) không tính vào trần ngoài gói
    replies = [reply({ answer: "claude" }, { input_tokens: 100, output_tokens: 10 })];
    expect(await generateStructured({ orgId: org, taskId: null, maxCostVnd: 50000, config: await cfg("A10"), instructions: "extra-3", schema: S, toolName: "extra" })).toMatchObject({ output: { answer: "claude" } });
    const b = await q<{ spent: string; reserved: string }>(org, "select spent, reserved from kmc.budgets where scope = 'ai:extra:month'");
    expect(Number(b[0].spent) + Number(b[0].reserved)).toBe(0);
    await withOrg(ctxOf(org), (c) => c.query("update kmc.budgets set limit_amount = 1e9 where scope = 'ai:extra:month'"));
    await ob.close();
    delete process.env.OPENAI_API_KEY;
  });

  it("event: approving a technical claim re-queues W03 drafts that were blocked for missing claims", async () => {
    const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W03", params: { keyword: "cáp chống cháy PH60 cho báo cháy", product_sku: "LINE-KAVIX-F120" }, createdBy: "test", runKey: "evt" }));
    await skipResearch(run.taskIds.research);
    process.env.ANTHROPIC_API_KEY = "";
    await drain();
    expect((await q<{ status: string }>(org, "select status from kmc.tasks where id = $1", [run.taskIds.draft]))[0].status).toBe("blocked");
    await withOrg(ctxOf(org), async (c) => {
      const p = (await c.query("select id from kmc.products where sku = 'LINE-KAVIX-F120'")).rows[0].id;
      const cl = (await c.query(`insert into kmc.claims (org_id, code, product_id, claim_type, statement, standard_ref, evidence_ref, submitted_by) values ($1,'CLM-EVT',$2,'standard','Đạt IEC 60331-2:2018 (dữ liệu kiểm thử)','IEC 60331-2:2018','TEST','test') returning id`, [org, p])).rows[0].id;
      const ap = (await c.query(`insert into kmc.approvals (org_id, action_type, target_type, target_id, artifact_hash, summary, requested_by_agent, expires_at) values ($1,'claim_new','claim',$2,'h','x','A04', now() + interval '1 day') returning id`, [org, cl])).rows[0].id;
      await decideApproval(c, { userId: tech, role: "technical", orgId: org }, ap, "approved", "ok", "h");
    });
    const st = await q<{ step_key: string; status: string }>(org, "select step_key, status from kmc.tasks where root_id = $1 order by created_at", [run.rootId]);
    expect(st.map((x) => `${x.step_key}:${x.status}`)).toEqual(["brief:succeeded", "research:cancelled", "draft:queued", "qa:queued", "approval:queued"]);
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-0000000000000000";
  });
});
