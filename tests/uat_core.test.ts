import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, withSystem, closePool } from "@/lib/db";
import { resetDb, makeUser, asDefiner, asOwner, q, ctxOf, drain, approveBudget, fakeServer, anthropicReply } from "./helpers";
import { createContentItem, addVersion, runContentQa } from "@/core/content";
import { requestApproval, decideApproval, executeAction } from "@/core/approvals";
import { createWorkflowRun } from "@/core/workflows";
import { ingestInboundLead, changeLeadStage } from "@/core/leads";
import { importCompanies } from "@/core/dealer/import";
import { setKillSwitch } from "@/core/control";
import { buildKpiSnapshot } from "@/core/reports";
import { runOnce } from "@/worker/runner";
import { login, resolveSession } from "@/lib/auth-core";

let org: string;
let ceo: string, mkt: string, tech: string, sales: string, viewer: string;
let org2: string;

beforeAll(async () => {
  org = await resetDb();
  ceo = await makeUser(org, "ceo@test.vn", "ceo");
  mkt = await makeUser(org, "mkt@test.vn", "marketing");
  tech = await makeUser(org, "tech@test.vn", "technical");
  sales = await makeUser(org, "sales@test.vn", "sales", { provinces: ["Hưng Yên"], salesLead: true });
  viewer = await makeUser(org, "viewer@test.vn", "viewer");
  org2 = await asDefiner(async (c) => (await c.query("insert into kmc.organizations (slug, name) values ('other','Other') returning id")).rows[0].id);
  await makeUser(org2, "x@other.vn", "ceo");
});
afterAll(async () => closePool());


const VOCAB = "cáp tín hiệu hệ thống báo cháy công trình nhà xưởng tòa nhà kỹ thuật lắp đặt kiểm tra hồ sơ vật tư thiết kế thi công nghiệm thu đường dây tủ trung tâm đầu báo khói nhiệt module điều khiển chiếu sáng sự cố quạt tăng áp thang máy bơm chữa cháy van tiết diện lõi đồng vỏ bọc màn chắn chống nhiễu cuộn mét bản vẽ dự toán nhà thầu đại lý".split(" ");
function uniqueBody(extra = "") {
  const w: string[] = [];
  for (let i = 0; i < 160; i++) w.push(VOCAB[Math.floor(Math.random() * VOCAB.length)]);
  return w.join(" ") + ". " + extra + "\n\nLiên hệ để nhận báo giá KAVIX.";
}
async function draftItem(body = uniqueBody()) {
  return withOrg(ctxOf(org, `user:${mkt}`), async (c) => {
    const item = await createContentItem(c, org, { channel: "website", title: "Chọn cáp tín hiệu cho hệ thống báo cháy", created_by: `user:${mkt}`, keyword: `kw-${Math.random()}` });
    const v = await addVersion(c, org, item.id, { title: "Chọn cáp tín hiệu cho hệ thống báo cháy", body, meta: { meta_description: "Hướng dẫn chọn cáp tín hiệu cho hệ thống báo cháy: tiêu chí, hồ sơ kỹ thuật và cách nhận báo giá KAVIX.", cta: "Nhận báo giá" }, claim_ids: [] }, `user:${mkt}`);
    return { item, v };
  });
}

describe("Auth & tenancy", () => {
  it("login works with real password hash; wrong password denied", async () => {
    expect(await login("ceo@test.vn", "wrong-password-xx", "ua", "ip1")).toBeNull();
    const ok = await login("ceo@test.vn", "Test-password-123", "ua", "ip2");
    expect(ok?.user.role).toBe("ceo");
    expect((await resolveSession(ok!.token))?.orgId).toBe(org);
    expect(await resolveSession("forged-token-forged-token")).toBeNull();
  });

  it("U10: another tenant cannot read or write this tenant's leads/docs (RLS)", async () => {
    await withOrg(ctxOf(org), (c) => c.query("insert into kmc.leads (org_id, source, contact_name) values ($1,'manual','Khách A')", [org]));
    await withOrg(ctxOf(org), (c) => c.query("insert into kmc.knowledge_docs (org_id, doc_type, title, body_text, source_ref, hash, uploaded_by) values ($1,'guideline','Brand','text','doc','h','t')", [org]));
    const seen = await withOrg(ctxOf(org2), async (c) => ({
      leads: (await c.query("select count(*)::int n from kmc.leads")).rows[0].n,
      docs: (await c.query("select count(*)::int n from kmc.knowledge_docs")).rows[0].n,
      users: (await c.query("select count(*)::int n from kmc.users")).rows[0].n,
    }));
    expect(seen).toEqual({ leads: 0, docs: 0, users: 1 });
    await expect(withOrg(ctxOf(org2), (c) => c.query("insert into kmc.leads (org_id, source) values ($1,'x')", [org]))).rejects.toThrow(/row-level security/);
    // no org context at all → nothing visible
    const none = await withSystem("kmc_web", async (c) => (await c.query("select count(*)::int n from kmc.leads")).rows[0].n);
    expect(none).toBe(0);
  });

  it("audit log is append-only", async () => {
    await withOrg(ctxOf(org), (c) => c.query("insert into kmc.audit_logs (org_id, actor, action) values ($1,'t','x')", [org]));
    await expect(withOrg(ctxOf(org), (c) => c.query("update kmc.audit_logs set action = 'y'"))).rejects.toThrow();
    await expect(withOrg(ctxOf(org), (c) => c.query("delete from kmc.audit_logs"))).rejects.toThrow();
  });
});

describe("Approval gate", () => {
  it("U03: content citing a standard without approved claim fails QA and cannot be sent for approval", async () => {
    const { item, v } = await draftItem(uniqueBody("Cáp đạt IEC 60331-2:2018 và EN 50200 PH60."));
    const qa = await withOrg(ctxOf(org), (c) => runContentQa(c, org, v.id, "agent:A10"));
    expect(qa.verdict).toBe("fail");
    expect(JSON.stringify(qa.findings)).toContain("IEC 60331-2:2018");
    await expect(withOrg(ctxOf(org), (c) => requestApproval(c, { orgId: org, actionType: "publish_website", targetType: "content_item", targetId: item.id, hash: v.hash, scope: { env: "staging" }, summary: "x", requestedByAgent: "A01" })))
      .rejects.toMatchObject({ code: "QA_REQUIRED" });
  });

  it("U04: editing after CEO approval → new hash, old approval superseded, publish blocked", async () => {
    const { item, v } = await draftItem();
    const qa = await withOrg(ctxOf(org), (c) => runContentQa(c, org, v.id, "agent:A10"));
    expect(qa.verdict).toBe("pass");
    const ap = await withOrg(ctxOf(org), (c) => requestApproval(c, { orgId: org, actionType: "publish_website", targetType: "content_item", targetId: item.id, hash: v.hash, scope: { env: "staging", channel: "wordpress" }, summary: "Duyệt", requestedByUser: mkt }));
    await withOrg(ctxOf(org, `user:${ceo}`), (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, ap.id, "approved", "", v.hash));
    // edit
    const v2 = await withOrg(ctxOf(org), (c) => addVersion(c, org, item.id, { title: v.title, body: v.body + " Thêm một câu.", meta: v.meta, claim_ids: [] }, `user:${mkt}`));
    expect(v2.hash).not.toBe(v.hash);
    const st = (await q<{ status: string }>(org, "select status from kmc.approvals where id = $1", [ap.id]))[0].status;
    expect(st).toBe("superseded");
    await expect(withOrg(ctxOf(org), (c) => executeAction(c, org, "agent:A06", { action_type: "publish_website", target_id: item.id, artifact_hash: v.hash, scope: { channel: "wordpress", env: "staging" }, idempotency_key: "pub-1", approval_id: ap.id })))
      .rejects.toMatchObject({ code: "APPROVAL_INVALID" });
    expect((await q(org, "select * from kmc.outbox where idempotency_key = 'pub-1'")).length).toBe(0);
    // content versions are immutable
    await expect(withOrg(ctxOf(org), (c) => c.query("update kmc.content_versions set body = 'hack' where id = $1", [v.id]))).rejects.toThrow();
  });

  it("U05: self-approval, wrong role, hash mismatch and non-allowlisted tools are refused without side effects", async () => {
    const { item, v } = await draftItem();
    await withOrg(ctxOf(org), (c) => runContentQa(c, org, v.id, "agent:A10"));
    const ap = await withOrg(ctxOf(org), (c) => requestApproval(c, { orgId: org, actionType: "publish_website", targetType: "content_item", targetId: item.id, hash: v.hash, scope: { env: "staging" }, summary: "x", requestedByUser: mkt }));
    await expect(withOrg(ctxOf(org), (c) => decideApproval(c, { userId: mkt, role: "marketing", orgId: org }, ap.id, "approved", "", v.hash))).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    await expect(withOrg(ctxOf(org), (c) => decideApproval(c, { userId: tech, role: "technical", orgId: org }, ap.id, "approved", "", v.hash))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(withOrg(ctxOf(org), (c) => decideApproval(c, { userId: viewer, role: "viewer", orgId: org }, ap.id, "approved", "", v.hash))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(withOrg(ctxOf(org), (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, ap.id, "approved", "", "deadbeef"))).rejects.toMatchObject({ code: "HASH_MISMATCH" });
    await expect(withOrg(ctxOf(org), (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, ap.id, "rejected", "  ", v.hash))).rejects.toMatchObject({ code: "NOTE_REQUIRED" });
    await expect(withOrg(ctxOf(org), (c) => executeAction(c, org, "agent:A04", { action_type: "send_email_to_customer", target_id: item.id, artifact_hash: v.hash, scope: {}, idempotency_key: "x1" }))).rejects.toMatchObject({ code: "ACTION_NOT_ALLOWED" });
    await expect(withOrg(ctxOf(org), (c) => executeAction(c, org, "agent:A06", { action_type: "publish_website", target_id: item.id, artifact_hash: v.hash, scope: { env: "staging" }, idempotency_key: "x2" }))).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    // DB constraint also forbids approver = requester
    await expect(withOrg(ctxOf(org), (c) => c.query("update kmc.approvals set status='approved', approver_id = requested_by_user where id = $1", [ap.id]))).rejects.toThrow(/check constraint/);
    expect((await q(org, "select * from kmc.outbox")).length).toBe(0);
    // valid approval by CEO works and is idempotent in the outbox
    await withOrg(ctxOf(org), (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, ap.id, "approved", "ok", v.hash));
    const e1 = await withOrg(ctxOf(org), (c) => executeAction(c, org, "user:" + ceo, { action_type: "publish_website", target_id: item.id, artifact_hash: v.hash, scope: { channel: "wordpress", env: "staging" }, idempotency_key: "ok-1", approval_id: ap.id }));
    const e2 = await withOrg(ctxOf(org), (c) => executeAction(c, org, "user:" + ceo, { action_type: "publish_website", target_id: item.id, artifact_hash: v.hash, scope: { channel: "wordpress", env: "staging" }, idempotency_key: "ok-1", approval_id: ap.id }));
    expect(e1.duplicate).toBe(false);
    expect(e2.duplicate).toBe(true);
    await expect(withOrg(ctxOf(org), (c) => executeAction(c, org, "x", { action_type: "publish_website", target_id: item.id, artifact_hash: v.hash, scope: { channel: "wordpress", env: "production" }, idempotency_key: "ok-2", approval_id: ap.id }))).rejects.toMatchObject({ code: "APPROVAL_SCOPE" });
  });

  it("U16: kill switch stops new jobs, blocks external writes and pending outbox", async () => {
    await withOrg(ctxOf(org), (c) => c.query("update kmc.outbox set status = 'pending'"));
    await withOrg(ctxOf(org), (c) => setKillSwitch(c, org, "all", true, "Kiểm thử", `user:${ceo}`));
    expect((await q<{ status: string }>(org, "select status from kmc.outbox"))[0].status).toBe("blocked");
    await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: "test", runKey: "ks-run" }));
    expect(await runOnce()).toBe(false); // nothing claimed while kill switch is on
    const { item, v } = await draftItem();
    await expect(withOrg(ctxOf(org), (c) => executeAction(c, org, "x", { action_type: "publish_website", target_id: item.id, artifact_hash: v.hash, scope: { channel: "wordpress" }, idempotency_key: "ks-1", approval_id: null }))).rejects.toMatchObject({ code: "KILL_SWITCH" });
    await withOrg(ctxOf(org), (c) => setKillSwitch(c, org, "all", false, "Hết kiểm thử", `user:${ceo}`));
    expect(await drain()).toBeGreaterThan(0);
    const audit = await q(org, "select action from kmc.audit_logs where action like 'killswitch.%' order by id");
    expect(audit.map((a) => a.action)).toEqual(["killswitch.on", "killswitch.off"]);
  });
});

describe("Orchestrator", () => {
  it("rejects DAG cycles and invalid state transitions", async () => {
    const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W01", params: {}, createdBy: "test", runKey: "cyc" }));
    await expect(withOrg(ctxOf(org), (c) => c.query("insert into kmc.task_dependencies (org_id, task_id, depends_on_id) values ($1,$2,$3)", [org, run.taskIds.research, run.taskIds.summary]))).rejects.toThrow(/cycle/);
    await expect(withOrg(ctxOf(org), (c) => c.query("update kmc.tasks set status = 'succeeded' where id = $1", [run.taskIds.research]))).rejects.toThrow(/invalid task transition/);
    // idempotent creation
    const again = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W01", params: {}, createdBy: "test", runKey: "cyc" }));
    expect(again.duplicate).toBe(true);
    expect(again.rootId).toBe(run.rootId);
    // W01 without URLs: research step blocks, downstream steps are blocked (not left hanging)
    await drain();
    const st = await q<{ step_key: string; status: string }>(org, "select step_key, status from kmc.tasks where root_id = $1 order by created_at", [run.rootId]);
    expect(st.map((s) => s.status)).toEqual(["blocked", "blocked", "blocked"]);
  });

  it("U08: worker killed mid-job → lease expires → task recovered exactly once", async () => {
    const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: "test", runKey: "lease" }));
    // simulate a worker that claimed the job and died
    const claimed = await withSystem("kmc_worker", async (c) => (await c.query("select * from kmc.claim_next_task('dead-worker', 1)")).rows[0]);
    expect(claimed.id).toBe(run.taskIds.kpi);
    await new Promise((r) => setTimeout(r, 1500));
    const reaped = await withSystem("kmc_worker", async (c) => (await c.query("select kmc.reap_expired_leases() n")).rows[0].n);
    expect(reaped).toBe(1);
    await withOrg(ctxOf(org), (c) => c.query("update kmc.tasks set next_run_at = now() where id = $1", [run.taskIds.kpi]));
    await drain();
    const t = await q<{ status: string; attempts: number }>(org, "select status, attempts from kmc.tasks where root_id = $1 order by created_at", [run.rootId]);
    expect(t.map((x) => x.status)).toEqual(["succeeded", "succeeded"]);
    expect(t[0].attempts).toBe(2);
    expect((await q(org, "select * from kmc.reports where report_type = 'ceo_daily'")).length).toBe(1);
    expect((await q(org, "select * from kmc.audit_logs where action = 'task.lease_expired'")).length).toBe(1);
  });

  it("U09: repeated 429/5xx → bounded retries with backoff → DLQ, visible to admin", async () => {
    let calls = 0;
    const srv = await fakeServer((_req, _b, res) => { calls++; res.writeHead(503, { "retry-after": "0" }); res.end("busy"); });
    process.env.ANTHROPIC_API_BASE = srv.url;
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-key-should-never-leak-0000";
    await approveBudget(org);
    await withOrg(ctxOf(org), async (c) => {
      await c.query("insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, source_ref, verified_by) values ($1,'anthropic','test-model',3,15,26000,'test','test') on conflict do nothing", [org]);
      await c.query("update kmc.agent_configs set is_current = false where agent_id = 'A01' and is_current");
      await c.query(`insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools, max_tokens, daily_cap_vnd, enabled, created_by)
        select org_id, agent_id, 2, name, priority, mission, system_prompt, 'v2-test', model_tier, 'anthropic', 'test-model', tools, 500, daily_cap_vnd, true, 'test' from kmc.agent_configs where agent_id = 'A01' and version = 1`);
    });
    const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10", params: { request: "Đề xuất hướng đi cho tháng tới" }, createdBy: "test", runKey: "retry" }));
    for (let i = 0; i < 3; i++) {
      await withOrg(ctxOf(org), (c) => c.query("update kmc.tasks set next_run_at = now() where id = $1", [run.rootId]));
      await runOnce();
    }
    const t = (await q<{ status: string; attempts: number; last_error: string; later: boolean }>(org, "select status, attempts, last_error, next_run_at > now() + interval '5 minutes' later from kmc.tasks where id = $1", [run.rootId]))[0];
    expect(calls).toBe(3);
    expect((await q(org, "select * from kmc.dead_letters where source_id = $1", [run.rootId])).length).toBe(1);
    // after 3 failed attempts A01 decides (CEO 06/12/2026): run again in 10 minutes — no approval for the CEO
    expect(t).toMatchObject({ status: "queued", attempts: 0, later: true });
    expect(t.last_error).toContain("A01 cho chạy lại sau 10 phút");
    expect((await q(org, "select action, level from kmc.a01_decisions where task_id = $1", [run.rootId]))).toEqual([{ action: "retry", level: "a01" }]);
    expect((await q(org, "select * from kmc.approvals where action_type = 'escalation'")).length).toBe(0);
    // provider rejected before work → reservation released, not charged
    const r = await q<{ status: string }>(org, "select status from kmc.cost_reservations");
    expect(r.every((x) => x.status === "released")).toBe(true);
    // the key never appears in stored errors/logs
    const blob = JSON.stringify(await q(org, "select * from kmc.agent_runs")) + JSON.stringify(await q(org, "select * from kmc.audit_logs"));
    expect(blob).not.toContain("sk-ant-test-key");
    await srv.close();
  });

  it("U11: unknown cost / exhausted or unapproved budget stops paid calls before they happen", async () => {
    let calls = 0;
    const srv = await fakeServer((_req, _b, res, n) => {
      calls++;
      if (n === 1) { setTimeout(() => { res.writeHead(200); res.end(anthropicReply({})); }, 3000); return; } // timeout after sending
      res.writeHead(200, { "content-type": "application/json" }); res.end(anthropicReply({ workflows: [{ workflow_id: "W09", params: {}, rationale: "r" }], clarifications: [] }));
    });
    process.env.ANTHROPIC_API_BASE = srv.url;
    const { generateStructured } = await import("@/core/ai/gateway");
    const cfg = (await q(org, "select * from kmc.agent_configs where agent_id = 'A01' and is_current"))[0] as never;
    const { z } = await import("zod");
    const S = z.object({ workflows: z.array(z.any()), clarifications: z.array(z.string()) });
    // 1) timeout after send → cost unknown → reservation 'unknown'
    // 15/12/2026: trần đầu ra phải vừa thời gian chờ (500 ms × 100 token/s = 50), nếu không lượt gọi bị từ chối trước khi gửi.
    await expect(generateStructured({ orgId: org, taskId: null, maxCostVnd: 100000, config: { ...(cfg as object), max_tokens: 40 } as never, instructions: "x", schema: S, toolName: "t", timeoutMs: 500 })).rejects.toThrow(/PROVIDER_TIMEOUT|không trả lời/);
    expect((await q<{ n: number }>(org, "select count(*)::int n from kmc.cost_reservations where status = 'unknown'"))[0].n).toBe(1);
    // 2) next paid call is refused without contacting the provider
    const before = calls;
    await expect(generateStructured({ orgId: org, taskId: null, maxCostVnd: 100000, config: cfg, instructions: "x", schema: S, toolName: "t" })).rejects.toThrow(/BUDGET_COST_UNKNOWN/);
    expect(calls).toBe(before);
    // 3) admin reconciles → calls allowed; actual cost from API usage, not model
    const rid = (await q<{ id: string }>(org, "select id from kmc.cost_reservations where status = 'unknown'"))[0].id;
    await withOrg(ctxOf(org), (c) => c.query("select kmc.reconcile_reservation($1, 120)", [rid]));
    const ok = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 100000, config: cfg, instructions: "x", schema: S, toolName: "t" });
    expect(ok.mode).toBe("real");
    if (ok.mode === "real") expect(Math.round(ok.costVnd)).toBe(Math.round(((1200 * 3 + 300 * 15) / 1e6) * 26000));
    // identical request again → served from the result cache: no provider call, no spend
    const callsBefore = calls;
    const again = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 100000, config: cfg, instructions: "x", schema: S, toolName: "t" });
    expect(again.mode).toBe("cache_hit");
    expect(calls).toBe(callsBefore);
    // 4) cap exhausted → refused; 5) unapproved cap → refused
    await withOrg(ctxOf(org), (c) => c.query("update kmc.budgets set limit_amount = 1 where scope = 'ai:day'"));
    await expect(generateStructured({ orgId: org, taskId: null, maxCostVnd: 100000, config: cfg, instructions: "x2", schema: S, toolName: "t" })).rejects.toThrow(/BUDGET_EXCEEDED/);
    await withOrg(ctxOf(org), (c) => c.query("update kmc.budgets set limit_amount = 1000000, approved_by = null where scope = 'ai:day'"));
    await expect(generateStructured({ orgId: org, taskId: null, maxCostVnd: 100000, config: cfg, instructions: "x3", schema: S, toolName: "t" })).rejects.toThrow(/BUDGET_NOT_APPROVED/);
    // 6) no price registered → refused
    await withOrg(ctxOf(org), (c) => c.query("update kmc.budgets set approved_by = 'ceo' where scope = 'ai:day'"));
    await asOwner(org, (c) => c.query("delete from kmc.model_prices"));
    await expect(generateStructured({ orgId: org, taskId: null, maxCostVnd: 100000, config: cfg, instructions: "x4", schema: S, toolName: "t" })).rejects.toMatchObject({ code: "PRICE_UNKNOWN" });
    await srv.close();
    // restore rules-only A01
    await withOrg(ctxOf(org), async (c) => {
      await c.query("update kmc.agent_configs set is_current = false where agent_id = 'A01' and version = 2");
      await c.query("update kmc.agent_configs set is_current = true where agent_id = 'A01' and version = 1");
    });
    delete process.env.ANTHROPIC_API_KEY;
  });
});

describe("Leads & CRM", () => {
  const lead = { event_id: "cf7-1001", form: "rfq" as const, company_name: "Cty Điện An Phát", contact_name: "Anh Nam", phone: "0912 345 678", email: "nam@anphat.vn", province: "Thái Bình", need: "Báo giá cáp chống cháy 2x1.5 cho 3 tòa nhà", consent: true };

  it("U13: replaying the same webhook event creates one lead and one notification", async () => {
    const a = await withOrg(ctxOf(org, "webhook:website_form"), (c) => ingestInboundLead(c, org, "website_form", "h1", lead));
    const b = await withOrg(ctxOf(org, "webhook:website_form"), (c) => ingestInboundLead(c, org, "website_form", "h1", lead));
    expect(a.duplicate).toBe(false);
    expect(b.duplicate).toBe(true);
    expect(b.leadId).toBe(a.leadId);
    const l = (await q<{ stage: string; sales_owner: string; province: string }>(org, "select stage, sales_owner, province from kmc.leads where id = $1", [a.leadId]))[0];
    expect(l).toMatchObject({ stage: "assigned", sales_owner: sales, province: "Hưng Yên" });
    expect((await q(org, "select * from kmc.notifications where kind = 'lead_assigned'")).length).toBe(1);
    // same person, new event id → merged into the open lead, not a new lead
    const c2 = await withOrg(ctxOf(org), (c) => ingestInboundLead(c, org, "website_form", "h2", { ...lead, event_id: "cf7-1002" }));
    expect(c2.merged).toBe(true);
    expect((await q(org, "select * from kmc.leads where contact_email = 'nam@anphat.vn'")).length).toBe(1);
  });

  it("U15: RFQ without approved price list → routed to Sales, no automatic quote or outbound message", async () => {
    expect((await q(org, "select * from kmc.outbox where action_type = 'send_external'")).length).toBe(0);
    const ev = await q<{ event_type: string }>(org, "select event_type from kmc.lead_events order by created_at");
    expect(ev.map((e) => e.event_type)).toEqual(expect.arrayContaining(["created", "rfq", "assigned"]));
  });

  it("U14: opted-out lead → any send is blocked and not reactivated automatically", async () => {
    const l = (await q<{ id: string }>(org, "select id from kmc.leads where contact_email = 'nam@anphat.vn'"))[0];
    await withOrg(ctxOf(org), (c) => changeLeadStage(c, { userId: sales, role: "sales", orgId: org }, l.id, "opted_out", "Khách yêu cầu không liên hệ"));
    await expect(withOrg(ctxOf(org), (c) => executeAction(c, org, "agent:A09", { action_type: "notify_internal", target_id: l.id, artifact_hash: null, scope: { lead_id: l.id, channel: "internal" }, idempotency_key: "optout-1" }))).rejects.toMatchObject({ code: "OPTED_OUT" });
    await expect(withOrg(ctxOf(org), (c) => changeLeadStage(c, { userId: sales, role: "sales", orgId: org }, l.id, "qualifying", ""))).rejects.toMatchObject({ code: "BAD_TRANSITION" });
    // another Sales cannot move a lead they do not own
    const s2 = await makeUser(org, "sales2@test.vn", "sales");
    const l2 = (await withOrg(ctxOf(org), (c) => ingestInboundLead(c, org, "website_form", "h3", { ...lead, event_id: "cf7-2000", email: "b@b.vn", phone: "0987654321" })));
    await expect(withOrg(ctxOf(org), (c) => changeLeadStage(c, { userId: s2, role: "sales", orgId: org }, l2.leadId!, "qualified", ""))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("U02: same company from two sources → one record, both evidences kept; ambiguous names go to review", async () => {
    const st = await withOrg(ctxOf(org), (c) => importCompanies(c, org, [
      { legal_name: "Công ty TNHH Thiết bị PCCC Minh An", tax_code: "0109999999", province: "Hà Nội", description: "Phân phối thiết bị PCCC, dây cáp chống cháy", source_url: "https://danhba-a.example.vn/minh-an" },
      { legal_name: "Minh An PCCC Co., Ltd", tax_code: "0109999999", website: "minhanpccc.vn", source_url: "https://danhba-b.example.vn/minh-an" },
      { legal_name: "Công ty CP Thiết bị PCCC Minh An", province: "Hà Nội", source_url: "https://danhba-c.example.vn/x" },
      { legal_name: "Không nguồn", source_url: "" },
    ], "agent:A07"));
    expect(st).toMatchObject({ received: 4, created: 2, merged_exact: 1, sent_to_review: 1 });
    expect(st.rejected.length).toBe(1);
    const ev = await q(org, "select e.* from kmc.company_evidence e join kmc.companies c on c.id = e.company_id where c.tax_code = '0109999999'");
    expect(ev.length).toBe(2);
    expect((await q(org, "select * from kmc.dedupe_reviews where status = 'open'")).length).toBe(1);
  });

  it("U12: missing integrations → KPIs are N/A (null), never 0 or demo numbers", async () => {
    const snap = await withOrg(ctxOf(org), (c) => buildKpiSnapshot(c));
    const byKey = Object.fromEntries(snap.kpis.map((k) => [k.key, k.value]));
    expect(byKey.new_dealers_with_order).toBeNull();
    expect(byKey.confirmed_revenue).toBeNull();
    expect(byKey.total_cost).toBeNull();
    expect(snap.sources.find((s) => s.provider === "Google Search Console")?.health).toBe("not_configured");
    expect(snap.data_as_of).toBeTruthy();
  });
});
