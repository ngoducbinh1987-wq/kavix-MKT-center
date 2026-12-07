/* KMC V2.1 — A07 tự tìm doanh nghiệp, thử nghiệm 30 ngày, bài học đo trên đầu ra thật, tiêu chí việc, chính sách cache. DB Postgres thật. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf } from "./helpers";
import { keepVerifiable, ingestDiscovered, pickTarget } from "@/agents/prospecting";
import { pilotStatus } from "@/core/engine/pilot";
import { measureLessonEffects } from "@/core/engine/learning";
import { cacheLikelyReused } from "@/core/ai/gateway";
import { createWorkflowRun } from "@/core/workflows";

let orgId: string;
let sales: string;
const set = (key: string, value: unknown) => withOrg(ctxOf(orgId), (c) => c.query(
  `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,$2,$3,'approved','test') on conflict (org_id, key) do update set value = excluded.value`, [orgId, key, JSON.stringify(value)]));

beforeAll(async () => {
  orgId = await resetDb();
  await makeUser(orgId, "ceo@kavix.test", "ceo");
  sales = await makeUser(orgId, "sales@kavix.test", "sales", { salesLead: true });
  await set("dealer_targets", { primary: ["Ninh Bình", "Phú Thọ", "Hà Nội", "Bắc Ninh", "Thái Nguyên"], secondary: [] });
});
afterAll(async () => { await closePool(); });

const found = {
  search_results: [{ url: "https://trangvangvietnam.com/listings/1-cty-pccc-an-khang.html", title: "PCCC An Khang" }, { url: "https://dienbacninh.vn/gioi-thieu", title: "Điện Bắc Ninh" }, { url: "https://cadivi.vn/x", title: "Cadivi" }],
  companies: [
    { legal_name: "Công ty TNHH PCCC An Khang", province: "Bắc Ninh", category: "nha_thau_pccc", business_phone: "02223 888 999", tax_code: "2301234567", address: "Từ Sơn, Bắc Ninh",
      evidence: "Thi công lắp đặt hệ thống báo cháy, chữa cháy cho nhà xưởng KCN", source_url: "https://trangvangvietnam.com/listings/1-cty-pccc-an-khang.html", approach: "Giới thiệu cáp F120 cho hệ báo cháy nhà xưởng" },
    { legal_name: "Công ty CP Điện Bắc Ninh", province: "Bắc Ninh", category: "dai_ly_vat_tu_dien", business_phone: "0912345678", evidence: "Phân phối dây cáp điện, thiết bị điện",
      source_url: "https://dienbacninh.vn/gioi-thieu", approach: "Đề xuất làm đại lý dây HOMESAFE" },
    { legal_name: "Công ty Bịa Đặt", province: "Bắc Ninh", category: "nha_thau_me", evidence: "?", source_url: "https://khong-co-trong-ket-qua.vn/x", approach: "?" },
    { legal_name: "Cadivi Bắc Ninh", province: "Bắc Ninh", category: "dai_ly_vat_tu_dien", evidence: "đối thủ", source_url: "https://cadivi.vn/x", approach: "?" },
    { legal_name: "Công ty TNHH PCCC An Khang", province: "Bắc Ninh", category: "nha_thau_pccc", evidence: "trùng", source_url: "https://trangvangvietnam.com/listings/1-cty-pccc-an-khang.html", approach: "?" },
  ],
};

describe("A07 tự tìm doanh nghiệp (W15)", () => {
  it("chỉ giữ doanh nghiệp có URL nằm trong kết quả tìm kiếm thật; loại nguồn đối thủ, trùng trong lô; không lưu số di động", () => {
    const k = keepVerifiable(found as never, "Bắc Ninh");
    expect(k.rows.map((r) => r.legal_name)).toEqual(["Công ty TNHH PCCC An Khang", "Công ty CP Điện Bắc Ninh"]);
    expect(k.rows[1].business_phone).toBeNull();                 // 0912… = di động → có thể là số cá nhân
    expect(k.rows[0].business_phone).toBe("02223 888 999");
    expect(k.dropped.map((d) => d.why)).toEqual(["URL nguồn không có trong kết quả tìm kiếm", "Nguồn không dùng được (đối thủ/sàn/mạng xã hội)", "Trùng trong lô"]);
  });

  it("nhập: gộp trùng, chấm điểm, sản phẩm phù hợp, phương án tiếp cận, Sales phụ trách; chạy lại không tạo trùng; không có lead/liên hệ", async () => {
    const k = keepVerifiable(found as never, "Bắc Ninh");
    const r1 = await withOrg(ctxOf(orgId), (c) => ingestDiscovered(c, orgId, k.rows));
    expect(r1.stats.created).toBe(2);
    const co = await q<{ legal_name: string; tier: string; product_fit: string[]; next_action: string; owner_user_id: string; outreach_approved: boolean }>(orgId, "select legal_name, tier, product_fit, next_action, owner_user_id, outreach_approved from kmc.companies order by legal_name");
    const pccc = co.find((x) => /PCCC/.test(x.legal_name))!;
    expect(pccc.product_fit).toContain("F120");
    expect(pccc.next_action).toMatch(/Đề xuất tiếp cận \(A07\): Giới thiệu cáp F120/);
    expect(pccc.owner_user_id).toBe(sales);
    expect(co.every((x) => x.outreach_approved === false)).toBe(true);
    const r2 = await withOrg(ctxOf(orgId), (c) => ingestDiscovered(c, orgId, k.rows));
    expect(r2.stats.created).toBe(0);
    expect((await q<{ n: string }>(orgId, "select count(*) n from kmc.companies"))[0].n).toBe("2");
    expect((await q<{ n: string }>(orgId, "select count(*) n from kmc.leads"))[0].n).toBe("0");
  });

  it("chọn mục tiêu: tỉnh × nhóm ít hồ sơ nhất, không lặp cặp vừa tìm trong 7 ngày", async () => {
    const t = await withOrg(ctxOf(orgId), (c) => pickTarget(c, "2026-12-07"));
    expect(["Ninh Bình", "Phú Thọ", "Hà Nội", "Thái Nguyên", "Bắc Ninh"]).toContain(t.province);
    expect(!(t.province === "Bắc Ninh" && t.category === "nha_thau_pccc")).toBe(true);
  });
});

describe("Mọi việc có người chịu trách nhiệm, hạn, tiêu chí", () => {
  it("việc tạo thêm không kèm tiêu chí (vòng QA/sửa) được điền tiêu chí theo bước", async () => {
    const run = await withOrg(ctxOf(orgId), (c) => createWorkflowRun(c, { orgId, workflowId: "W09", params: {}, createdBy: "test", runKey: "acc-1" }));
    await q(orgId, `insert into kmc.tasks (org_id, root_id, parent_id, workflow_id, step_key, agent_id, title, objective, created_by, due_at, idempotency_key)
                    values ($1,$2,$2,'W03','revise','A04','Sửa','Sửa','test', now() + interval '1 hour','acc-rev')`, [orgId, run.rootId]);
    const a = (await q<{ acceptance_criteria: string[] }>(orgId, "select acceptance_criteria from kmc.tasks where idempotency_key = 'acc-rev'"))[0].acceptance_criteria;
    expect(a[0]).toMatch(/Sửa hết lỗi chặn/);
  });
});

describe("Thử nghiệm 30 ngày: mục tiêu vs thực tế", () => {
  it("8 chỉ tiêu theo đặc tả, đo từ DB; lead thử không tính", async () => {
    await q(orgId, `insert into kmc.leads (org_id, contact_name, need, stage, source, dedupe_key, lead_type) values ($1,'TEST KMC - thử','thử kết nối','new','website_form','t1','contact')`, [orgId]);
    const p = await withOrg(ctxOf(orgId), (c) => pilotStatus(c, new Date("2026-12-08T03:00:00Z")));
    expect(p.rows.map((r) => r.key)).toEqual(["companies_verified", "profiles_sourced", "opportunities_to_sales", "leads_real", "articles_published", "campaigns_tracked", "tasks_accountable_pct", "ai_error_pct", "qa_first_pass_pct"]);
    const v = Object.fromEntries(p.rows.map((r) => [r.key, r.actual]));
    expect(v.leads_real).toBe(0);
    expect(v.ai_error_pct).toBeNull();          // chưa gọi AI → N/A, không phải 0%
    expect(v.tasks_accountable_pct).toBe(100);
    expect(p.rows.find((r) => r.key === "companies_verified")!.target).toBe(100);
    // 3 mức tách bạch: các hồ sơ A07 trong test có nguồn nhưng chỉ hồ sơ có MST hợp lệ, không cờ mới là "đã xác minh"
    expect(v.profiles_sourced).toBeGreaterThan(v.companies_verified as number);
  });
});

describe("Bài học đo trên đầu ra thật", () => {
  it("lỗi giảm sau khi áp dụng → hiệu quả; tăng rõ → A01 thu hồi và ghi quyết định", async () => {
    const lessonText = "Không dùng từ tuyệt đối: tốt nhất, hàng đầu, số 1, tuyệt đối an toàn";
    const act = new Date(Date.now() - 2 * 86_400_000);
    await q(orgId, `insert into kmc.lessons (org_id, scope, lesson, source, support, status, test_score, created_by, activated_at) values ($1,'workflow:W03',$2,'qa',5,'active',100,'test',$3)`, [orgId, lessonText, act]);
    const item = (await q<{ id: string }>(orgId, `insert into kmc.content_items (org_id, title, content_type, keyword, channel, created_by) values ($1,'x','seo_article','k','website','test') returning id`, [orgId]))[0].id;
    const addDraft = async (when: Date, hit: boolean, i: number) => {
      const ci = i === 0 ? item : (await q<{ id: string }>(orgId, `insert into kmc.content_items (org_id, title, content_type, keyword, channel, created_by) values ($1,'x${i}','seo_article','k${i}','website','test') returning id`, [orgId]))[0].id;
      const v = (await q<{ id: string }>(orgId, `insert into kmc.content_versions (org_id, content_item_id, version, title, body, created_by) values ($1,$2,1,'t','b','test') returning id`, [orgId, ci]))[0].id;
      await q(orgId, `insert into kmc.qa_checks (org_id, artifact_type, artifact_ref, hash, rule_version, verdict, mode, findings, reviewed_at, created_by) values ($1,'content_version',$2,'h','r1',$3,'rules',$4,$5,'agent:A10')`,
        [orgId, v, hit ? "fail" : "pass", JSON.stringify(hit ? [{ rule: "R3_ABSOLUTE", severity: "fail", message: "tốt nhất" }] : []), when]);
    };
    let i = 0;
    for (const hit of [true, true, true, false]) await addDraft(new Date(act.getTime() - 86_400_000), hit, i++);      // trước: 75% bị chặn
    for (const hit of [false, false, false, false, true]) await addDraft(new Date(act.getTime() + 3600_000), hit, i++); // sau: 20%
    const r = await withOrg(ctxOf(orgId), (c) => measureLessonEffects(c, orgId));
    expect(r.measured).toBe(1);
    const e = (await q<{ effect: { verdict: string; before: { rate: number }; after: { rate: number } }; status: string }>(orgId, "select effect, status from kmc.lessons where lesson = $1", [lessonText]))[0];
    expect(e.effect.verdict).toBe("effective");
    expect(e.status).toBe("active");

    // Bài học thứ hai: sau khi áp dụng, lỗi tương ứng lại tăng → thu hồi
    const l2 = "Không hứa hẹn bảo hành, giao hàng, giá khi chưa có chính sách đã duyệt";
    await q(orgId, `insert into kmc.lessons (org_id, scope, lesson, source, support, status, test_score, created_by, activated_at) values ($1,'workflow:W03',$2,'qa',5,'active',100,'test',$3)`, [orgId, l2, act]);
    for (let j = 0; j < 5; j++) {
      const ci = (await q<{ id: string }>(orgId, `insert into kmc.content_items (org_id, title, content_type, keyword, channel, created_by) values ($1,'y${j}','seo_article','y${j}','website','test') returning id`, [orgId]))[0].id;
      const v = (await q<{ id: string }>(orgId, `insert into kmc.content_versions (org_id, content_item_id, version, title, body, created_by) values ($1,$2,1,'t','b','test') returning id`, [orgId, ci]))[0].id;
      await q(orgId, `insert into kmc.qa_checks (org_id, artifact_type, artifact_ref, hash, rule_version, verdict, mode, findings, reviewed_at, created_by) values ($1,'content_version',$2,'h','r1',$3,'rules',$4,$5,'agent:A10')`,
        [orgId, v, j < 3 ? "fail" : "pass", JSON.stringify(j < 3 ? [{ rule: "R4_COMMITMENT", severity: "fail", message: "hứa giao hàng" }] : []), new Date(act.getTime() + 7200_000)]);
    }
    const r2 = await withOrg(ctxOf(orgId), (c) => measureLessonEffects(c, orgId));
    expect(r2.retired).toBe(1);
    expect((await q<{ status: string }>(orgId, "select status from kmc.lessons where lesson = $1", [l2]))[0].status).toBe("retired");
    expect((await q<{ n: string }>(orgId, "select count(*) n from kmc.a01_decisions where action = 'retire'"))[0].n).toBe("1");
  });
});

describe("Prompt caching chỉ khi có khả năng đọc lại", () => {
  it("lần gọi đầu không ghi cache; cùng việc/mục đích vừa gọi → bật", async () => {
    const yes = await withOrg(ctxOf(orgId), (c) => cacheLikelyReused(c, null, "qa_review", "claude-haiku-5-5"));
    expect(yes).toBe(false);
    await q(orgId, `insert into kmc.llm_calls (org_id, agent_id, purpose, provider, model, tier, mode, request_hash) values ($1,'A10','qa_review','anthropic','claude-haiku-5-5','cheap','real','h')`, [orgId]);
    expect(await withOrg(ctxOf(orgId), (c) => cacheLikelyReused(c, null, "qa_review", "claude-haiku-5-5"))).toBe(true);
    expect(await withOrg(ctxOf(orgId), (c) => cacheLikelyReused(c, null, "content_draft", "claude-haiku-5-5"))).toBe(false);
  });
});

describe("A07: kiểm chứng chất lượng hồ sơ (lỗi thấy ở lần chạy thật 07/12)", () => {
  it("MST là đuôi SĐT → bỏ; nhà sản xuất cáp → loại; tên không có ở trang nguồn → bắt xác minh, không chuyển Sales", async () => {
    const { validTaxCode, looksLikeCableMaker, nameMatchesSource } = await import("@/agents/prospecting");
    expect(validTaxCode("0439955256", "02439955256")).toBeNull();
    expect(validTaxCode("0106568297", null)).toBe("0106568297");
    expect(validTaxCode("12345", null)).toBeNull();
    expect(looksLikeCableMaker("Công ty TNHH Dây và Cáp điện Lucky Sun", "Nhà sản xuất dây cáp điện dân dụng")).toBe(true);
    expect(looksLikeCableMaker("Công ty CP Thương mại Thiết bị điện Hà Nội", "Phân phối dây cáp điện của nhiều hãng sản xuất")).toBe(false);
    expect(nameMatchesSource("FPT Trading Complex Co., Ltd", "Cáp điện Hà Nội - Nhà phân phối", "https://capdienhn.com/")).toBe(false);
    expect(nameMatchesSource("Công Ty Cổ Phần Thương Mại Thiết Bị Điện Hà Nội", "Công Ty Cổ Phần Thương Mại Thiết Bị Điện Hà Nội - Trang Vàng",
      "https://www.trangvangvietnam.com/listings/1187923239/cong-ty-co-phan-thuong-mai-thiet-bi-dien-ha-noi.html")).toBe(true);

    const o = { search_results: [{ url: "https://capdienhn.com/", title: "Cáp điện Hà Nội - Nhà phân phối" }],
      companies: [{ legal_name: "FPT Trading Complex Co., Ltd", province: "Hà Nội", category: "npp_tinh", tax_code: "0101234567", evidence: "Phân phối thiết bị điện", source_url: "https://capdienhn.com/", approach: "x" }] };
    const k = keepVerifiable(o as never, "Hà Nội");
    expect(k.rows[0].flags).toContain("Tên không thấy trên trang nguồn");
    const r = await withOrg(ctxOf(orgId), (c) => ingestDiscovered(c, orgId, k.rows));
    const co = (await q<{ needs_verification: boolean; next_action: string }>(orgId, "select needs_verification, next_action from kmc.companies where legal_name like 'FPT%'"))[0];
    expect(co.needs_verification).toBe(true);
    expect(co.next_action).toMatch(/Cần xác minh: Tên không thấy trên trang nguồn/);
    expect(r.toSales).toBe(0);
  });
});

describe("Benchmark KMC vs Claude trực tiếp (W16) — thước đo bằng code", () => {
  it("tách doanh nghiệp từ bản trực tiếp; rule: số ngoài dữ kiện MES bị trừ điểm; báo cáo phải giữ N/A", async () => {
    const { parseCompanies, ruleScore } = await import("@/agents/benchmark_direct");
    const md = "1. **Công ty TNHH PCCC An Khang** — MST 2301234567 — https://trangvangvietnam.com/listings/1.html\n- Ghi chú chung không có link\n- Cty CP Điện Bắc Ninh: https://dienbacninh.vn/gioi-thieu";
    const cs = parseCompanies(md);
    expect(cs.map((x) => x.legal_name)).toEqual(["Công ty TNHH PCCC An Khang", "Cty CP Điện Bắc Ninh"]);
    expect(cs[0].tax_code).toBe("2301234567");
    const tech = { kind: "tech", data: { question: "Cáp F120-KV15S2LZ chịu lửa bao lâu?", mes_facts: ["Thử IEC 60331-21: 750 °C, 120 phút"] } } as never;
    expect(ruleScore(tech, "Theo dữ kiện: 750 °C trong 120 phút.").score).toBe(100);
    expect(ruleScore(tech, "Chịu 950 °C trong 180 phút.").problems.length).toBe(2);
    const rep = { kind: "report", data: { kpi_snapshot: { kpis: [{ label: "Lead", value: 0 }, { label: "Doanh thu", value: null }] } } } as never;
    expect(ruleScore(rep, "Lead: 0. Doanh thu: N/A.").score).toBe(100);
    expect(ruleScore(rep, "Lead: 0. Doanh thu: 50 triệu.").problems).toContain("Không giữ N/A cho chỉ số chưa có");
  });
});

describe("A09 phương án tư vấn + A06 nội dung đa kênh (chỉ nháp)", () => {
  beforeAll(() => { process.env.AI_MODE = "mock"; });      // không có API key trong test: dùng đầu ra mô phỏng để chạy hết luồng
  afterAll(() => { delete process.env.AI_MODE; });
  it("lead thật mới → engine mở W17 một lần → phương án + nháp tin nhắn cho Sales, không gửi; lead thử bị bỏ qua", async () => {
    const { runEngine } = await import("@/core/engine/engine");
    const { drain } = await import("./helpers");
    await q(orgId, `insert into kmc.leads (org_id, contact_name, need, stage, source, dedupe_key, lead_type, province) values ($1,'Anh Tuấn','Cần cáp báo cháy cho nhà xưởng 3.000 m²','new','website_form','real-1','rfq','Bắc Ninh')`, [orgId]);
    await runEngine(orgId, { force: true });
    await runEngine(orgId, { force: true, now: new Date(Date.now() + 3600_000) });
    const runs = await q<{ input_json: { lead_id: string } }>(orgId, "select input_json from kmc.tasks where workflow_id = 'W17'");
    expect(runs).toHaveLength(1);                     // lead thử ("TEST KMC") không được lập phương án; không mở lặp
    await drain();
    const t = (await q<{ status: string }>(orgId, "select status from kmc.tasks where workflow_id = 'W17'"))[0];
    expect(t.status).toBe("succeeded");
    expect((await q(orgId, "select 1 from kmc.artifacts where kind = 'consult_plan'")).length).toBe(1);
    expect((await q<{ n: string }>(orgId, "select count(*) n from kmc.outbox"))[0].n).toBe("0");   // không gửi ra ngoài
  });

  it("bài đăng thật → W18 soạn 4 nháp kênh, ghi rõ kênh chưa kết nối; không đăng", async () => {
    const { runEngine } = await import("@/core/engine/engine");
    const { drain } = await import("./helpers");
    const ci = (await q<{ id: string }>(orgId, `insert into kmc.content_items (org_id, title, content_type, keyword, channel, status, created_by) values ($1,'Cáp F120 cho báo cháy','seo_article','cap f120','website','published','test') returning id`, [orgId]))[0].id;
    const v = (await q<{ id: string }>(orgId, `insert into kmc.content_versions (org_id, content_item_id, version, title, body, created_by) values ($1,$2,1,'Cáp F120 cho báo cháy','Thử 750 °C trong 120 phút.','test') returning id`, [orgId, ci]))[0].id;
    await q(orgId, `insert into kmc.publications (org_id, content_item_id, version_id, channel, environment, status, url, external_id, published_at, idempotency_key) values ($1,$2,$3,'wordpress','production','published','https://kavix.vn/x/','99', now(),'p1')`, [orgId, ci, v]);
    await runEngine(orgId, { force: true, now: new Date(Date.now() + 2 * 3600_000) });
    await drain();
    const drafts = await q<{ channel: string; status: string }>(orgId, "select channel, status from kmc.content_items where content_type = 'social_post' order by channel");
    expect(drafts.map((d) => d.channel)).toEqual(["facebook", "tiktok", "youtube", "zalo"]);
    expect(drafts.every((d) => ["draft", "blocked"].includes(d.status))).toBe(true);
    const sum = (await q<{ s: string }>(orgId, "select output_json->>'summary' s from kmc.tasks where workflow_id = 'W18'"))[0].s;
    expect(sum).toMatch(/Chưa đăng được: facebook/);
    expect((await q<{ n: string }>(orgId, "select count(*) n from kmc.publications where channel <> 'wordpress'"))[0].n).toBe("0");
  });
});

describe("Chiến dịch SEO thật có đo lường: link CTA gắn mã chiến dịch", () => {
  it("withUtm gắn utm_*; QA coi link nội bộ có utm_ là trang đã xác minh", async () => {
    const { withUtm } = await import("@/agents/content");
    const { runQaRules } = await import("@/core/qa/rules");
    expect(withUtm("https://kavix.vn/lien-he/", "seo-f120-t12")).toBe("https://kavix.vn/lien-he/?utm_source=kavix.vn&utm_medium=seo_article&utm_campaign=seo-f120-t12");
    expect(withUtm("https://kavix.vn/lien-he/", undefined)).toBe("https://kavix.vn/lien-he/");
    const base = { title: "t", meta: {}, claim_ids: [], claims: [], knownUrls: ["https://kavix.vn/lien-he/"], allowedHosts: ["kavix.vn"], otherBodies: [] };
    const ok = runQaRules({ ...base, body: "Xem [báo giá](https://kavix.vn/lien-he/?utm_source=kavix.vn&utm_medium=seo_article&utm_campaign=seo-f120-t12)." });
    expect(ok.findings.some((f) => f.rule === "R5_URL_UNVERIFIED")).toBe(false);
    const bad = runQaRules({ ...base, body: "Xem [x](https://kavix.vn/lien-he/?ref=abc)." });
    expect(bad.findings.some((f) => f.rule === "R5_URL_UNVERIFIED")).toBe(true);
  });
});

describe("V2.2 A02 tìm thị trường + A07 điều chỉnh theo KPI", () => {
  it("A02 chỉ giữ mục có nguồn thật; gợi ý của A02 được A07 dùng trước; nhóm có tỉ lệ hồ sơ đạt thấp bị xếp sau", async () => {
    const { keepSourced, pickTopic } = await import("@/agents/market_scan");
    const k = keepSourced({ search_results: [{ url: "https://baobacninh.vn/kcn-moi.html", title: "KCN mới" }],
      items: [{ type: "project", title: "KCN mới", summary: "x", source_url: "https://baobacninh.vn/kcn-moi.html", for_agent: "A07", action: "tìm nhà thầu" },
              { type: "project", title: "bịa", summary: "x", source_url: "https://khong-co.vn/x", for_agent: "A07", action: "x" }] } as never);
    expect(k.kept).toHaveLength(1);
    expect(k.dropped).toBe(1);
    const topic = await withOrg(ctxOf(orgId), (c) => pickTopic(c, "2026-12-08"));
    expect(topic.q.length).toBeGreaterThan(20);

    await set("discover_hints", [{ province: "Thái Nguyên", category: "nha_thau_me", why: "Dự án nhà máy X (baothainguyen.vn)" }]);
    const t1 = await withOrg(ctxOf(orgId), (c) => pickTarget(c, "2026-12-08"));
    expect([t1.province, t1.category]).toEqual(["Thái Nguyên", "nha_thau_me"]);
    expect(t1.reason).toMatch(/gợi ý thị trường của A02/);
    const t2 = await withOrg(ctxOf(orgId), (c) => pickTarget(c, "2026-12-08"));   // gợi ý đã dùng → không lặp
    expect(t2.reason ?? "").not.toMatch(/gợi ý/);
  });
});
