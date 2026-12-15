/* KMC 2.0 — kiểm thử nghiệp vụ Autonomous Engine + CRM (dữ liệu tạo trong DB test, không dùng MOCK làm bằng chứng). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, approveBudget } from "./helpers";
import { runEngine, unprocessedProspectUrls } from "@/core/engine/engine";
import { scoreLead, productFit, nextActionFor } from "@/core/crm/score";
import { splitWeek, weekStart, elapsedFraction } from "@/core/engine/goals";
import { guessCategory } from "@/core/dealer/normalize";

let orgId: string;
let ceo: string;
const set = (key: string, value: unknown) => withOrg(ctxOf(orgId), (c) => c.query(
  `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,$2,$3,'approved','test') on conflict (org_id, key) do update set value = excluded.value`,
  [orgId, key, JSON.stringify(value)]));
const count = async (sql: string, p: unknown[] = []) => Number((await q<{ n: string }>(orgId, sql, p))[0].n);

beforeAll(async () => {
  orgId = await resetDb();
  ceo = await makeUser(orgId, "ceo@kavix.test", "ceo", { salesLead: true });
  await set("acting_roles", { sales: "ceo" });
  await set("dealer_targets", { primary: ["Ninh Bình", "Phú Thọ", "Hà Nội", "Bắc Ninh", "Thái Nguyên"], secondary: [] });
  await approveBudget(orgId, 2_000_000);
});
afterAll(async () => { await closePool(); });

describe("Chấm điểm lead và sản phẩm phù hợp (rule, không AI)", () => {
  it("RFQ nhà thầu PCCC ở tỉnh mục tiêu, có SĐT, nhu cầu rõ → nóng, F120, bước tiếp là gọi xác minh", () => {
    const s = scoreLead({ lead_type: "rfq", stage: "new", province: "Ninh Bình", need: "Cần 2.000 m cáp báo cháy chống cháy cho nhà xưởng", product_interest: null,
      contact_phone: "0912345678", contact_email: null, company_name: "Cty PCCC An Phát", last_activity_at: new Date() }, ["Ninh Bình"]);
    expect(s.score).toBeGreaterThanOrEqual(70);
    expect(s.band).toBe("nóng");
    expect(s.product_fit).toEqual(["F120"]);
    expect(nextActionFor("new", s.product_fit, true)?.action).toMatch(/Gọi xác minh/);
  });
  it("Lead liên hệ chung, ngoài tỉnh, không SĐT → lạnh; bước tiếp là bổ sung liên hệ (không tự gọi khách)", () => {
    const s = scoreLead({ lead_type: "contact", stage: "new", province: "Cà Mau", need: "hỏi", product_interest: null, contact_phone: null, contact_email: "a@b.vn" }, ["Ninh Bình"]);
    expect(s.band).toBe("lạnh");
    expect(nextActionFor("new", s.product_fit, false)?.action).toMatch(/Bổ sung/);
  });
  it("Nhận diện nhà thầu BMS, nhà thầu điện; sản phẩm phù hợp đúng dòng", () => {
    expect(guessCategory("Công ty TNHH giải pháp BMS và tòa nhà thông minh")).toBe("nha_thau_bms");
    expect(guessCategory("Công ty xây lắp điện Phú Thọ")).toBe("nha_thau_dien");
    expect(productFit("nha_thau_bms", "")).toEqual(["F120", "CTRL"]);
    expect(productFit("doi_thi_cong", "thi công điện nhà phố")).toEqual(["HOMESAFE"]);
    expect(nextActionFor("won", ["F120"], true)).toBeNull();
  });
});

describe("Mục tiêu tháng → tuần (A01 tự chia)", () => {
  it("chia theo số ngày của tuần nằm trong tháng, làm tròn lên", () => {
    expect(weekStart("2026-12-07")).toBe("2026-12-07");          // thứ Hai
    expect(splitWeek(4, "2026-12-01", "2026-11-30")).toBe(1);     // tuần 30/11–06/12: 6 ngày tháng 12
    expect(splitWeek(100, "2026-12-01", "2026-12-07")).toBe(23);  // 7/31 × 100 = 22,6 → 23
    expect(elapsedFraction("month", "2026-12-01", new Date("2026-12-16T17:00:00Z"))).toBeCloseTo(16 / 31, 2);
  });
});

describe("Autonomous Engine", () => {
  it("Không có việc → không tạo việc, không gọi AI; chạy lại trong 15 phút thì bỏ qua", async () => {
    const now = new Date("2026-12-03T03:00:00Z");
    const r = await runEngine(orgId, { force: true, now });
    expect(r.ran).toBe(true);
    expect(r.workflows_created).toBe(0);
    expect(await count("select count(*) n from kmc.tasks")).toBe(0);
    expect(await count("select count(*) n from kmc.llm_calls")).toBe(0);
    expect(await count("select count(*) n from kmc.goals where period = 'month'")).toBe(9);
    const again = await runEngine(orgId, { now: new Date(now.getTime() + 5 * 60_000) });
    expect(again.ran).toBe(false);
    const run = (await q<{ llm_calls: number }>(orgId, "select llm_calls from kmc.engine_runs order by started_at desc limit 1"))[0];
    expect(run.llm_calls).toBe(0);
  });

  it("Lead quá hạn → nhắc Sales (CEO tạm phụ trách) đúng 1 lần; lead chuyển bước → sự kiện tự đóng", async () => {
    const lead = (await q<{ id: string }>(orgId, `insert into kmc.leads (org_id, lead_type, stage, source, province, need, contact_phone, contact_name, sla_due_at, sales_owner)
       values ($1,'rfq','new','website_form','Phú Thọ','Cần cáp chống cháy cho hệ thống báo cháy','0987654321','Anh Nam', now() - interval '2 hours', $2) returning id`, [orgId, ceo]))[0].id;
    await runEngine(orgId, { force: true });
    await runEngine(orgId, { force: true });
    expect(await count("select count(*) n from kmc.notifications where user_id = $1 and title like 'Lead quá hạn%'", [ceo])).toBe(1);
    const l = (await q<{ lead_score: number; product_fit: string[]; next_action: string }>(orgId, "select lead_score, product_fit, next_action from kmc.leads where id = $1", [lead]))[0];
    expect(l.lead_score).toBeGreaterThanOrEqual(70);
    expect(l.product_fit).toContain("F120");
    expect(l.next_action).toMatch(/Gọi xác minh/);
    await q(orgId, "update kmc.leads set stage = 'qualified', next_action_at = now() + interval '1 day' where id = $1", [lead]);
    await runEngine(orgId, { force: true });
    expect(await count("select count(*) n from kmc.events where kind = 'lead_sla_overdue' and status = 'done' and resolved_at is not null")).toBe(1);
  });

  it("Báo giá gửi > 3 ngày chưa phản hồi → nhắc theo dõi; mẫu gửi > 7 ngày → hỏi phản hồi", async () => {
    const lead = (await q<{ id: string }>(orgId, "select id from kmc.leads limit 1"))[0].id;
    await q(orgId, "insert into kmc.quotes (org_id, lead_id, quote_ref, status, sent_at, created_by) values ($1,$2,'BG-001','sent', now() - interval '4 days','user:test')", [orgId, lead]);
    await q(orgId, "insert into kmc.samples (org_id, lead_id, product_code, status, sent_at, created_by) values ($1,$2,'F120-KV15S2LZ','sent', now() - interval '8 days','user:test')", [orgId, lead]);
    await runEngine(orgId, { force: true });
    expect(await count("select count(*) n from kmc.notifications where title like 'Theo dõi báo giá BG-001%'")).toBe(1);
    expect(await count("select count(*) n from kmc.notifications where title like 'Hỏi phản hồi mẫu%'")).toBe(1);
  });

  it("Chủ đề kỹ thuật chưa có claim duyệt → không mở việc AI (không tốn tiền viết bài sẽ bị chặn)", async () => {
    await set("gsc_top_queries", { to: "2026-12-05", rows: [{ query: "cáp chống cháy cho hệ thống báo cháy", clicks: 2, impressions: 40, position: 12 }] });
    const r = await runEngine(orgId, { force: true, now: new Date("2026-12-19T03:00:00Z") });
    expect(r.workflows_created).toBe(0);
    expect(await count("select count(*) n from kmc.tasks where workflow_id = 'W03'")).toBe(0);
  });

  it("Bài viết chậm nhịp → tự mở W03 theo từ khóa Search Console, không trùng, tôn trọng trần/ngày", async () => {
    await set("gsc_top_queries", { to: "2026-12-05", rows: [{ query: "chọn dây điện an toàn cho nhà phố", clicks: 2, impressions: 40, position: 12 }] });
    const now = new Date("2026-12-20T03:00:00Z");
    const r1 = await runEngine(orgId, { force: true, now });
    expect(r1.workflows_created).toBe(1);
    const brief = await q<{ input_json: { keyword: string } }>(orgId, "select input_json from kmc.tasks where workflow_id = 'W03' and step_key = 'brief'");
    expect(brief).toHaveLength(1);
    expect(brief[0].input_json.keyword).toBe("chọn dây điện an toàn cho nhà phố");
    const r2 = await runEngine(orgId, { force: true, now });             // cùng ngày: sự kiện đã có → không tạo thêm
    expect(r2.workflows_created).toBe(0);
    expect(await count("select count(*) n from kmc.tasks where workflow_id = 'W03' and step_key = 'brief'")).toBe(1);
    expect(await count("select count(*) n from kmc.a01_decisions where action = 'launch' and reason like 'Engine:%' and detail->>'workflow' = 'W03'")).toBe(1);
  });

  it("Chi AI vượt nhịp tháng → không mở việc dùng AI (ghi skipped_budget)", async () => {
    await q(orgId, "update kmc.budgets set spent = limit_amount * 0.9 where scope = 'ai:month'");
    await q(orgId, "update kmc.tasks set status = 'cancelled' where workflow_id = 'W03'");
    const r = await runEngine(orgId, { force: true, now: new Date("2026-12-21T03:00:00Z") });
    expect(r.workflows_created).toBe(0);
    expect(r.skipped_budget).toBeGreaterThanOrEqual(1);
    await q(orgId, "update kmc.budgets set spent = 0 where scope = 'ai:month'");
  });

  it("Doanh nghiệp tiềm năng chậm nhịp → W02 chỉ với URL nguồn chưa xử lý", async () => {
    await set("prospect_sources", { urls: ["https://example.vn/danh-ba-1", "https://example.vn/danh-ba-2"] });
    await q(orgId, `insert into kmc.companies (org_id, legal_name, normalized_name, province, category, status, created_by) values ($1,'Cty A','cty a','Hà Nội','dai_ly_pccc','new','test') returning id`, [orgId]);
    const coId = (await q<{ id: string }>(orgId, "select id from kmc.companies limit 1"))[0].id;
    await q(orgId, "insert into kmc.company_evidence (org_id, company_id, source_url, source_name, captured_at, fact, created_by) values ($1,$2,'https://example.vn/danh-ba-1','example',now(),'Đại lý PCCC','test')", [orgId, coId]);
    expect(await withOrg(ctxOf(orgId), (c) => unprocessedProspectUrls(c, 10))).toEqual(["https://example.vn/danh-ba-2"]);
    const r = await runEngine(orgId, { force: true, now: new Date("2026-12-22T03:00:00Z") });
    const w02 = await q<{ input_json: { company_urls: string[] } }>(orgId, "select input_json from kmc.tasks where workflow_id = 'W02' and step_key = 'prospect'");
    expect(r.workflows_created).toBeGreaterThanOrEqual(1);
    expect(w02[0].input_json.company_urls).toEqual(["https://example.vn/danh-ba-2"]);
    const co = (await q<{ product_fit: string[]; next_action: string }>(orgId, "select product_fit, next_action from kmc.companies where id = $1", [coId]))[0];
    expect(co.product_fit).toEqual(["F120"]);
    expect(co.next_action).toBeTruthy();
  });

  it("Engine không bao giờ tự liên hệ khách (không tạo outbox gửi ra ngoài)", async () => {
    expect(await count("select count(*) n from kmc.outbox")).toBe(0);
  });

  it("Tắt engine bằng cờ → không chạy", async () => {
    await set("autonomy_engine", { enabled: false });
    expect((await runEngine(orgId, { force: true })).ran).toBe(false);
    await set("autonomy_engine", { enabled: true });
  });
});

describe("Hàng đợi nhập doanh nghiệp có nguồn", () => {
  it("nhập 1 lần, gộp trùng, từ chối dòng thiếu URL nguồn, xóa bản sao dữ liệu sau khi nhập", async () => {
    await set("prospect_import_queue", { batches: [{ id: "b1", source: "test", rows: [
      { legal_name: "Công ty TNHH Điện Ninh Phát", province: "Ninh Bình", category: "dai_ly_vat_tu_dien", business_phone: "02293888999", description: "Phân phối dây cáp điện", source_url: "https://example.vn/ninh-phat", source_name: "example", captured_at: "2026-12-07" },
      { legal_name: "Công ty TNHH Điện Ninh Phát", province: "Ninh Bình", category: "dai_ly_vat_tu_dien", business_phone: "02293888999", description: "Phân phối dây cáp điện", source_url: "https://example.vn/ninh-phat-2", source_name: "example", captured_at: "2026-12-07" },
      { legal_name: "Công ty không nguồn", province: "Hà Nội", category: "dai_ly_pccc", source_url: null },
    ] }] });
    await runEngine(orgId, { force: true });
    await runEngine(orgId, { force: true });
    expect(await count("select count(*) n from kmc.companies where legal_name = 'Công ty TNHH Điện Ninh Phát'")).toBe(1);
    expect(await count("select count(*) n from kmc.companies where legal_name = 'Công ty không nguồn'")).toBe(0);
    const v = (await q<{ value: { batches: { done_at: string; rows: unknown[]; stats: { created: number; rejected: number } }[] } }>(orgId, "select value from kmc.org_settings where key = 'prospect_import_queue'"))[0].value;
    expect(v.batches[0].done_at).toBeTruthy();
    expect(v.batches[0].rows).toHaveLength(0);
    expect(v.batches[0].stats.rejected).toBe(1);
    const co = (await q<{ product_fit: string[]; next_action: string; tier: string }>(orgId, "select product_fit, next_action, tier from kmc.companies where legal_name = 'Công ty TNHH Điện Ninh Phát'"))[0];
    expect(co.product_fit.length).toBeGreaterThan(0);
    expect(co.next_action).toBeTruthy();
  });
});

describe("Tối ưu token: sửa bài theo đoạn", () => {
  it("áp đúng các đoạn; một đoạn không khớp → không áp gì (quay về viết lại cả bài)", async () => {
    const { applyEdits } = await import("@/agents/content");
    const body = "Cáp KAVIX là tốt nhất thị trường. Dùng cho hệ thống báo cháy.\n\nLiên hệ báo giá.";
    expect(applyEdits(body, [{ find: "là tốt nhất thị trường", replace: "phù hợp hệ thống báo cháy" }])).toEqual({ ok: true, text: "Cáp KAVIX phù hợp hệ thống báo cháy. Dùng cho hệ thống báo cháy.\n\nLiên hệ báo giá." });
    expect(applyEdits(body, [{ find: "là tốt nhất thị trường", replace: "" }, { find: "không có trong bài", replace: "x" }]).ok).toBe(false);
    expect(applyEdits(body, []).ok).toBe(false);
  });
});

describe("Benchmark thật (SQL chạy được trên dữ liệu thật)", () => {
  it("trả về nhóm trước/sau, không lỗi khi chưa có bài", async () => {
    const { realBenchmark } = await import("@/core/ai/benchmark-real");
    const r = await withOrg(ctxOf(orgId), (c) => realBenchmark(c));
    expect(r.before.label).toBe("Trước KMC 2.0");
    expect(typeof r.after.articles).toBe("number");
  });
});

describe("Tự cải tiến: bài học từ kết quả thật", () => {
  it("lỗi QA lặp lại >= 3 lần → bài học ứng viên → qua kiểm tra năng lực → áp dụng cho A04", async () => {
    const { collectLessons, promoteLessons, activeLessons } = await import("@/core/engine/learning");
    await withOrg(ctxOf(orgId), async (c) => {
      for (let i = 0; i < 3; i++)
        await c.query(`insert into kmc.qa_checks (org_id, artifact_type, artifact_ref, hash, rule_version, verdict, findings, mode, created_by)
                       values ($1,'content_version',gen_random_uuid(),'h${i}','v','fail',$2,'rules','test')`, [orgId, JSON.stringify([{ rule: "R3_ABSOLUTE", severity: "fail", message: "Từ tuyệt đối" }])]);
      await collectLessons(c, orgId);
      await collectLessons(c, orgId);   // chạy lại không đếm trùng
      const l = (await c.query("select support, status from kmc.lessons where scope = 'workflow:W03'")).rows[0];
      expect(l.support).toBe(3);
      expect(l.status).toBe("candidate");
      expect(await promoteLessons(c, orgId)).toBe(1);
      expect((await activeLessons(c, "workflow:W03"))[0]).toMatch(/từ tuyệt đối/);
    });
  });
  it("lead thua có lý do → bài học theo nhóm khách (chưa áp dụng khi mới 1 trường hợp)", async () => {
    const { collectLessons } = await import("@/core/engine/learning");
    await q(orgId, "insert into kmc.leads (org_id, lead_type, stage, source, lost_reason) values ($1,'rfq','lost','website_form','Giá cao hơn đối thủ')", [orgId]); // V4.2: nguồn 'test' giờ là lead thử nghiệm (is_test) → không sinh bài học
    await withOrg(ctxOf(orgId), (c) => collectLessons(c, orgId));
    const l = (await q<{ status: string; lesson: string }>(orgId, "select status, lesson from kmc.lessons where scope = 'segment:rfq'"))[0];
    expect(l.lesson).toBe("Thua vì: giá cao hơn đối thủ");
    expect(l.status).toBe("candidate");
  });
});

describe("Quyền: bảng KMC 2.0 cách ly theo tổ chức (RLS)", () => {
  it("tổ chức khác không đọc/ghi được mục tiêu, sự kiện, báo giá, bài học, kiểm tra năng lực", async () => {
    const { asDefiner } = await import("./helpers");
    const other = await asDefiner(async (c) => (await c.query("insert into kmc.organizations (slug, name) values ('other-org','Other') returning id")).rows[0].id as string);
    for (const t of ["goals", "events", "engine_runs", "quotes", "samples", "lessons", "agent_evals"]) {
      const n = await withOrg(ctxOf(other), async (c) => Number((await c.query(`select count(*) n from kmc.${t}`)).rows[0].n));
      expect(n, t).toBe(0);
    }
    await expect(withOrg(ctxOf(other), (c) => c.query("insert into kmc.goals (org_id, period, period_start, metric, source, created_by) values ($1,'month','2026-12-01','leads_new','ceo','x')", [orgId]))).rejects.toThrow();
  });
});

describe("Shared Intelligence: đúng mảng, ưu tiên đã xác minh", () => {
  it("việc kỹ thuật chỉ nhận tài liệu kỹ thuật/sản phẩm; ghi chú kỹ thuật đã duyệt tự là 'technical' + 'verified'", async () => {
    const { retrieveKnowledge } = await import("@/core/ai/context");
    const { asDefiner } = await import("./helpers");
    await asDefiner((c) => c.query(`insert into kmc.knowledge_docs (org_id, doc_type, title, body_text, source_ref, status, hash, uploaded_by) values
      ($1,'tech_note','Vỏ LSZH F120','Vỏ LSZH màu RAL 2004 cho F120 KAVIX','t1','approved','h1','test'),
      ($1,'competitor_note','Đối thủ X','Đối thủ X bán vỏ LSZH giá thấp','c1','approved','h2','test')`, [orgId]));
    const d = await q<{ domain: string; verification: string }>(orgId, "select domain, verification from kmc.knowledge_docs where source_ref = 't1'");
    expect(d[0]).toEqual({ domain: "technical", verification: "verified" });
    const tech = await withOrg(ctxOf(orgId), (c) => retrieveKnowledge(c, "vỏ LSZH", null, 5, 500, "technical"));
    expect(tech.map((x) => x.title)).toEqual(["Vỏ LSZH F120"]);
    const sales = await withOrg(ctxOf(orgId), (c) => retrieveKnowledge(c, "vỏ LSZH", null, 5, 500, "sales"));
    expect(sales.map((x) => x.title)).toContain("Đối thủ X");
  });
});

describe("QA hội tụ, không chặn nhầm claim đã duyệt", () => {
  it("đoạn chỉ chép số từ claim → không chặn; '120 phút' mượn số trong mã F120 → vẫn chặn", async () => {
    const { matchesApprovedClaim } = await import("@/agents/content");
    const claim = "Cấu tạo F120-KV15S2LZ (MES spec v1): 2 lõi, ruột đồng trần 30 sợi × Ø0,24 mm; cách điện silicone dày danh định 0,6 mm; vỏ LSZH 0,75 mm.";
    expect(matchesApprovedClaim("F120-KV15S2LZ: 2 lõi, ruột đồng trần 30 sợi × Ø0,24 mm; cách điện cao su silicone dày danh định 0,6 mm", claim)).toBe(true);
    expect(matchesApprovedClaim("Cáp F120 chịu lửa 120 phút", claim)).toBe(false);
    expect(matchesApprovedClaim("Cáp chịu nhiệt 950 °C", claim)).toBe(false);
    expect(matchesApprovedClaim("Chọn cáp phù hợp công trình", claim)).toBe(false);
  });
});

describe("QA delta sau khi sửa", () => {
  it("chỉ gửi đoạn đã đổi + lỗi vòng trước; viết lại >50% → chấm cả bài", async () => {
    const { qaDelta } = await import("@/agents/content");
    const prev = "Mở bài dài dòng giới thiệu chủ đề cáp chống cháy.\n\nĐoạn A về tiêu chuẩn.\n\nĐoạn B có lỗi 120 phút.\n\nKết luận và liên hệ KAVIX.";
    const cur = prev.replace("Đoạn B có lỗi 120 phút.", "Đoạn B đã sửa.");
    const d = qaDelta(prev, cur, [{ rule: "AI_REVIEW", severity: "fail", message: "Số 120 phút không có trong claim", excerpt: "120 phút" }, { rule: "AI_REVIEW", severity: "warn", message: "góp ý" }] as never);
    expect(d?.changed).toEqual(["Đoạn B đã sửa."]);
    expect(d?.previous_fails).toHaveLength(1);
    expect(qaDelta(prev, "Bài mới hoàn toàn khác.\n\nNội dung mới.", [])).toBeNull();
  });
});
