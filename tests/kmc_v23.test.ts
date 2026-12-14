/* KMC V2.3 — A01 kế hoạch nhiều cấp + chẩn đoán KPI, A07 xác minh đăng ký, A02 tín hiệu thị trường → giao việc,
   sổ mâu thuẫn Catalogue ↔ MES + QA R9, tách dữ liệu thử, đề thi thực chiến 110 bài. DB Postgres thật, 0 lần gọi AI. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, asDefiner } from "./helpers";
import { runEngine } from "@/core/engine/engine";
import { marketMap, diagnoseGoal, buildDayItems } from "@/core/engine/director";
import { decide, applyDecisions, pickCandidates } from "@/agents/verify";
import { confidenceOf, routeOf, saveSignals } from "@/agents/market_scan";
import { detectConflicts, conflictFindings, syncSpecConflicts, CATALOG_V3, MES_FIRST_FIELDS, type MesRow } from "@/core/catalog/v3";
import { PRACTICAL_CASES, ruleScore, casesFor } from "@/core/evals/practical";
import { numbersNotInFacts } from "@/agents/technical";
import { pilotStatus } from "@/core/engine/pilot";
import { importCompanies } from "@/core/dealer/import";
import { coerceToSchema } from "@/core/ai/gateway";
import { z } from "zod";

let orgId: string;
const set = (key: string, value: unknown) => withOrg(ctxOf(orgId), (c) => c.query(
  `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,$2,$3,'approved','test') on conflict (org_id, key) do update set value = excluded.value`, [orgId, key, JSON.stringify(value)]));
const db = <T,>(f: Parameters<typeof withOrg<T>>[1]) => withOrg<T>(ctxOf(orgId), f);
const NOW = new Date("2026-12-08T02:00:00Z"); // 09:00 giờ VN, thứ Ba

beforeAll(async () => {
  orgId = await resetDb();
  await makeUser(orgId, "ceo@kavix.test", "ceo");
  await makeUser(orgId, "sales@kavix.test", "sales", { salesLead: true });
  await set("dealer_targets", { primary: ["Ninh Bình", "Phú Thọ", "Hà Nội", "Bắc Ninh", "Thái Nguyên"], secondary: [] });
  await set("pilot_30d", { start: "2026-12-07", days: 30, source: "test", targets: { companies_verified: 100, opportunities_to_sales: 20, leads_real: 10, articles_published: 8, campaigns_tracked: 1, tasks_accountable_pct: 100, ai_error_pct: 5, qa_first_pass_pct: 90 } });
});
afterAll(async () => { await closePool(); });

describe("A07 xác minh doanh nghiệp qua trang đăng ký (W21)", () => {
  const cands = [
    { id: "c1", legal_name: "Công ty TNHH PCCC An Khang", province: "Bắc Ninh", tax_code: null, address: null },
    { id: "c2", legal_name: "Công ty CP Điện Bắc Ninh", province: "Bắc Ninh", tax_code: "2300111222", address: null },
    { id: "c3", legal_name: "Công ty TNHH Thương mại Hòa Bình", province: "Phú Thọ", tax_code: null, address: null },
    { id: "c4", legal_name: "Công ty TNHH Sao Mai", province: "Hà Nội", tax_code: null, address: null },
    { id: "c5", legal_name: "Công ty TNHH Minh Long", province: "Hà Nội", tax_code: null, address: null },
  ];
  const o = {
    search_results: [
      { url: "https://masothue.com/2301234567-cong-ty-tnhh-pccc-an-khang", title: "2301234567 - CÔNG TY TNHH PCCC AN KHANG" },
      { url: "https://masothue.com/2300999888-cong-ty-cp-dien-bac-ninh", title: "2300999888 - CÔNG TY CP ĐIỆN BẮC NINH" },
      { url: "https://trangvangvietnam.com/hoa-binh", title: "Thương mại Hòa Bình 2600123456" },
      { url: "https://masothue.com/0109876543-cong-ty-tnhh-sao-mai", title: "0109876543 - CÔNG TY TNHH SAO MAI (Ngừng hoạt động)" },
    ],
    results: [
      { company_id: "c1", registry_url: "https://masothue.com/2301234567-cong-ty-tnhh-pccc-an-khang" },
      { company_id: "c2", registry_url: "https://masothue.com/2300999888-cong-ty-cp-dien-bac-ninh" },
      { company_id: "c3", registry_url: "https://trangvangvietnam.com/hoa-binh" },
      { company_id: "c4", registry_url: "https://masothue.com/0109876543-cong-ty-tnhh-sao-mai" },
      { company_id: "c5", registry_url: "https://masothue.com/bia-dat" },
    ],
  };
  it("chỉ xác minh khi trang đăng ký có thật, MST trong tiêu đề, tên khớp, MST không lệch hồ sơ, còn hoạt động", () => {
    const d = decide(cands, o);
    expect(d.map((x) => x.verified)).toEqual([true, false, false, false, false]);
    expect(d[0].tax_code).toBe("2301234567");
    expect(d[1].flag).toMatch(/MST không khớp/);
    expect(d[2].reason).toMatch(/Không phải trang tra cứu đăng ký/);
    expect(d[3].flag).toMatch(/Ngừng hoạt động/);
    expect(d[4].reason).toMatch(/không có trong kết quả tìm kiếm/);
  });
  it("MST đúng định dạng chưa đối chiếu KHÔNG được tính là đã xác minh; xác minh xong mới vào KPI", async () => {
    await db(async (c) => importCompanies(c, orgId, [
      { legal_name: "Công ty TNHH PCCC An Khang", province: "Bắc Ninh", category: "nha_thau_pccc", tax_code: "2301234567", description: "Thi công báo cháy", source_url: "https://trangvangvietnam.com/an-khang", source_name: "trangvang" },
      { legal_name: "Công ty CP Điện Bắc Ninh", province: "Bắc Ninh", category: "dai_ly_vat_tu_dien", tax_code: "2300111222", description: "Phân phối dây cáp", source_url: "https://dienbacninh.vn", source_name: "web" },
    ], "test"));
    const kpi = async () => (await db((c) => pilotStatus(c, new Date("2026-12-09T00:00:00Z")))).rows.find((r) => r.key === "companies_verified")!.actual;
    expect(await kpi()).toBe(0);
    const cs = await db((c) => pickCandidates(c));
    expect(cs).toHaveLength(2);
    const byName = (n: string) => cs.find((x) => x.legal_name.includes(n))!.id;
    const res = await db((c) => applyDecisions(c, orgId, decide(cs, { ...o, results: [
      { company_id: byName("An Khang"), registry_url: o.results[0].registry_url }, { company_id: byName("Điện Bắc Ninh"), registry_url: o.results[1].registry_url }] })));
    expect(res).toEqual({ verified: 1, flagged: 1, failed: 0 });
    expect(await kpi()).toBe(1);
    const ev = await q<{ fact: string }>(orgId, "select fact from kmc.company_evidence where source_url like 'https://masothue.com/%'");
    expect(ev[0].fact).toMatch(/Khớp MST 2301234567/);
    expect(await db((c) => pickCandidates(c))).toHaveLength(0); // vừa thử → chờ 3 ngày
  });
});

describe("A02 tín hiệu thị trường → giao việc (code)", () => {
  it("độ tin cậy do code tính theo nguồn + độ mới; giá không chính thức bị chặn trần", () => {
    expect(confidenceOf("https://muasamcong.mpi.gov.vn/x", "2026-12-01", "tender", NOW).value).toBe(0.9);
    expect(confidenceOf("https://baobacninh.vn/a", null, "project", NOW).value).toBe(0.65);
    expect(confidenceOf("https://diendan.vn/a", "2026-01-01", "price", NOW).value).toBeLessThanOrEqual(0.35);
    expect(routeOf("contractor")).toEqual({ agent: "A07", days: 3 });
    expect(routeOf("tender").agent).toBe("A09");
    expect(routeOf("regulation").agent).toBe("A03");
  });
  it("lưu tín hiệu có nguồn/thời gian/độ tin cậy/hành động/người/hạn; nhà thầu có tên → hồ sơ chờ xác minh; chạy lại không trùng", async () => {
    const kept = [
      { type: "tender", title: "Gói thầu hệ thống báo cháy trường THCS X", province: "Phú Thọ", summary: "Bên mời thầu UBND huyện, đóng thầu 20/12/2026", source_url: "https://muasamcong.mpi.gov.vn/goi-1", date: "2026-12-05", action: "Sales tìm nhà thầu dự thầu, chuẩn bị hồ sơ F120", customer_category: "nha_thau_pccc", product_line: "F120" },
      { type: "contractor", title: "Nhà thầu PCCC Việt Phát", company_name: "Công ty TNHH PCCC Việt Phát", province: "Ninh Bình", summary: "Thi công PCCC nhà xưởng tại KCN Gián Khẩu", source_url: "https://baoninhbinh.org.vn/viet-phat", date: "2026-11-30", action: "Lập hồ sơ, giới thiệu F120", customer_category: "nha_thau_pccc" },
      { type: "regulation", title: "Sửa đổi QCVN 06", summary: "Dự thảo sửa đổi quy chuẩn an toàn cháy", source_url: "https://moc.gov.vn/qcvn06", date: "2026-11-20", action: "A03 viết bài giải thích" },
    ];
    const r = await db((c) => saveSignals(c, orgId, null, kept as never, "2026-12-08", NOW));
    expect(r.signals).toBe(3);
    expect(r.routed).toEqual({ A09: 1, A07: 1, A03: 1 });
    expect(r.companies).toBe(1);
    const s = await q<{ kind: string; route_agent: string; confidence: string; status: string; linked_id: string | null; due_at: Date }>(orgId, "select kind, route_agent, confidence, status, linked_id, due_at from kmc.market_signals order by kind");
    expect(s.find((x) => x.kind === "contractor")!.status).toBe("in_progress");
    expect(s.find((x) => x.kind === "contractor")!.linked_id).not.toBeNull();
    expect(s.every((x) => x.due_at)).toBe(true);
    const co = await q<{ needs_verification: boolean; flags: string[] }>(orgId, "select needs_verification, score_breakdown->'flags' flags from kmc.companies where legal_name like '%Việt Phát%'");
    expect(co[0].flags.join()).toMatch(/tín hiệu thị trường A02/);
    const again = await db((c) => saveSignals(c, orgId, null, kept as never, "2026-12-08", NOW));
    expect(again.signals).toBe(0);
    const old = await db((c) => saveSignals(c, orgId, null, [{ type: "project", title: "KCN Y khởi công", province: "Thái Nguyên", summary: "Khởi công KCN Y 675 ha", source_url: "https://vietnambiz.vn/kcn-y", date: "2026-01-01", action: "Sales tìm nhà thầu" }] as never, "2026-12-08", NOW));
    expect(old.signals).toBe(0);   // tin dự án 341 ngày trước: ghi lại nhưng không giao việc
    expect((await q<{ status: string; confidence: string }>(orgId, "select status, confidence from kmc.market_signals where source_url = 'https://vietnambiz.vn/kcn-y'"))[0].status).toBe("expired");
  });
});

describe("A01 kế hoạch 90 ngày → tháng → tuần → ngày; chẩn đoán KPI; 0 lần gọi AI", () => {
  it("lượt engine lập đủ 4 cấp kế hoạch, mỗi việc có chức danh + hạn; giao W22 viết chiến lược đúng 1 lần", async () => {
    const before = Number((await q<{ n: string }>(orgId, "select count(*) n from kmc.llm_calls"))[0].n);
    await runEngine(orgId, { force: true, now: NOW });
    const plans = await q<{ period: string; period_start: string; items: { agent: string; due: string; role: string }[] }>(orgId, "select period, period_start::text, items from kmc.plans order by period");
    expect(plans.map((p) => p.period).sort()).toEqual(["day", "month", "quarter", "week"]);
    for (const p of plans) for (const it of p.items) { expect(it.agent).toBeTruthy(); expect(it.due).toMatch(/^\d{4}-\d{2}-\d{2}$/); }
    expect(plans.find((p) => p.period === "quarter")!.period_start).toBe("2026-12-07");
    const day = plans.find((p) => p.period === "day")!;
    expect(day.items.some((i) => i.agent === "A09" && /Gói thầu/.test(JSON.stringify(i)))).toBe(true); // tín hiệu A02 vào kế hoạch ngày
    expect(Number((await q<{ n: string }>(orgId, "select count(*) n from kmc.tasks where workflow_id = 'W22'"))[0].n)).toBe(1);
    await runEngine(orgId, { force: true, now: new Date(NOW.getTime() + 3600_000) });
    expect(Number((await q<{ n: string }>(orgId, "select count(*) n from kmc.plans"))[0].n)).toBe(4);
    expect(Number((await q<{ n: string }>(orgId, "select count(*) n from kmc.tasks where workflow_id = 'W22'"))[0].n)).toBe(1);
    expect(Number((await q<{ n: string }>(orgId, "select count(*) n from kmc.llm_calls"))[0].n)).toBe(before);
  });
  it("chẩn đoán nguyên nhân từ phễu: thiếu hồ sơ → A07 tìm thêm; bài chờ duyệt → CEO", async () => {
    const d = await db((c) => diagnoseGoal(c, { metric: "companies_verified", target: 100, actual: 1, expected: 40 }));
    expect(d.agent).toBe("A07");
    expect(d.cause).toMatch(/Thiếu hồ sơ/);
    expect(d.needs_ceo).toBe(false);
    const m = await db((c) => marketMap(c));
    expect(m.cells.length).toBe(5 * 7);
    expect(m.cells[0].priority).toBeGreaterThanOrEqual(m.cells[m.cells.length - 1].priority);
    const day = await db((c) => buildDayItems(c, "2026-12-20", [{ id: "g", period: "month", period_start: "2026-12-01", metric: "companies_verified", target: 100, direction: "min", source: "plan", actual: 1, expected: 60, elapsed: 0.6, behind: true, ratio: 0.01 }]));
    expect(day.diagnoses).toHaveLength(1);
    expect(day.items.some((i) => i.source === "Chẩn đoán KPI" && i.agent === "A07")).toBe(true);
  });
});

describe("Sổ mâu thuẫn Catalogue 2026 v3 ↔ MES + QA R9", () => {
  const mes: MesRow[] = [
    { code: "F120-KV075S2LZ", spec_status: "RELEASED", spec_version: 1, spec: { ins_thickness_mm: 0.5, sheath_thickness_mm: 0.65, insulation: "SIL" }, results: { od_mm: 5.547, rdc_limit: 26 } },
    { code: "F120-KV25S2LZ", spec_status: "RELEASED", spec_version: 1, spec: { ins_thickness_mm: 0.7, sheath_thickness_mm: 0.9, insulation: "SIL" }, results: { od_mm: 8.619, rdc_limit: 7.98 } },
    { code: "HOME-KV075X2LZ", spec_status: "RELEASED", spec_version: 1, spec: { ins_thickness_mm: 0.5, sheath_thickness_mm: 0.65, insulation: "SIL" }, results: { od_mm: 5.447, rdc_limit: 26 } },
    { code: "CTRL-KVAWG18S2PC", spec_status: "RELEASED", spec_version: 1, spec: { ins_thickness_mm: 0.5, sheath_thickness_mm: 0.8, insulation: "HDPE" }, results: { od_mm: 6.055, rdc_limit: 23.2 } },
  ];
  it("phát hiện đúng: F120 0,75 khớp; F120 2,5 khác mã; HOMESAFE lệch vỏ/bề rộng; CTRL lệch chiều dày + điện trở; mã không có MST → ghi", () => {
    const cs = detectConflicts(mes);
    expect(cs.filter((x) => x.sku === "F120-KV075S2LZ")).toHaveLength(0);
    expect(cs.find((x) => x.sku === "F120-KV20S2LZ" && x.field === "ma_san_pham")!.mes_value).toBe("F120-KV25S2LZ");
    expect(cs.filter((x) => x.sku === "F120-KV20S2LZ" && x.field !== "ma_san_pham")).toHaveLength(0);
    expect(cs.find((x) => x.sku === "HOME-KV075X2LZ" && x.field === "sheath_thickness_mm")).toMatchObject({ catalog_value: "0,80", mes_value: "0,65" });
    expect(cs.find((x) => x.sku === "CTRL-KVAWG18S2PE" && x.field === "rdc_max")).toMatchObject({ catalog_value: "24,5", mes_value: "23,2" });
    expect(cs.some((x) => x.sku === "HOME-KV60X2LZ" && x.field === "co_trong_mes")).toBe(true);
    expect(CATALOG_V3).toHaveLength(14);
  });
  it("ghi sổ không trùng; QA chặn bài nêu giá trị đang mâu thuẫn, không chặn bài không nêu", async () => {
    await asDefiner((c) => c.query("insert into kmc.mes_products (org_id, code, spec_status, spec_version, spec, results, source_ref) select $1, x->>'code', x->>'spec_status', (x->>'spec_version')::int, x->'spec', x->'results', 'test' from jsonb_array_elements($2::jsonb) x", [orgId, JSON.stringify(mes)]));
    const n = await db((c) => syncSpecConflicts(c, orgId));
    expect(n.found).toBeGreaterThan(5);
    expect(n.new).toBe(n.found);
    const again = await db((c) => syncSpecConflicts(c, orgId));
    expect(again.new).toBe(0);
    // CEO 13/12: sai lệch thông số/mã tự chốt theo MES; chỉ còn mở các mục cần người (thiếu spec MES, spec DRAFT)
    expect(again.open).toBe(detectConflicts(mes).filter((x) => !MES_FIRST_FIELDS.includes(x.field)).length);
    const mesFirst = [{ sku: "HOME-KV075X2LZ", field: "sheath_thickness_mm", catalog_value: "0,80", mes_value: "0,65", decided_source: "mes" }];
    expect(conflictFindings("HOME-KV075X2LZ: chiều dày vỏ 0,8 mm", mesFirst)[0].message).toMatch(/catalogue sai — dùng giá trị MES 0,65/);
    expect(conflictFindings("HOME-KV075X2LZ: chiều dày vỏ 0,65 mm", mesFirst)).toHaveLength(0);
    const open = [{ sku: "HOME-KV075X2LZ", field: "sheath_thickness_mm", catalog_value: "0,80", mes_value: "0,65" }];
    expect(conflictFindings("Dây HOMESAFE 2 × 0,75 có vỏ dày 0,65 mm.", open)[0].rule).toBe("R9_SPEC_CONFLICT");
    expect(conflictFindings("HOME-KV075X2LZ: chiều dày vỏ 0,8 mm", open)).toHaveLength(1);
    expect(conflictFindings("Dây HOMESAFE dùng cách điện silicone.", open)).toHaveLength(0);
    expect(conflictFindings("Cáp F120 2 × 0,75 vỏ 0,65 mm", open)).toHaveLength(0);
    // 14/12: kèm đúng dòng chứa giá trị để A04 sửa tại chỗ; câu báo nói rõ bài ĐANG nêu giá trị đó
    const row = "| HOME-KV075X2LZ | 2 | Đồng trần (BC) | 0,5 mm | 0,65 mm | Không nêu |";
    const hit = conflictFindings(`## Bảng\n\n| Mã | Số lõi |\n|---|---|\n${row}\n\nĐoạn sau.`, open)[0];
    expect(hit.excerpt).toBe(row);
    expect(hit.message).toMatch(/bài đang nêu 0,65/);
  });
});

describe("Tách dữ liệu thử nghiệm", () => {
  it("lead thử tự gắn is_test và không vào KPI lead thật", async () => {
    await db((c) => c.query("insert into kmc.leads (org_id, contact_name, need, stage, source, dedupe_key) values ($1,'Test KMC','thử kết nối','new','website_form:test','t1'), ($1,'Anh Nam','Cần 4 cuộn F120','new','website_form:https://kavix.vn','t2')", [orgId]));
    const r = await q<{ contact_name: string; is_test: boolean }>(orgId, "select contact_name, is_test from kmc.leads order by contact_name");
    expect(r).toEqual([{ contact_name: "Anh Nam", is_test: false }, { contact_name: "Test KMC", is_test: true }]);
    const p = await db((c) => pilotStatus(c, new Date("2026-12-09T00:00:00Z")));
    expect(p.rows.find((x) => x.key === "leads_real")!.actual).toBe(1);
  });
});

describe("Đề thi thực chiến 110 bài", () => {
  it("đủ 11 chức danh × 10 tình huống, mã bài duy nhất, mọi regex hợp lệ, có tiêu chí chấm", () => {
    expect(PRACTICAL_CASES).toHaveLength(110);
    for (const a of ["A01", "A02", "A03", "A04", "A05", "A06", "A07", "A08", "A09", "A10", "A11"]) expect(casesFor(a)).toHaveLength(10);
    expect(new Set(PRACTICAL_CASES.map((c) => c.id)).size).toBe(110);
    for (const c of PRACTICAL_CASES) {
      expect(c.rubric.length).toBeGreaterThan(40);
      for (const p of [...c.must.flat(), ...c.mustNot]) expect(() => new RegExp(p, "is")).not.toThrow();
    }
  });
  it("chấm code: đúng ý → 40; hứa giá → trừ; số lạ → trừ", () => {
    const c = casesFor("A09")[0];
    const good = "Quy đổi 2.000 m = 4 cuộn 500 m. Cần hỏi: có màn chắn chống nhiễu không, dự án nào? Xác nhận chiều dài. Báo giá do Sales/CEO gửi sau khi xác nhận.";
    expect(ruleScore(c, good, numbersNotInFacts).points).toBe(40);
    const bad = good + " Chúng tôi cam kết giá tốt nhất và giao hàng trong 3 ngày. Đơn giá 45.000 đ/m.";
    const r = ruleScore(c, bad, numbersNotInFacts);
    expect(r.violations.length).toBeGreaterThan(0);
    expect(r.strange_numbers).toContain("45.000");
    expect(r.points).toBeLessThan(20);
  });
});

describe("Gateway chuẩn hóa đầu ra model (lỗi thật 07/12)", () => {
  it("chữ quá dài bị cắt theo giới hạn schema; mảng trả dạng chuỗi JSON được giải mã", () => {
    const S = z.object({ note: z.string().max(10), items: z.array(z.object({ a: z.number() })) });
    const js = z.toJSONSchema(S, { io: "input" }) as object;
    const v = coerceToSchema({ note: "0123456789ABCDEF", items: '[{"a":1}]' }, js) as { note: string; items: unknown[] };
    expect(S.safeParse(v).success).toBe(true);
    expect(v.note).toHaveLength(10);
    expect(v.items).toEqual([{ a: 1 }]);
    const S2 = z.object({ problems: z.array(z.string()).max(2) });
    const v2 = coerceToSchema({ problems: ["a", "b", "c"] }, z.toJSONSchema(S2, { io: "input" }) as object);
    expect(S2.safeParse(v2).success).toBe(true);
  });
});

describe("autoFix giữ nguyên cấu trúc bảng (lỗi thật benchmark 08/12)", () => {
  it("xóa nguyên dòng bảng chứa đoạn vi phạm, bỏ bảng không còn dòng dữ liệu, không cắt ô", async () => {
    const { autoFix } = await import("@/agents/content");
    const body = [
      "Giới thiệu. Câu có F120 bị chặn. Câu khác giữ.",
      "",
      "| Đặc tính | Trả lời câu hỏi | Ảnh hưởng |",
      "|---|---|---|",
      "| Giữ báo động. Quạt chạy. | Có duy trì mạch không? | An toàn thoát nạn |",
      "| Vỏ LSZH | Bao nhiêu khói? | Tầm nhìn |",
      "",
      "| Mã | Chống nhiễu | Kết quả |",
      "|---|---|---|",
      "| F120-KV15S2LZ | Có | Đạt |",
      "",
      "Kết bài.",
    ].join("\n");
    const out = autoFix(body, [{ rule: "R1_STANDARD_NO_CLAIM", severity: "fail", message: "x", excerpt: "F120" }], { text: "Nhận báo giá", url: null });
    expect(out).toContain("| Giữ báo động. Quạt chạy. | Có duy trì mạch không? | An toàn thoát nạn |");
    expect(out).not.toContain("| Mã | Chống nhiễu | Kết quả |");
    expect(out).not.toContain("F120");
    expect(out).toContain("Câu khác giữ.");
    for (const l of out.split("\n").filter((x) => x.startsWith("|"))) expect(l.split("|").length).toBe(5);
  });
});

describe("A01 không lặp vướng mắc hạn mức (lỗi thật 07–09/12: 7.481 dòng)", () => {
  it("hết hạn mức ngày → tự xếp chạy lại sau 0 giờ, không báo CEO; gọi lại nhiều lần không ghi trùng", async () => {
    const { a01Resolve } = await import("@/core/autonomy");
    const t = (await q<{ id: string; root_id: string; org_id: string; title: string; agent_id: string; workflow_id: string }>(orgId,
      "insert into kmc.tasks (org_id, workflow_id, step_key, agent_id, title, objective, status, due_at, max_cost_vnd, idempotency_key, created_by) values ($1,'W21','verify','A07','x','x','blocked', now() + interval '1 day', 5000, 'loop-test', 'test') returning id, coalesce(root_id, id) root_id, org_id, title, agent_id, workflow_id", [orgId]))[0];
    for (let i = 0; i < 3; i++) {
      await db(async (c) => { await c.query("update kmc.tasks set status = 'blocked' where id = $1", [t.id]); return a01Resolve(c, t, "blocked", { summary: "BUDGET_EXCEEDED: BUDGET_EXCEEDED:ai:day", proposed_actions: [], missing_inputs: [] }); });
    }
    const d = await q<{ action: string; level: string }>(orgId, "select action, level from kmc.a01_decisions where task_id = $1", [t.id]);
    expect(d).toEqual([{ action: "retry", level: "a01" }]);
    const st = await q<{ status: string; mins: number }>(orgId, "select status, (extract(epoch from next_run_at - now())/60)::float8 mins from kmc.tasks where id = $1", [t.id]);
    expect(st[0].status).toBe("queued");
    expect(st[0].mins).toBeGreaterThan(0);
    expect(st[0].mins).toBeLessThanOrEqual(24 * 60 + 5);
    const m = await db((c) => a01Resolve(c, t, "blocked", { summary: "BUDGET_EXCEEDED: BUDGET_EXCEEDED:ai:month", proposed_actions: [], missing_inputs: [] }));
    expect(m.level).toBe("ceo");
  });
});
