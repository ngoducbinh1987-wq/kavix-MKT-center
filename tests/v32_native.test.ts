/* KMC V3.2 Native — A01 = Claude nguyên bản + ngữ cảnh + công cụ thật. Kiểm: vòng gọi công cụ (giả lập API Anthropic, có sổ chi phí,
   giữ chỗ ngân sách), công cụ có kiểm soát (quyền, trần, phê duyệt, chống trùng, chạy thử), bộ nhớ, điều hành chủ động, so sánh với Claude nguyên bản. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, drain, approveBudget, asDefiner, fakeServer } from "./helpers";
import { createWorkflowRun } from "@/core/workflows";
import { detectDomains, complexity } from "@/v32/intent";
import { a01Tools, type Evidence } from "@/v32/tools";
import { runAgentLoop } from "@/core/ai/agent_loop";
import { evidenceLines } from "@/v32/native";
import { remember, recall, dueForReview } from "@/v32/memory";
import { scheduleOps, dailySignals } from "@/v32/ops";
import { startExam, examSummary } from "@/v32/exam";
import { EXAM_CASES } from "@/v32/exam_cases";
import { rulePlan, seoIntent } from "@/agents/research_director";
import { stripAccents } from "@/lib/util";

const ADS_REQ = "CEO đã duyệt chạy Google Ads tìm kiếm: 50.000 đ/ngày, test 10 ngày (tối đa 500.000 đ). A03 lập kế hoạch chiến dịch để CEO duyệt trước khi bật: nhóm từ khóa sát sản phẩm cho nhà thầu PCCC/ELV (vd cáp báo cháy, cáp chống cháy, cáp tín hiệu chống cháy, cáp không chứa halogen)";

describe("lỗi P0 11/12 (duyệt Google Ads → mở bài SEO)", () => {
  it("cách cũ không còn coi Google Ads là SEO; nhận diện mảng đúng", () => {
    expect(seoIntent(stripAccents(ADS_REQ))).toBe(false);
    expect(rulePlan(ADS_REQ).workflows.map((w) => w.workflow_id)).not.toContain("W03");
    expect(detectDomains(ADS_REQ)).toContain("google_ads");
    expect(detectDomains(ADS_REQ)).not.toContain("seo_content");
    expect(seoIntent(stripAccents("viết bài seo cho website"))).toBe(true);
    expect(complexity("Lập kế hoạch phát triển thị trường 90 ngày cho cáp F120", ["strategy"])).toBe(3);
  });
  it("đề so sánh gọn: 12 tình huống bắt buộc + 7 yêu cầu thật", () => {
    expect(EXAM_CASES.filter((x) => x.bat_buoc)).toHaveLength(12);
    expect(EXAM_CASES.filter((x) => x.id.startsWith("R"))).toHaveLength(7);
  });
});

let org: string, ceo: string;
const W10 = async (key: string, request = "x") => withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10", params: { request }, createdBy: `user:${ceo}`, ownerUserId: ceo, runKey: key }));
const toolsFor = (taskId: string, ev: Evidence[], dry = false) => a01Tools({ orgId: org, taskId, ownerUserId: ceo, actor: "agent:A01", dry, evidence: ev, db: (fn) => withOrg(ctxOf(org, "agent:A01"), fn) });
const call = async (taskId: string, ev: Evidence[], name: string, input: Record<string, unknown>, dry = false) => toolsFor(taskId, ev, dry).find((t) => t.name === name)!.run(input) as Promise<Record<string, unknown>>;

beforeAll(async () => {
  process.env.AI_MODE = "mock";
  org = await resetDb();
  ceo = await makeUser(org, "ceo@v32.vn", "ceo");
  await makeUser(org, "sales@v32.vn", "sales");
  await approveBudget(org);
  await asDefiner(async (c) => {
    await c.query(`insert into kmc.ad_entities (org_id, platform, level, external_id, campaign_external_id, name, status, meta) values
      ($1,'google','campaign','111','111','KAVIX F120 Search','PAUSED','{"budget_id":"9","daily_budget_vnd":33000}'),
      ($1,'meta','campaign','222','222','KAVIX Tin nhắn','ACTIVE','{"objective":"OUTCOME_ENGAGEMENT"}')`, [org]);
    for (const [scope, lim] of [["ads:google:day", 100000], ["ads:google:month", 700000]] as const)
      await c.query(`insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by) values ($1,$2,$3,kmc.budget_period($2),'user:test') on conflict do nothing`, [org, scope, lim]);
  });
});
afterAll(async () => { delete process.env.AI_MODE; await closePool(); });

describe("công cụ của A01 — kiểm soát nằm ở công cụ", () => {
  it("đọc số thật; chạy thử không tạo gì; làm thật: phiếu bật quảng cáo, không vượt trần, giao việc không trùng, giao người, xin CEO quyết, ghi nhớ", async () => {
    const t = await W10("tools-1");
    const ev: Evidence[] = [];
    const ads = await call(t.rootId, ev, "xem_quang_cao", { ky: "7-ngay", chi_tiet: true });
    expect((ads.chien_dich as unknown[]).length).toBe(2);
    expect(Object.keys(ads.nen_tang as object)).toEqual(["google", "facebook"]);
    expect((await call(t.rootId, ev, "xem_crm", { loai: "tong_quan" })).qua_han_sla).toBe(0);

    // Chạy thử: không có gì được tạo.
    const dry: Evidence[] = [];
    await call(t.rootId, dry, "quang_cao", { nen_tang: "google", hanh_dong: "bat", ma_chien_dich: "111", ly_do: "thử" }, true);
    await call(t.rootId, dry, "giao_viec", { quy_trinh: "W15", tham_so: { province: "Bắc Giang", category: "nha_thau_pccc" }, ly_do: "thử" }, true);
    expect(dry.map((e) => e.status)).toEqual(["dry", "dry"]);
    expect(await q(org, "select 1 from kmc.ad_actions")).toHaveLength(0);
    expect(await q(org, "select 1 from kmc.tasks where workflow_id = 'W15'")).toHaveLength(0);

    // Vượt trần CEO đã duyệt → từ chối; bật trong trần → phiếu duyệt (chưa chi tiền).
    expect((await call(t.rootId, ev, "quang_cao", { nen_tang: "google", hanh_dong: "bat", ma_chien_dich: "111", ngan_sach_ngay: 500000, ly_do: "x" })).tu_choi).toMatch(/vượt trần/);
    const on = await call(t.rootId, ev, "quang_cao", { nen_tang: "google", hanh_dong: "bat", ma_chien_dich: "111", ngan_sach_ngay: 50000, ly_do: "CEO duyệt thử 10 ngày" });
    expect(on.phieu_duyet).toBeTruthy();
    expect((await q<{ status: string; kind: string }>(org, "select status, kind from kmc.ad_actions"))[0]).toMatchObject({ status: "proposed", kind: "enable" });
    await call(t.rootId, ev, "quang_cao", { nen_tang: "google", hanh_dong: "tu_khoa_phu_dinh", ma_chien_dich: "111", tu_khoa: ["tuyển dụng", "việc làm"], ly_do: "cắt lãng phí" });
    expect(await q(org, "select 1 from kmc.ad_actions where kind = 'add_negative_keyword'")).toHaveLength(2);

    const g1 = await call(t.rootId, ev, "giao_viec", { quy_trinh: "W15", tham_so: { province: "Bắc Giang", category: "nha_thau_pccc" }, ly_do: "tìm nhà thầu" });
    expect(g1.da_giao).toBe(true);
    expect((await call(t.rootId, ev, "giao_viec", { quy_trinh: "W15", tham_so: { province: "Bắc Giang", category: "nha_thau_pccc" }, ly_do: "lặp" })).trung).toBe(true);
    expect((await call(t.rootId, ev, "giao_viec", { quy_trinh: "W03", tham_so: {}, ly_do: "thiếu" })).tu_choi).toContain("keyword");
    expect((await q<{ parent_id: string }>(org, "select parent_id from kmc.tasks where workflow_id = 'W15' and id = root_id"))[0].parent_id).toBe(t.rootId);

    await call(t.rootId, ev, "giao_nguoi", { vai_tro: "sales", viec: "Gọi 10 khách hạng Vàng", han: "13/12/2026" });
    const ap = await call(t.rootId, ev, "xin_ceo_quyet", { van_de: "Chiết khấu đại lý 12%?", phuong_an: ["10%", "12%"], khuyen_nghi: "10% kèm thưởng doanh số" });
    expect((await q<{ action_type: string }>(org, "select action_type from kmc.approvals where id = $1", [ap.phieu]))[0].action_type).toBe("escalation");
    await call(t.rootId, ev, "ghi_nho", { loai: "decision", noi_dung: "Thử Google 50.000 đ/ngày × 10 ngày", nguon: "ceo", danh_gia_sau_ngay: 10 });
    expect((await q(org, "select 1 from kmc.exec_memory where kind = 'decision'"))).toHaveLength(1);

    const lines = evidenceLines(ev).join("\n");
    expect(lines).toContain("VIỆC ĐÃ LÀM");
    expect(lines).toContain("CHỜ ANH DUYỆT");
    expect(lines).toContain("Gọi 10 khách hạng Vàng");
  });
});

describe("vòng gọi công cụ gốc (API Anthropic giả lập)", () => {
  it("Claude gọi công cụ → nhận kết quả → trả lời; mỗi lượt có sổ chi phí, giữ/chốt ngân sách, dùng cache", async () => {
    const llm = await fakeServer((_req, body, res, hit) => {
      const b = JSON.parse(body);
      res.setHeader("content-type", "application/json");
      if (hit === 1) {
        expect(b.tools.some((x: { name: string }) => x.name === "xem_viec")).toBe(true);
        expect(b.system[0].cache_control).toEqual({ type: "ephemeral" });
        res.end(JSON.stringify({ id: "m1", stop_reason: "tool_use", content: [{ type: "text", text: "Em xem việc đang kẹt." }, { type: "tool_use", id: "tu1", name: "xem_viec", input: { trang_thai: ["blocked"] } }], usage: { input_tokens: 5000, output_tokens: 200, cache_creation_input_tokens: 3000 } }));
      } else {
        expect(b.messages.at(-1).content[0].type).toBe("tool_result");
        res.end(JSON.stringify({ id: "m2", stop_reason: "end_turn", content: [{ type: "text", text: "Không có việc nào bị chặn. Em giữ nguyên kế hoạch." }], usage: { input_tokens: 300, output_tokens: 120, cache_read_input_tokens: 8000 } }));
      }
    });
    process.env.AI_MODE = "real"; process.env.ANTHROPIC_API_BASE = llm.url; process.env.ANTHROPIC_API_KEY = "test-key";
    await asDefiner((c) => c.query(`insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, cache_read_usd_per_mtok, cache_write_usd_per_mtok, source_ref, verified_by) values ($1,'anthropic','claude-sonnet-5-5',2,10,26500,0.1,2.5,'test','test') on conflict do nothing`, [org]));
    try {
      const t = await W10("loop-1");
      const ev: Evidence[] = [];
      const r = await runAgentLoop({ orgId: org, taskId: t.rootId, agentId: "A01", purpose: "a01_native_assign", provider: "anthropic", model: "claude-sonnet-5-5", system: "sys", context: "ctx", request: "Có việc nào kẹt không?", tools: toolsFor(t.rootId, ev), maxCostVnd: 20000 });
      expect(r.text).toContain("Không có việc nào bị chặn");
      expect(r.turns).toBe(2);
      expect(r.trace.map((x) => x.name)).toEqual(["xem_viec"]);
      expect(r.cacheReadTokens).toBe(8000);
      const calls = await q<{ tier: string; mode: string; cost_vnd: string }>(org, "select tier, mode, cost_vnd from kmc.llm_calls where task_id = $1", [t.rootId]);
      expect(calls).toHaveLength(2);
      expect(calls.every((x) => x.tier === "native" && x.mode === "real" && Number(x.cost_vnd) > 0)).toBe(true);
      expect((await q(org, "select 1 from kmc.cost_reservations where status = 'reserved'"))).toHaveLength(0);
    } finally {
      process.env.AI_MODE = "mock"; delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_BASE; await llm.close();
    }
  });
});

describe("vòng gọi công cụ: lượt bị cắt cụt không có chữ (lỗi R04 16/12)", () => {
  it("max_tokens + rỗng → 1 lượt cứu chỉ chữ, không suy nghĩ mở rộng; không trả câu rỗng", async () => {
    const seen: { tool_choice?: unknown; thinking?: unknown; last: string }[] = [];
    const llm = await fakeServer((_req, body, res, hit) => {
      const b = JSON.parse(body);
      seen.push({ tool_choice: b.tool_choice, thinking: b.thinking, last: b.messages.at(-1).role });
      res.setHeader("content-type", "application/json");
      if (hit === 1) res.end(JSON.stringify({ id: "t1", stop_reason: "max_tokens", content: [{ type: "thinking", thinking: "…", signature: "x" }], usage: { input_tokens: 4000, output_tokens: 12000 } }));
      else res.end(JSON.stringify({ id: "t2", stop_reason: "end_turn", content: [{ type: "text", text: "Kế hoạch tăng truy cập: 3 việc." }], usage: { input_tokens: 4000, output_tokens: 300 } }));
    });
    process.env.AI_MODE = "real"; process.env.ANTHROPIC_API_BASE = llm.url; process.env.ANTHROPIC_API_KEY = "test-key";
    await asDefiner((c) => c.query(`insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, cache_read_usd_per_mtok, cache_write_usd_per_mtok, source_ref, verified_by) values ($1,'anthropic','claude-sonnet-5-5',2,10,26500,0.1,2.5,'test','test') on conflict do nothing`, [org]));
    try {
      const t = await W10("loop-trunc");
      const r = await runAgentLoop({ orgId: org, taskId: t.rootId, agentId: "A01", purpose: "a01_native_assign", provider: "anthropic", model: "claude-sonnet-5-5", deep: true, system: "sys", context: "ctx", request: "Tăng truy cập web", tools: toolsFor(t.rootId, []), maxCostVnd: 30000, maxTurns: 1 });
      expect(r.text).toBe("Kế hoạch tăng truy cập: 3 việc.");
      expect(r.turns).toBe(2);
      expect(seen[1].tool_choice).toEqual({ type: "none" });
      expect((seen[1].thinking as { type?: string } | undefined)?.type).not.toBe("enabled");
      expect(seen[1].last).toBe("user"); // khối bị cắt không được gửi lại
    } finally {
      process.env.AI_MODE = "mock"; delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_BASE; await llm.close();
    }
  });
});

describe("A01 nhận việc (W10) bằng Claude nguyên bản", () => {
  it("bật bộ não: không mở bài SEO cho yêu cầu quảng cáo; báo cáo nhận việc gửi CEO; lưu nhật ký công cụ", async () => {
    await asDefiner((c) => c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'a01_brain','{"enabled":true}','approved','test') on conflict (org_id, key) do update set value = excluded.value`, [org]));
    const run = await W10("brain-ads", ADS_REQ);
    for (let i = 0; i < 20; i++) { const st = (await q<{ status: string }>(org, "select status from kmc.tasks where id = $1", [run.rootId]))[0].status; if (!["queued", "running"].includes(st)) break; await drain(1); }
    expect((await q<{ status: string }>(org, "select status from kmc.tasks where id = $1", [run.rootId]))[0].status).toBe("succeeded");
    expect(await q(org, "select 1 from kmc.tasks r join kmc.tasks c on c.root_id = r.root_id where r.parent_id = $1 and c.workflow_id = 'W03'", [run.rootId])).toHaveLength(0);
    expect(await q(org, "select 1 from kmc.artifacts where kind = 'a01_native' and task_id = $1", [run.rootId])).toHaveLength(1);
    const n = await q<{ body: string }>(org, "select n.body from kmc.notifications n join kmc.users u on u.id = n.user_id where u.role = 'ceo' and n.link = $1", [`/tasks/${run.rootId}`]);
    expect(n[0].body).toContain("A01");
  });
});

describe("bộ nhớ, điều hành chủ động, so sánh", () => {
  it("bộ nhớ: chỉ đạo CEO nhớ ngay; bài học tự rút ra chờ kiểm chứng; quyết định đến hạn đánh giá", async () => {
    await withOrg(ctxOf(org), async (c) => {
      await remember(c, org, { kind: "principle", text: "Không giảm giá khi chưa xác minh tin đối thủ", source: "ceo", by: "test" });
      const l = await remember(c, org, { kind: "lesson", text: "Quảng cáo tin nhắn cần Sales trả lời trong 15 phút", source: "a01", by: "test", evidence: ["x1"] });
      expect((await c.query("select status from kmc.exec_memory where id = $1", [l.id])).rows[0].status).toBe("candidate");
      await remember(c, org, { kind: "lesson", text: "Quảng cáo tin nhắn cần Sales trả lời trong 15 phút", source: "a01", by: "test", evidence: ["x2"] });
      expect((await c.query("select status from kmc.exec_memory where id = $1", [l.id])).rows[0].status).toBe("active");
      expect((await recall(c, "quảng cáo tin nhắn sales trả lời")).map((g) => g.text)).toEqual(expect.arrayContaining(["Không giảm giá khi chưa xác minh tin đối thủ", "Quảng cáo tin nhắn cần Sales trả lời trong 15 phút"]));
      expect((await dueForReview(c, new Date(Date.now() + 20 * 86400_000))).map((d) => d.text)).toContain("Thử Google 50.000 đ/ngày × 10 ngày");
    });
  });
  it("dò bất thường bằng code; lịch chạy mỗi kỳ một lần; nạp chỉ đạo CEO vào bộ nhớ một lần", async () => {
    await asDefiner((c) => c.query(`insert into kmc.leads (org_id, source, stage, sla_due_at, contact_name, created_at) values ($1,'website','new', now() - interval '2 hours','X', now() - interval '30 hours')`, [org]));
    expect((await withOrg(ctxOf(org), (c) => dailySignals(c))).map((x) => x.area)).toContain("sales");
    const at = new Date("2026-12-14T00:55:00Z"); // thứ Hai 07:55 VN
    expect(await withOrg(ctxOf(org), (c) => scheduleOps(c, org, at))).toBe(2);
    expect(await withOrg(ctxOf(org), (c) => scheduleOps(c, org, at))).toBe(0);
    expect((await q<{ n: number }>(org, "select count(*)::int n from kmc.exec_memory where created_by = 'system:a01-seed'"))[0].n).toBeGreaterThanOrEqual(15);
    await drain(10);
    const rv = await q<{ status: string }>(org, "select status from kmc.tasks where workflow_id = 'W25'");
    expect(rv.every((x) => x.status === "succeeded")).toBe(true);
  });
  it("so sánh A01 với Claude nguyên bản: cùng công cụ chạy thử, giám khảo chấm mù, không tác động thật", async () => {
    const adsBefore = (await q(org, "select 1 from kmc.ad_actions")).length;
    expect(await withOrg(ctxOf(org), (c) => startExam(c, org, { batch: "t1", caseIds: ["R07"], by: "test" }))).toBe(1);
    await drain(10);
    const s = await withOrg(ctxOf(org), (c) => examSummary(c, "t1"));
    expect(s.cases).toBe(1);
    expect(s.contestants.map((x) => x.who).sort()).toEqual(["a01", "direct"]);
    expect((await q(org, "select 1 from kmc.ad_actions")).length).toBe(adsBefore);
  });
});

describe("V3.2 sửa sau lần chạy thật đầu tiên", () => {
  it("clip không cắt giữa số điện thoại", async () => {
    const { clip } = await import("@/v32/tools");
    const s = "Mỗi bài có nút gọi/Zalo 0965 639 719 và liên kết nội bộ về trang F120";
    const out = clip(s, 34);
    expect(out.endsWith("…")).toBe(true);
    expect(out).not.toMatch(/0965 639 7…|0965 639…/);
    expect(clip("ngắn", 50)).toBe("ngắn");
  });
});
