/* KMC V3.2 — A01 Executive Brain: nhận diện mục tiêu, danh mục năng lực, kiểm tra kế hoạch, thực thi có bằng chứng,
   bộ nhớ điều hành, điều hành chủ động, thi tuyển. Postgres thật, AI ở chế độ mô phỏng (không có khóa API trong kiểm thử). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, drain, approveBudget, asDefiner } from "./helpers";
import { createWorkflowRun } from "@/core/workflows";
import { detectDomains, stepAligned, complexity } from "@/v32/intent";
import { CAPABILITIES, catalogText, type CapStatus } from "@/v32/registry";
import { checkPlan, executePlan, renderBrief, mockPlan, type BrainT } from "@/v32/brain";
import { remember, recall, dueForReview } from "@/v32/memory";
import { scheduleOps, dailySignals } from "@/v32/ops";
import { startExam, examSummary } from "@/v32/exam";
import { EXAM_CASES } from "@/v32/exam_cases";
import { rulePlan, seoIntent } from "@/agents/research_director";
import { rulePlan as legacyRulePlan } from "@/v32/legacy_a01";
import { stripAccents } from "@/lib/util";

const ADS_REQ = "CEO đã duyệt chạy Google Ads tìm kiếm: 50.000 đ/ngày, test 10 ngày (tối đa 500.000 đ). A03 lập kế hoạch chiến dịch để CEO duyệt trước khi bật: nhóm từ khóa sát sản phẩm cho nhà thầu PCCC/ELV (vd cáp báo cháy, cáp chống cháy, cáp tín hiệu chống cháy, cáp không chứa halogen)";

describe("nhận diện mục tiêu (lỗi 11/12: duyệt Google Ads → mở bài SEO)", () => {
  it("yêu cầu Google Ads là quảng cáo, không phải SEO", () => {
    const d = detectDomains(ADS_REQ);
    expect(d).toContain("google_ads");
    expect(d).not.toContain("seo_content");
    expect(seoIntent(stripAccents(ADS_REQ))).toBe(false);
    expect(rulePlan(ADS_REQ).workflows.map((w) => w.workflow_id)).not.toContain("W03");
    // Bản đông cứng (điểm gốc) vẫn giữ lỗi cũ — để đo đúng trước/sau.
    expect(legacyRulePlan(ADS_REQ).clarifications.join(" ")).toContain("từ khóa mục tiêu cho bài viết");
  });
  it("SEO, Facebook, quảng cáo chung, hỏi tình hình", () => {
    expect(detectDomains("Viết bài SEO về cáp tín hiệu chống cháy")).toContain("seo_content");
    expect(seoIntent(stripAccents("viết bài seo cho website"))).toBe(true);
    expect(detectDomains("Facebook Ads tiêu tiền mà không thấy khách")).toEqual(expect.arrayContaining(["meta_ads"]));
    expect(detectDomains("chạy quảng cáo cho F120")).toEqual(expect.arrayContaining(["google_ads", "meta_ads"]));
    expect(detectDomains("ok em")).toEqual([]);
    expect(complexity("Lập kế hoạch phát triển thị trường 90 ngày cho cáp F120", ["strategy"])).toBe(3);
    expect(complexity("ok em", [])).toBe(0);
  });
  it("bước kế hoạch lệch mảng bị bắt", () => {
    expect(stepAligned(["google_ads"], ["seo_content"])).toBe(false);
    expect(stepAligned(["google_ads"], ["google_ads"])).toBe(true);
    expect(stepAligned(["google_ads"], ["reporting"])).toBe(true);
    expect(stepAligned([], ["seo_content"])).toBe(true);
  });
  it("danh mục năng lực: id duy nhất, có quảng cáo, giao người, ghi nhớ", () => {
    const ids = CAPABILITIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ["ads.google.enable", "ads.meta.pause", "content.fix_stuck", "human.task", "memory.remember"]) expect(ids).toContain(id);
    expect(catalogText()).toContain("ads.google.create_f120");
    for (const c of CAPABILITIES.filter((x) => x.kind === "workflow")) expect(c.workflow).toMatch(/^W\d\d$/);
  });
  it("đề thi: ≥ 50 tình huống, đủ 12 tình huống bắt buộc, mã không trùng", () => {
    expect(EXAM_CASES.length).toBeGreaterThanOrEqual(50);
    expect(EXAM_CASES.filter((x) => x.bat_buoc)).toHaveLength(12);
    expect(new Set(EXAM_CASES.map((x) => x.id)).size).toBe(EXAM_CASES.length);
  });
});

let org: string, ceo: string;
const allOk = (): Record<string, CapStatus> => Object.fromEntries(CAPABILITIES.map((c) => [c.id, { id: c.id, available: true }]));
const plan = (steps: BrainT["ke_hoach"], extra: Partial<BrainT> = {}): BrainT => ({ ...mockPlan("x", [], { chien_dich: [] } as never), ke_hoach: steps, ...extra });
const step = (nang_luc: string, tham_so: Record<string, unknown> = {}) => ({ nang_luc, tham_so, muc_dich: "kiểm thử", chi_so: "lead", han: "12/12/2026" });
const fakeTask = (id: string) => ({ orgId: org, task: { id, owner_user_id: ceo } as never });

beforeAll(async () => {
  process.env.AI_MODE = "mock";
  org = await resetDb();
  ceo = await makeUser(org, "ceo@v32.vn", "ceo");
  await makeUser(org, "mkt@v32.vn", "marketing");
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

describe("kiểm tra kế hoạch trước khi chạy", () => {
  it("việc SEO cho yêu cầu Google Ads → không tự chạy; bật quảng cáo → cần CEO duyệt; vượt trần / thiếu tham số / không có trong danh mục → bỏ", async () => {
    const p = plan([step("content.seo_article", { keyword: "cáp không chứa halogen" }), step("ads.google.enable", { campaign_id: "111" }),
      step("ads.google.set_budget", { campaign_id: "111", daily_budget_vnd: 500000 }), step("ads.google.pause", {}), step("viet.bai.bay")]);
    const r = await withOrg(ctxOf(org), (c) => checkPlan(c, p, ADS_REQ, allOk()));
    const v = Object.fromEntries(r.steps.map((s) => [s.cap.id, s]));
    expect(v["content.seo_article"].verdict).toBe("approval");
    expect(v["content.seo_article"].reason).toContain("Không khớp mục tiêu");
    expect(v["ads.google.enable"].verdict).toBe("approval");
    expect(v["ads.google.set_budget"]).toMatchObject({ verdict: "skip" });
    expect(v["ads.google.set_budget"].reason).toContain("vượt trần");
    expect(v["ads.google.pause"].reason).toContain("Thiếu tham số");
    expect(r.warnings.join(" ")).toContain("viet.bai.bay");
  });
  it("năng lực thiếu điều kiện thật (vd chưa có quyền Basic) → không đưa vào chạy", async () => {
    const st = allOk(); st["ads.google.keyword_research"] = { id: "ads.google.keyword_research", available: false, reason: "Google chưa cấp quyền Basic" };
    const r = await withOrg(ctxOf(org), (c) => checkPlan(c, plan([step("ads.google.keyword_research")]), ADS_REQ, st));
    expect(r.steps[0]).toMatchObject({ verdict: "skip", reason: "Google chưa cấp quyền Basic" });
  });
});

describe("thực thi có bằng chứng", () => {
  it("chạy khô không tạo gì; chạy thật: phiếu bật quảng cáo, giao việc không trùng, giao người, ghi nhớ", async () => {
    const t = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10", params: { request: "x" }, createdBy: `user:${ceo}`, runKey: "exec-1" }));
    const p = plan([step("ads.google.enable", { campaign_id: "111" }), step("dealer.discover", { province: "Bắc Giang", category: "nha_thau_pccc" }),
      step("human.task", { role: "sales", what: "Gọi 10 khách hạng Vàng", due: "13/12/2026" }), step("memory.remember", { kind: "decision", text: "Mọi báo giá gửi khách phải có CEO duyệt" })]);
    const checked = await withOrg(ctxOf(org), (c) => checkPlan(c, p, "Bật chiến dịch Google, tìm nhà thầu Bắc Giang, giao Sales gọi khách", allOk()));
    const before = (await q<{ n: number }>(org, "select count(*)::int n from kmc.tasks"))[0].n;
    const dry = await withOrg(ctxOf(org), (c) => executePlan(c, fakeTask(t.rootId), checked.steps, { dry: true, request: "x" }));
    expect(dry.every((e) => e.status === "dry")).toBe(true);
    expect((await q<{ n: number }>(org, "select count(*)::int n from kmc.tasks"))[0].n).toBe(before);
    expect((await q(org, "select 1 from kmc.ad_actions"))).toHaveLength(0);

    const ev = await withOrg(ctxOf(org), (c) => executePlan(c, fakeTask(t.rootId), checked.steps, { request: "x" }));
    const by = Object.fromEntries(ev.map((e) => [e.step, e]));
    expect(by["ads.google.enable"].status).toBe("approval");
    expect(by["ads.google.enable"].link).toMatch(/\/approvals\//);
    expect((await q<{ kind: string; status: string }>(org, "select kind, status from kmc.ad_actions"))[0]).toMatchObject({ kind: "enable", status: "proposed" });
    expect(by["dealer.discover"]).toMatchObject({ status: "done", workflowId: "W15" });
    expect(by["human.task"].status).toBe("human");
    expect(by["memory.remember"].status).toBe("done");
    expect((await q<{ text: string; source: string }>(org, "select text, source from kmc.exec_memory where kind = 'decision'"))[0]).toMatchObject({ source: "ceo" });
    // Chạy lại cùng kế hoạch → không tạo việc/phiếu trùng.
    const ev2 = await withOrg(ctxOf(org), (c) => executePlan(c, fakeTask(t.rootId), checked.steps, { request: "x" }));
    expect(ev2.find((e) => e.step === "dealer.discover")?.status).toBe("duplicate");
    expect((await q(org, "select 1 from kmc.ad_actions"))).toHaveLength(1);
    // Báo cáo: "đã làm" chỉ từ bằng chứng; phiếu chờ duyệt nằm ở "cần anh quyết".
    const lines = renderBrief(p, ev).join("\n");
    expect(lines).toContain("VIỆC ĐÃ THỰC HIỆN");
    expect(lines).toContain("CẦN ANH QUYẾT");
    expect(lines).not.toMatch(/\b(ads|dealer|human)\.[a-z_.]+/);
  });
});

describe("A01 nhận việc bằng bộ não mới (W10)", () => {
  it("bật bộ não: duyệt chạy Google Ads → kế hoạch quảng cáo, KHÔNG mở bài SEO; báo cáo nhận việc gửi CEO", async () => {
    await asDefiner((c) => c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'a01_brain','{"enabled":true}','approved','test')
      on conflict (org_id, key) do update set value = excluded.value`, [org]));
    const run = await withOrg(ctxOf(org, `user:${ceo}`), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10", params: { request: ADS_REQ }, createdBy: `user:${ceo}`, ownerUserId: ceo, runKey: "brain-ads" }));
    for (let i = 0; i < 20; i++) { const st = (await q<{ status: string }>(org, "select status from kmc.tasks where id = $1", [run.rootId]))[0].status; if (!["queued", "running"].includes(st)) break; await drain(1); }
    const kids = await q<{ workflow_id: string }>(org, "select distinct c.workflow_id from kmc.tasks r join kmc.tasks c on c.root_id = r.root_id where r.parent_id = $1", [run.rootId]);
    expect(kids.map((k) => k.workflow_id)).not.toContain("W03");
    const art = (await q<{ body: { checked: { cap: string; verdict: string }[] } }>(org, "select body from kmc.artifacts where kind = 'a01_brain' and task_id = $1", [run.rootId]))[0];
    expect(art.body.checked.map((x) => x.cap)).toEqual(expect.arrayContaining(["ads.report", "ads.google.enable"]));
    const n = await q<{ body: string }>(org, "select n.body from kmc.notifications n join kmc.users u on u.id = n.user_id where u.role = 'ceo' and n.link = $1", [`/tasks/${run.rootId}`]);
    expect(n[0].body).toContain("VIỆC ĐÃ THỰC HIỆN");
    // Máy kiểm thử không có kết nối Google Ads → nói rõ chưa làm được và vì sao, không nhận là đã làm.
    expect(n[0].body).toContain("Chưa cấu hình kết nối Google Ads");
  });
});

describe("bộ nhớ điều hành", () => {
  it("quyết định CEO nhớ ngay; bài học A01 tự rút ra chờ kiểm chứng, đủ 2 bằng chứng mới áp dụng; đến hạn đánh giá kết quả", async () => {
    await withOrg(ctxOf(org), async (c) => {
      await remember(c, org, { kind: "principle", text: "Không giảm giá khi chưa xác minh tin đối thủ", source: "ceo", by: "test" });
      const l1 = await remember(c, org, { kind: "lesson", text: "Quảng cáo tin nhắn cần Sales trả lời trong 15 phút", source: "a01", by: "test", evidence: ["x1"] });
      expect((await c.query("select status from kmc.exec_memory where id = $1", [l1.id])).rows[0].status).toBe("candidate");
      await remember(c, org, { kind: "lesson", text: "Quảng cáo tin nhắn cần Sales trả lời trong 15 phút", source: "a01", by: "test", evidence: ["x2"] });
      expect((await c.query("select status from kmc.exec_memory where id = $1", [l1.id])).rows[0].status).toBe("active");
      await remember(c, org, { kind: "decision", text: "Thử Google 50.000 đ/ngày", source: "a01", by: "test", reviewInDays: 0 });
      const got = await recall(c, "quảng cáo tin nhắn sales trả lời");
      expect(got.map((g) => g.text)).toEqual(expect.arrayContaining(["Không giảm giá khi chưa xác minh tin đối thủ", "Quảng cáo tin nhắn cần Sales trả lời trong 15 phút"]));
      expect((await dueForReview(c, new Date(Date.now() + 60_000))).map((d) => d.text)).toContain("Thử Google 50.000 đ/ngày");
    });
  });
});

describe("A01 chủ động điều hành", () => {
  it("dò bất thường bằng code; lịch chạy chỉ khi bộ não bật, mỗi ngày một lần", async () => {
    await asDefiner((c) => c.query(`insert into kmc.leads (org_id, source, stage, sla_due_at, contact_name, created_at) values ($1,'website','new', now() - interval '2 hours','X', now() - interval '30 hours')`, [org]));
    const s = await withOrg(ctxOf(org), (c) => dailySignals(c));
    expect(s.map((x) => x.area)).toContain("sales");
    const at = new Date("2026-12-14T00:55:00Z"); // thứ Hai 07:55 VN
    expect(await withOrg(ctxOf(org), (c) => scheduleOps(c, org, at))).toBe(2); // ngày + tuần
    expect(await withOrg(ctxOf(org), (c) => scheduleOps(c, org, at))).toBe(0);
    expect(await withOrg(ctxOf(org), (c) => scheduleOps(c, org, new Date("2026-12-15T00:10:00Z")))).toBe(0); // 07:10 chưa tới giờ
  });
});

describe("thi tuyển A01", () => {
  it("một tình huống: 3 thí sinh chạy khô, giám khảo chấm mù, bảng điểm tổng hợp; không tạo việc thật, không chi tiền", async () => {
    const adsBefore = (await q(org, "select 1 from kmc.ad_actions")).length;
    const n = await withOrg(ctxOf(org), (c) => startExam(c, org, { batch: "test-1", caseIds: ["B01"], by: "test" }));
    expect(n).toBe(1);
    await drain(10);
    const sum = await withOrg(ctxOf(org), (c) => examSummary(c, "test-1"));
    expect(sum.cases).toBe(1);
    expect(sum.contestants.map((x) => x.who).sort()).toEqual(["a01", "direct", "legacy"]);
    expect(sum.contestants.every((x) => x.avg !== null)).toBe(true);
    expect((await q(org, "select 1 from kmc.ad_actions")).length).toBe(adsBefore);
    const kids = await q<{ n: number }>(org, "select count(*)::int n from kmc.tasks where workflow_id not in ('W26','W10','W15','W25')");
    expect(kids[0].n).toBe(0);
  });
});
