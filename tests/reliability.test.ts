import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { z } from "zod";
import { withOrg, withSystem, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, drain, fakeServer, approveBudget, type FakeServer } from "./helpers";
import { coerceToSchema, generateStructured, DeferredToBatch, syncOutputLimit, syncTimeoutMs, type AgentConfigRow } from "@/core/ai/gateway";
import { processBatches } from "@/core/ai/batch";
import { similarTopic } from "@/core/ai/context";
import { explainError, resumeAfterReconcile } from "@/core/autonomy";
import { createWorkflowRun } from "@/core/workflows";
import { decideApproval, instructionFrom } from "@/core/approvals";
import { addVersion, createContentItem, latestVersion, renderMarkdownToHtml, runContentQa } from "@/core/content";
import { requestApproval } from "@/core/approvals";
import { runQaRules, type ApprovedClaim } from "@/core/qa/rules";
import { autoFix, cleanDraft } from "@/agents/content";
import { ingestInboundLead } from "@/core/leads";
import { a01SweepEscalations } from "@/core/escalation";

/** Rà soát 06/12/2026: các lỗi thật làm phòng AI dừng liên tục trong ngày chạy đầu tiên. */
let org: string, ceo: string;
let llm: FakeServer;
let replies: ((b: Record<string, unknown>) => unknown)[] = [];
let seen: { max_tokens: number; tools: { name: string }[]; messages: { content: unknown }[] }[] = [];
const S = z.object({ answer: z.string() });
const cfg = async (a = "A10") => (await q(org, "select * from kmc.agent_configs where agent_id = $1 and is_current", [a]))[0] as unknown as AgentConfigRow;
const msg = (input: unknown, extra: Record<string, unknown> = {}) => ({ id: "m", stop_reason: "tool_use", content: [{ type: "tool_use", input }], usage: { input_tokens: 1000, output_tokens: 200 }, ...extra });
const count = async (sql: string, p: unknown[] = []) => Number((await q<{ n: number }>(org, `select count(*)::int n from ${sql}`, p))[0].n);

beforeAll(async () => {
  org = await resetDb();
  ceo = await makeUser(org, "ceo@test.vn", "ceo"); // như hệ thống thật: chỉ có một tài khoản CEO
  llm = await fakeServer((_r, body, res) => {
    const b = JSON.parse(body);
    seen.push(b);
    const next = replies.shift();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(next ? next(b) : msg({ answer: "ok" })));
  });
  process.env.ANTHROPIC_API_BASE = llm.url;
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-0000000000000000";
  await approveBudget(org, 100000);
  await withOrg(ctxOf(org), async (c) => {
    await c.query(`insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, source_ref, verified_by) values ($1,'anthropic','fake',1,5,26000,'test','test')`, [org]);
    await c.query(`insert into kmc.model_routes (org_id, tier, provider, model, updated_by) values ($1,'cheap','anthropic','fake','test'), ($1,'strong','anthropic','fake','test')`, [org]);
  });
});
beforeEach(() => { replies = []; seen = []; });
afterAll(async () => { await llm.close(); delete process.env.ANTHROPIC_API_KEY; await closePool(); });

const gen = async (x: string, agent = "A10") => generateStructured({ orgId: org, taskId: null, maxCostVnd: 100000, config: await cfg(agent), instructions: x, schema: S, toolName: "t" });

describe("Gọi AI không tự khóa ngân sách", () => {
  it("kết quả bị cắt → tính đúng tiền, gọi lại một lần với trần gấp đôi, không khoản nào 'không rõ'", async () => {
    replies = [() => msg({}, { stop_reason: "max_tokens", usage: { input_tokens: 1000, output_tokens: 4000 } })];
    const c = await cfg();
    const r = await gen("cat-1");
    expect(r.mode).toBe("real");
    expect(seen.map((b) => b.max_tokens)).toEqual([c.max_tokens, c.max_tokens * 2]);
    expect(await count("kmc.cost_reservations where status = 'unknown'")).toBe(0);
    expect(await count("kmc.cost_reservations where status = 'reserved'")).toBe(0);
    expect((await q(org, "select error_code from kmc.llm_calls order by created_at")).map((x) => x.error_code)).toEqual(["OUTPUT_TRUNCATED", null]);
    if (r.mode === "real") expect(r.calls.length).toBe(2);
  });
  it("cắt cả hai lần → báo OUTPUT_TRUNCATED, vẫn không khóa; lượt sau gọi bình thường", async () => {
    const cut = () => msg({}, { stop_reason: "max_tokens", usage: { input_tokens: 10, output_tokens: 10 } });
    replies = [cut, cut];
    const e = await gen("cat-2").catch((x) => x);
    expect(e.code).toBe("OUTPUT_TRUNCATED");
    expect(e.aiCalls.length).toBe(2); // tiền của lần gọi lỗi vẫn thuộc về lượt chạy
    expect((await gen("sau-do")).mode).toBe("real");
  });

  // Sự cố 15/12/2026 10:36 và 16:48: A04 "Sửa bài theo QA" (bài chuyên gia, trần 26.000 token) — bản Batch bị cắt cụt → gọi đồng bộ
  // cùng trần, chờ 150 s → tự hủy giữa chừng → khoản giữ chỗ 7.858 đ "chưa rõ chi phí" chặn toàn bộ AI trả phí.
  it("15/12: lượt gọi đồng bộ không thể viết xong trong thời gian chờ bị từ chối trước khi giữ chỗ (không tốn tiền, không khóa AI)", async () => {
    const before = await count("kmc.cost_reservations");
    const e = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 100000, config: await cfg("A04"), instructions: "bai-dai", schema: S, toolName: "content_revision", maxTokens: 26_000, timeoutMs: 150_000 }).catch((x) => x);
    expect(e.code).toBe("OUTPUT_TOO_LONG_SYNC");
    expect(seen.length).toBe(0); // không gửi gì tới nhà cung cấp
    expect(await count("kmc.cost_reservations")).toBe(before);
    expect(await count("kmc.llm_calls where error_code = 'OUTPUT_TOO_LONG_SYNC' and mode = 'blocked'")).toBe(1);
    // Trần vừa với thời gian chờ thì vẫn gọi bình thường (150 s × 100 token/s = 15.000).
    expect(syncOutputLimit(syncTimeoutMs(10_000, 150_000))).toBe(15_000);
    expect((await generateStructured({ orgId: org, taskId: null, maxCostVnd: 100000, config: await cfg("A04"), instructions: "bai-vua", schema: S, toolName: "content_revision", maxTokens: 10_000, timeoutMs: 150_000 })).mode).toBe("real");
  });
  it("15/12: bản Batch bị cắt cụt → xếp lại Batch MỘT lần với trần gấp đôi, không bao giờ rơi xuống gọi đồng bộ", async () => {
    process.env.BATCH_MIN_WAIT_SEC = "0";
    const batchReqs: { custom_id: string; params: { max_tokens: number } }[] = [];
    let sync = 0, n = 0;
    const ab = await fakeServer((req, body, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      if (req.method === "POST" && req.url === "/v1/messages") { sync++; res.end(JSON.stringify(msg({ answer: "sync" }))); return; }
      if (req.method === "POST" && req.url === "/v1/messages/batches") { n++; batchReqs.push(...JSON.parse(body).requests); res.end(JSON.stringify({ id: `mb_${n}`, processing_status: "in_progress" })); return; }
      const m = req.url?.match(/^\/v1\/messages\/batches\/(mb_\d+)$/);
      if (m) { res.end(JSON.stringify({ id: m[1], processing_status: "ended", results_url: `${ab.url}/results/${m[1]}` })); return; }
      const r = req.url?.match(/^\/results\/mb_(\d+)$/);
      if (r) {
        const it = batchReqs[Number(r[1]) - 1];
        res.end(JSON.stringify({ custom_id: it.custom_id, result: { type: "succeeded", message: msg({}, { stop_reason: "max_tokens", usage: { input_tokens: 100, output_tokens: it.params.max_tokens } }) } }));
      }
    });
    process.env.ANTHROPIC_API_BASE = ab.url;
    const root = (await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: "test", runKey: "cut-batch" }))).rootId;
    try {
      const args = { orgId: org, taskId: root, maxCostVnd: 100000, config: { ...(await cfg("A04")), batch_allowed: true }, instructions: "sua-bai-chuyen-gia", schema: S, toolName: "content_revision", batch: true, deep: true, maxTokens: 26_000, timeoutMs: 150_000 };
      await expect(generateStructured(args)).rejects.toBeInstanceOf(DeferredToBatch);
      await processBatches();
      expect(await count("kmc.llm_batch_items where status = 'failed' and error like 'OUTPUT_TRUNCATED:%'")).toBe(1);
      await expect(generateStructured(args)).rejects.toBeInstanceOf(DeferredToBatch); // xếp lại batch, không gọi đồng bộ
      await processBatches();
      expect(batchReqs.map((x) => x.params.max_tokens)).toEqual([26_000, 52_000]);
      const e = await generateStructured(args).catch((x) => x); // cắt lần hai → dừng, cần người
      expect(e.code).toBe("OUTPUT_TRUNCATED");
      expect(sync).toBe(0);
      expect(await count("kmc.cost_reservations where status in ('unknown','reserved')")).toBe(0);
    } finally {
      await withOrg(ctxOf(org), (c) => c.query("update kmc.tasks set status = 'cancelled' where root_id = $1", [root]));
      await ab.close();
      process.env.ANTHROPIC_API_BASE = llm.url;
    }
  });
  it("15/12: lô Batch không nộp được vì hết hạn mức → chờ hạn mức (lỗi BUDGET_EXCEEDED), không rơi xuống gọi đồng bộ rồi bị chặn", async () => {
    const root = (await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: "test", runKey: "budget-batch" }))).rootId;
    try {
      const args = { orgId: org, taskId: root, maxCostVnd: 100000, config: { ...(await cfg("A04")), batch_allowed: true }, instructions: "het-han-muc", schema: S, toolName: "content_revision", batch: true, deep: true, maxTokens: 26_000, timeoutMs: 150_000 };
      await expect(generateStructured(args)).rejects.toBeInstanceOf(DeferredToBatch);
      // lúc nộp lô, giữ chỗ bị từ chối (như batch.ts ghi): lỗi ngân sách, không phải lỗi Batch
      const fail = () => withOrg(ctxOf(org), (c) => c.query("update kmc.llm_batch_items set status = 'failed', error = 'BUDGET_EXCEEDED:ai:agent:A04:day', done_at = now() where task_id = $1 and status = 'pending'", [root]));
      await fail();
      await expect(generateStructured(args)).rejects.toBeInstanceOf(DeferredToBatch); // xếp lại lô, không OUTPUT_TOO_LONG_SYNC
      await fail();
      // hạn mức thật sự không đủ → báo đúng lỗi ngân sách ngày (runner tự chạy lại sau 0 giờ), không giữ chỗ nào còn treo
      await withOrg(ctxOf(org), (c) => c.query("update kmc.budgets set limit_amount = spent + reserved + 1 where scope = 'ai:agent:A04:day' and period_start = kmc.budget_period('ai:agent:A04:day')"));
      const e = await generateStructured(args).catch((x) => x);
      expect(String(e.message)).toMatch(/BUDGET_EXCEEDED:ai:agent:A04:day/);
      expect(seen.length).toBe(0);
      expect(await count("kmc.cost_reservations where status in ('unknown','reserved')")).toBe(0);
    } finally {
      await approveBudget(org, 100000);
      await withOrg(ctxOf(org), (c) => c.query("update kmc.tasks set status = 'cancelled' where root_id = $1", [root]));
    }
  });
  it("15/12: hết thời gian chờ → mã PROVIDER_TIMEOUT rõ ràng, việc dừng (không tự chạy lại lượt gọi sẽ lại quá giờ)", async () => {
    const slow = await fakeServer((_r, _b, res) => { setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(msg({ answer: "muon" }))); }, 1500); });
    process.env.ANTHROPIC_API_BASE = slow.url;
    try {
      const e = await generateStructured({ orgId: org, taskId: null, maxCostVnd: 100000, config: { ...(await cfg()), max_tokens: 20 }, instructions: "cham", schema: S, toolName: "slow_call", timeoutMs: 300 }).catch((x) => x);
      expect(e.code).toBe("PROVIDER_TIMEOUT");
      // Chi phí vẫn "chưa rõ" (giữ cơ chế chặn của CEO); đối soát ngay để các test sau không bị khóa.
      const rid = (await q<{ id: string }>(org, "select id from kmc.cost_reservations where status = 'unknown'"))[0].id;
      await withOrg(ctxOf(org), (c) => c.query("select kmc.reconcile_reservation($1, 0)", [rid]));
    } finally {
      await slow.close();
      process.env.ANTHROPIC_API_BASE = llm.url;
    }
    expect(explainError("PROVIDER_TIMEOUT: …")).toContain("không tự chạy lại");
    expect(explainError("OUTPUT_TOO_LONG_SYNC: …")).toContain("KHÔNG gọi AI");
  });
  it("model nhận ngày hôm nay nhưng khóa cache không đổi theo ngày", async () => {
    await gen("ngay");
    expect(JSON.stringify(seen[0].messages)).toMatch(/Hôm nay là \d\d\/\d\d\/\d{4}/);
    seen = [];
    expect((await gen("ngay")).mode).toBe("cache_hit");
  });
  it("kết quả cache không hợp schema → bỏ, gọi lại (không chặn việc)", async () => {
    await gen("cache-hong");
    await withOrg(ctxOf(org), (c) => c.query("update kmc.llm_cache set output = '{\"x\":1}'"));
    seen = [];
    expect((await gen("cache-hong")).mode).toBe("real");
  });
  it("lỗi định dạng nhẹ được sửa trước khi loại kết quả", () => {
    const js = z.toJSONSchema(z.object({ list: z.array(z.object({ s: z.enum(["fail", "warn"]), e: z.string().optional() })) }));
    expect(coerceToSchema({ list: '[{"s":"FAIL","e":null}]' }, js)).toEqual({ list: [{ s: "fail" }] });
    expect(coerceToSchema({ list: "không phải json" }, js)).toEqual({ list: "không phải json" });
    // 08/12/2026 (AI thật): danh sách bị gói thành chuỗi JSON hỏng → lấy lại mục nguyên vẹn, bỏ mục cụt, không bịa thêm
    const list = z.toJSONSchema(z.object({ list: z.array(z.object({ a: z.string() })) })) as object;
    expect(coerceToSchema({ list: '[{"a":"dòng 1\ndòng 2"},{"a":"có \\"ngoặc\\" và {"},{"a":"cụt' }, list)).toEqual({ list: [{ a: "dòng 1\ndòng 2" }, { a: 'có "ngoặc" và {' }] });
    expect(coerceToSchema({ list: '[{"a":"x"}]\n</companies>' }, list)).toEqual({ list: [{ a: "x" }] });
    expect(coerceToSchema({ list: '[{\\"a\\":\\"x\\"}]</p>' }, list)).toEqual({ list: [{ a: "x" }] });
    expect(coerceToSchema({ list: "không có mục nào" }, list)).toEqual({ list: "không có mục nào" });
    // 08/12/2026 (AI thật trên máy chủ thử): trường có thể null có giới hạn độ dài vẫn phải được cắt, null vẫn giữ null
    const nul = z.toJSONSchema(z.object({ note: z.string().max(10).nullable().optional(), url: z.string().max(50).nullable() }), { io: "input" }) as object;
    expect(coerceToSchema({ note: "0123456789ABCDEF", url: null }, nul)).toEqual({ note: "012345678…", url: null });
  });
  it("lô Batch đang chờ quá 30 phút không bị coi là 'không rõ chi phí'; lượt gọi treo thì có", async () => {
    const [a, b] = await withOrg(ctxOf(org), async (c) => {
      const mk = async () => (await c.query("select kmc.reserve_budget_v2(array['ai:day','ai:month'], '{}', 10, null) id")).rows[0].id as string;
      const ids = [await mk(), await mk()];
      await c.query("insert into kmc.llm_batches (org_id, provider, model, external_id, status, reservation_id) values ($1,'anthropic','fake','msgbatch_1','submitted',$2)", [org, ids[0]]);
      await c.query("update kmc.cost_reservations set created_at = now() - interval '2 hours' where id = any($1)", [ids]);
      return ids;
    });
    await withSystem("kmc_worker", (c) => c.query("select kmc.flag_stale_reservations(30)"));
    const st = Object.fromEntries((await q<{ id: string; status: string }>(org, "select id, status from kmc.cost_reservations where id = any($1)", [[a, b]])).map((x) => [x.id, x.status]));
    expect(st[a]).toBe("reserved");
    expect(st[b]).toBe("unknown");
  });
  it("chi phí không rõ thật: báo CEO một lần bằng tiếng Việt, không lặp vô hạn; đối soát xong việc tự chạy tiếp", async () => {
    const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10", params: { request: "xin chào hỏi linh tinh" }, createdBy: "test", runKey: "unk" }));
    await drain();
    const t = () => q<{ status: string; last_error: string }>(org, "select status, last_error from kmc.tasks where id = $1", [run.rootId]);
    expect((await t())[0]).toMatchObject({ status: "blocked" });
    const n = await q<{ title: string; body: string; link: string }>(org, "select title, body, link from kmc.notifications where kind = 'ceo_decision'");
    expect(n.length).toBe(1);
    expect(n[0].body).toContain("KHÔNG phải hết ngân sách");
    expect(n[0].link).toBe("/settings#budget");
    expect(await count("kmc.approvals where action_type = 'escalation'")).toBe(0);
    await a01SweepEscalations(org);
    expect((await t())[0].status).toBe("blocked"); // chưa đối soát thì không chạy lại vô ích
    const rid = (await q<{ id: string }>(org, "select id from kmc.cost_reservations where status = 'unknown'"))[0].id;
    await withOrg(ctxOf(org), (c) => c.query("select kmc.reconcile_reservation($1, 35)", [rid]));
    expect(await withOrg(ctxOf(org), resumeAfterReconcile)).toBe(1);
    expect((await t())[0].status).toBe("queued");
  });
  it("mã lỗi được diễn giải cho người không làm kỹ thuật", () => {
    expect(explainError("Bị chặn (BUDGET_EXCEEDED): BUDGET_EXCEEDED:ai:day")).toContain("trong ngày");
    expect(explainError("BUDGET_EXCEEDED:ai:agent:A04:day")).toContain("A04");
    expect(explainError("HTTP 400: credit balance is too low")).toContain("hết tiền");
    expect(explainError("SCHEMA_INVALID")).toBeNull();
  });
});

const claim = (p: Partial<ApprovedClaim> = {}): ApprovedClaim => ({ id: "c1", code: "C", claim_type: "test_result", statement: "Cáp KAVIX F120 2×1,5 mm² đạt thử nghiệm theo IEC 60331-21:1999 tại Quatest 1", standard_ref: "IEC 60331-21:1999", status: "approved", valid_until: null, product_sku: null, ...p });
const qa = (body: string) => runQaRules({ title: "Tiêu đề bài viết", body: body + " Nhận báo giá KAVIX. " + "Nội dung hữu ích cho nhà thầu. ".repeat(15), meta: { cta: "x", meta_title: "Chọn cáp cho hệ thống báo cháy", meta_description: "Cách chọn cáp. ".repeat(7) }, claim_ids: ["c1"], claims: [claim()], knownUrls: [], allowedHosts: ["kavix.vn"], otherBodies: [] }).findings.filter((f) => f.severity === "fail");

describe("Chất lượng bài viết", () => {
  it("tiêu chuẩn phải khớp đúng số: claim IEC 60331-21 không che cho IEC 60331-2", () => {
    expect(qa("Đạt IEC 60331-21:1999.").length).toBe(0);
    expect(qa("Đạt IEC 60331-21.").length).toBe(0);
    expect(qa("Đạt IEC 60331-2 theo mẫu.").map((f) => f.rule)).toEqual(["R1_STANDARD_NO_CLAIM"]);
    expect(qa("Dòng KAVIX F120 dùng cho báo cháy.").length).toBe(0);
  });
  it("câu chữ nội bộ không được lọt ra bài công khai, và tự xóa được", () => {
    const bad = "> **Ghi chú nguồn dữ liệu:** Phần sản phẩm và claim trong bài dựa trên hồ sơ SKU đã duyệt của KAVIX.\n\nĐoạn tốt còn lại.";
    const f = qa(bad);
    expect(f.length).toBeGreaterThan(0);
    expect(f.every((x) => x.rule === "R12_INTERNAL")).toBe(true);
    expect(autoFix(bad, f, { text: "x", url: null })).toBe("Đoạn tốt còn lại.");
    for (const x of ["**Suy luận:** Nên chọn cáp theo nhóm mạch.", "**Cần xác minh:** Yêu cầu từng mạch.", "Ghi chú biên tập: bài chưa hoàn chỉnh.", "Các số liệu đó chưa có trong bộ dữ liệu đã duyệt của KAVIX."]) expect(qa(x).map((f) => f.rule), x).toContain("R12_INTERNAL");
    expect(qa("Bản vẽ phải được cơ quan PCCC thẩm duyệt. Hồ sơ thiết kế đã được chủ đầu tư chấp thuận.").length).toBe(0);
  });
  it("BMS là quản lý tòa nhà: bài giải thích thành 'quản lý pin' bị loại", () => {
    expect(qa("Hệ thống quản lý pin (BMS) gồm nhiều mạch đo.").map((f) => f.rule)).toEqual(["R13_TERM"]);
    expect(qa("Hệ thống quản lý tòa nhà (BMS) gồm nhiều mạch đo.").length).toBe(0);
  });
  it("bài đã trả tiền không bị bỏ vì meta dài quá vài ký tự; bỏ thẻ H1 trùng tiêu đề", () => {
    const d = cleanDraft({ title: "Cáp chống cháy cho loa PA/VA", meta_title: "m ".repeat(60), meta_description: "n ".repeat(200), slug: "Cáp Chống Cháy", body_markdown: "\n# Tiêu đề\n\nNội dung" }, "cáp");
    expect(d.meta_title.length).toBeLessThanOrEqual(65);
    expect(d.meta_description.length).toBeLessThanOrEqual(158);
    expect(d.slug).toBe("cap-chong-chay");
    expect(d.body_markdown).toBe("Nội dung");
  });
  it("markdown → HTML: bảng, danh sách số, trích dẫn, link an toàn", () => {
    const h = renderMarkdownToHtml('## A\n| M | N |\n|---|---|\n| 1 | **2** |\n\n1. x\n\n2. y\n\n> q\n\n[a](https://kavix.vn/"onx) <script>');
    expect(h).toContain("<figure class=\"wp-block-table\" style=\"overflow-x:auto\"><table><thead><tr><th>M</th><th>N</th></tr></thead><tbody>\n<tr><td>1</td><td><strong>2</strong></td></tr>\n</tbody></table></figure>");
    expect(h).toContain("<ol>\n<li>x</li>\n<li>y</li>\n</ol>");
    expect(h).toContain("<blockquote>\n<p>q</p>\n</blockquote>");
    expect(h).not.toContain('"onx');
    expect(h).not.toContain("<script>");
  });
  it("không đề xuất các bài na ná chủ đề", () => {
    expect(similarTopic("cáp tín hiệu chống cháy cho hệ thống báo cháy", "cách chọn cáp tín hiệu chống cháy cho công trình")).toBe(true);
    expect(similarTopic("cáp tín hiệu chống cháy cho hệ thống báo cháy", "làm đại lý dây cáp điện chống cháy")).toBe(false);
  });
});

describe("Ý kiến người duyệt tới được Agent", () => {
  const good = "Cáp tín hiệu dùng cho hệ thống báo cháy cần chọn đúng cấu trúc theo thiết kế. ".repeat(8) + "\n\nNhận báo giá KAVIX.";
  async function article(runKey: string) {
    return withOrg(ctxOf(org), async (c) => {
      const run = await createWorkflowRun(c, { orgId: org, workflowId: "W03", params: { keyword: `bài ${runKey}` }, createdBy: "test", runKey });
      await c.query("update kmc.tasks set status = 'running' where root_id = $1", [run.rootId]);
      await c.query("update kmc.tasks set status = 'succeeded' where root_id = $1", [run.rootId]);
      const item = await createContentItem(c, org, { channel: "website", keyword: `bài ${runKey}`, title: "Bài viết thử nghiệm", task_id: run.taskIds.draft, created_by: "agent:A04" });
      const v = await addVersion(c, org, item.id, { title: "Bài viết thử nghiệm", body: Array.from({ length: 12 }, (_x, k) => `Cáp ${runKey}${k} dùng cho phòng ${runKey}${k * 7} cần chọn đúng cấu trúc.`).join(" ") + "\n\nNhận báo giá KAVIX.", meta: { cta: "Nhận báo giá KAVIX" }, claim_ids: [] }, "agent:A04");
      await runContentQa(c, org, v.id, "agent:A10");
      const ap = await requestApproval(c, { orgId: org, actionType: "publish_website", targetType: "content_item", targetId: item.id, hash: v.hash, scope: { wp_status: "draft", env: "staging" }, summary: "x", requestedByAgent: "A01" });
      return { run, item, v, ap };
    });
  }
  const decide = (id: string, d: "approved" | "rejected", note: string, hash: string) => withOrg(ctxOf(org), (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, id, d, note, hash));

  it("từ chối bài kèm lý do → A04 gọi AI sửa đúng lý do → QA → gửi duyệt lại", async () => {
    await withOrg(ctxOf(org), (c) => c.query("update kmc.tasks set status = 'cancelled' where status = 'queued'"));
    const a = await article("sua-theo-y-ceo");
    await decide(a.ap.id, "rejected", "Bài chung chung, thêm ví dụ công trình cụ thể", a.v.hash);
    replies = [() => msg({ title: "Bài viết đã sửa theo ý CEO", body_markdown: "Ví dụ công trình: " + good }), () => msg({ findings: [] })];
    await drain();
    expect(seen[0].tools[0].name).toBe("content_revision");
    expect(JSON.stringify(seen[0].messages)).toContain("thêm ví dụ công trình cụ thể");
    const v2 = await withOrg(ctxOf(org), (c) => latestVersion(c, a.item.id));
    expect(v2.version).toBe(2);
    expect(v2.title).toBe("Bài viết đã sửa theo ý CEO");
    expect(await count("kmc.approvals where target_id = $1 and status = 'pending' and artifact_hash = $2", [a.item.id, v2.hash])).toBe(1);
  });
  it("lỗi do AI kiểm duyệt nêu cũng phải sửa thật (trước đây trả lại y nguyên rồi bị chặn)", async () => {
    const a = await article("loi-ai-review");
    await withOrg(ctxOf(org), async (c) => {
      await c.query("insert into kmc.tasks (org_id, root_id, workflow_id, step_key, agent_id, title, objective, input_json, created_by, due_at, max_cost_vnd, idempotency_key, qa_rounds) values ($1,$2,'W03','revise','A04','Sửa','Sửa',$3,'agent:A10', now() + interval '1 hour', 30000, 'air:rev', 1)",
        [org, a.run.rootId, JSON.stringify({ qa_findings: [{ rule: "AI_REVIEW", severity: "fail", message: "Suy rộng sang HOMESAFE" }, { rule: "AI_REVIEW", severity: "warn", message: "góp ý nhỏ" }] })]);
    });
    replies = [() => msg({ body_markdown: "Đã sửa. " + good })];
    await drain();
    expect(seen.length).toBe(1);
    expect(JSON.stringify(seen[0].messages)).toContain("Suy rộng sang HOMESAFE");
    expect((await withOrg(ctxOf(org), (c) => latestVersion(c, a.item.id))).body).toContain("Đã sửa.");
  });
  it("14/12: AI trả lại y nguyên bài → A04 không tạo bản giống hệt, dừng và báo cần người (không chạy QA lại vô ích)", async () => {
    const a = await article("sua-y-nguyen");
    const before = await withOrg(ctxOf(org), (c) => latestVersion(c, a.item.id));
    await withOrg(ctxOf(org), async (c) => {
      await c.query("insert into kmc.tasks (org_id, root_id, workflow_id, step_key, agent_id, title, objective, input_json, created_by, due_at, max_cost_vnd, idempotency_key, qa_rounds) values ($1,$2,'W03','revise','A04','Sửa','Sửa',$3,'agent:A10', now() + interval '1 hour', 30000, 'same:rev', 1)",
        [org, a.run.rootId, JSON.stringify({ qa_findings: [{ rule: "AI_REVIEW", severity: "fail", message: "Câu này sai kỹ thuật" }] })]);
    });
    replies = [() => msg({ title: before.title, body_markdown: before.body })];
    await drain();
    const after = await withOrg(ctxOf(org), (c) => latestVersion(c, a.item.id));
    expect(after.version).toBe(before.version);
    const t = await q<{ status: string; summary: string }>(org, "select status, output_json->>'summary' summary from kmc.tasks where idempotency_key = 'same:rev'");
    expect(t[0].status).toBe("blocked");
    expect(t[0].summary).toMatch(/không sửa được bài/);
    expect((await q<{ status: string }>(org, "select status from kmc.content_items where id = $1", [a.item.id]))[0].status).toBe("blocked");
  });
  it("14/12: vòng chỉnh theo góp ý của bài đã đạt mà không đổi gì → giữ bản đã đạt, việc không bị chặn", async () => {
    const a = await article("gop-y-y-nguyen");
    const before = await withOrg(ctxOf(org), (c) => latestVersion(c, a.item.id));
    await withOrg(ctxOf(org), async (c) => {
      await c.query("insert into kmc.tasks (org_id, root_id, workflow_id, step_key, agent_id, title, objective, input_json, created_by, due_at, max_cost_vnd, idempotency_key, qa_rounds) values ($1,$2,'W03','revise','A04','Sửa','Sửa',$3,'agent:A10', now() + interval '1 hour', 30000, 'polish:rev', 1)",
        [org, a.run.rootId, JSON.stringify({ polish: true, qa_findings: [{ rule: "AI_REVIEW", severity: "fail", message: "Có thể thêm ví dụ" }] })]);
    });
    replies = [() => msg({ title: before.title, body_markdown: before.body })];
    await drain();
    expect((await withOrg(ctxOf(org), (c) => latestVersion(c, a.item.id))).version).toBe(before.version);
    expect((await q<{ status: string }>(org, "select status from kmc.tasks where idempotency_key = 'polish:rev'"))[0].status).toBe("succeeded");
    expect((await q<{ status: string }>(org, "select status from kmc.content_items where id = $1", [a.item.id]))[0].status).not.toBe("blocked");
  });
  it("duyệt kèm 'viết bổ sung' → vẫn tạo bản nháp, đồng thời A04 nhận việc viết thêm; duyệt thường thì không", async () => {
    const a = await article("duyet-bo-sung");
    await decide(a.ap.id, "approved", "Bài viết hời hợt chưa chuyên sâu kĩ thuật, viết bổ sung.\r\nDuyệt nội dung chính", a.v.hash);
    expect(await count("kmc.outbox where target_id = $1", [a.item.id])).toBe(1);
    expect(await count("kmc.tasks where idempotency_key = $1", [`reject:${a.ap.id}:revise`])).toBe(1);
    await withOrg(ctxOf(org), (c) => c.query("update kmc.tasks set status = 'cancelled' where status = 'queued'"));
    const b = await article("duyet-thuong");
    await decide(b.ap.id, "approved", "Đồng ý, cho lên web", b.v.hash);
    expect(await count("kmc.tasks where idempotency_key = $1", [`reject:${b.ap.id}:revise`])).toBe(0);
  });
  it("'hủy bài' thì dừng hẳn, không viết lại", async () => {
    const a = await article("huy-bai");
    await decide(a.ap.id, "rejected", "Hủy bài này, trùng chủ đề", a.v.hash);
    expect((await q<{ status: string }>(org, "select status from kmc.content_items where id = $1", [a.item.id]))[0].status).toBe("cancelled");
    expect(await count("kmc.tasks where root_id = $1 and status = 'queued'", [a.run.rootId])).toBe(0);
  });
  it("ghi chú khi duyệt đề xuất được chuyển cho Agent viết bài; 'ok/duyệt' thì không", async () => {
    expect(instructionFrom("Duyệt")).toBeNull();
    const plan = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: "test", runKey: "plan-src" }));
    const ap = await withOrg(ctxOf(org), (c) => requestApproval(c, { orgId: org, actionType: "run_plan", targetType: "task", targetId: plan.rootId, hash: "h", scope: { workflow_id: "W03", params: { keyword: "cáp điều khiển cho BMS" } }, summary: "x", requestedByAgent: "A01" }));
    await decide(ap.id, "approved", "Đồng ý. Bài phải chuẩn SEO, rà soát kỹ", "h");
    const t = await q<{ note: string }>(org, "select input_json->>'ceo_note' note from kmc.tasks where step_key = 'brief' and idempotency_key = $1", [`approval:${ap.id}:brief`]);
    expect(t[0].note).toContain("chuẩn SEO");
  });
});

describe("Khách hàng mới không bị bỏ sót", () => {
  it("chưa có tài khoản Sales → CEO được báo (có email)", async () => {
    const r = await withOrg(ctxOf(org), (c) => ingestInboundLead(c, org, "website_form", "h", { event_id: "evt-123456", form: "rfq", contact_name: "Anh A", phone: "0900000001", need: "Báo giá 2000 m F120", consent: true } as never));
    const n = await q<{ title: string; body: string; link: string; user_id: string }>(org, "select title, body, link, user_id from kmc.notifications where kind = 'lead_unassigned'");
    expect(n).toMatchObject([{ user_id: ceo, link: `/crm/leads/${r.leadId}` }]);
    expect(n[0].title).toContain("Yêu cầu báo giá");
    expect(n[0].body).toContain("2000 m");
  });
});
