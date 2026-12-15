/* Bảng giá Kavix + So sánh F120 — nghiệm thu theo yêu cầu CEO 14/12/2026 (mục 9). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, asOwner } from "./helpers";
import {
  computeLine, normalizeCompetitor, parseAmount, parseSpec, pickLatest, weekStartOf, fireClass,
  type Doc, type Line, type Rule, type Index, type SkuSpec,
} from "@/pricing/f120";
import {
  createKavixDraft, setKavixStatus, createDoc, upsertLine, confirmDoc, addIndex, runComparison, scheduledRun, scheduleDue, assertIntel, pricingAccess,
  comparisonRows, kavixPriceAt, voidDoc, SYSTEM_ACTOR, toCsv, dataChangedRun, splLowerFireRef, type LineInput,
} from "@/pricing/store";
import { loadPolicies, computeQuote } from "@/v41/pricing";
import { fillSizes, piecewiseAt } from "@/pricing/f120";
import { parseVcb, parseWestmetallAverages, parseWestmetallDaily, refreshIndices, indicesDue, VCB_URL } from "@/pricing/indices";

// ---------------------------------------------------------------- phần tính thuần
const SKU15U: SkuSpec = { sku: "F120-KV15U2LZ", cores: 2, section_mm2: 1.5, shielded: false, label: "2 × 1,5 mm², không chống nhiễu" };
const rules: Rule[] = [
  { id: "r1", competitor: "viet_han", effective_from: "2026-12-14", effective_to: null, price_kind: "oem", factors: [{ label: "PP", k: 1.05 }], pass_through: { copper: 1, plastic: 1, fuel: 1 }, pass_through_confirmed: false, copper_series: "copper_lme", copper_mode: "prev_month_avg" },
  { id: "r2", competitor: "spl", effective_from: "2026-12-14", effective_to: null, price_kind: "sale", factors: [], pass_through: { copper: 1, plastic: 1, fuel: 1 }, pass_through_confirmed: false, copper_series: null, copper_mode: null },
  { id: "r3", competitor: "hotion", effective_from: "2026-12-14", effective_to: null, price_kind: "exw", factors: [{ label: "NK", k: 1.03 }, { label: "PP", k: 1.05 }], pass_through: { copper: 1, plastic: 1, fuel: 1 }, pass_through_confirmed: false, copper_series: "copper_smm", copper_mode: "spot" },
];
const ix = (series: string, period_kind: Index["period_kind"], as_of: string, value: number, unit: string): Index => ({ id: `${series}-${as_of}`, series, period_kind, as_of, value, unit, source: "test" });
// Biến động = 0: giá đồng/nhựa kỳ gốc = hiện tại
const flatIdx: Index[] = [
  ix("copper_lme", "month_avg", "2026-04-01", 9000, "USD/t"), ix("copper_lme", "month_avg", "2026-11-01", 9000, "USD/t"),
  ix("fx_usd_vnd", "day", "2026-04-30", 25000, "VND/USD"), ix("fx_usd_vnd", "day", "2026-11-30", 25000, "VND/USD"), ix("fx_usd_vnd", "day", "2026-12-14", 25000, "VND/USD"),
  ix("copper_smm", "day", "2026-05-01", 70000, "CNY/t"), ix("fx_cny_vnd", "day", "2026-05-01", 3500, "VND/CNY"),
  ix("resin_silicone", "day", "2026-05-01", 80000, "VND/kg"), ix("resin_lszh", "day", "2026-05-01", 40000, "VND/kg"),
];
const doc = (o: Partial<Doc> = {}): Doc => ({ id: "d1", competitor: "viet_han", issued_on: "2026-05-23", valid_until: null, currency: "VND", vat_included: true, vat_rate: 0.08,
  copper_series: null, copper_mode: null, copper_base_value: null, copper_base_unit: null, ...o });
const line = (o: Partial<Line> = {}): Line => ({ id: "l1", doc_id: "d1", kavix_sku: SKU15U.sku, cores: 2, section_mm2: 1.5, shielded: false, fire_rating: "F120", fire_confirmed: true,
  price_kind: "oem", raw_price: 19403, raw_price_max: null, currency: null, price_unit: "m", m_per_roll: null, qty: null, qty_unit: null, vat_included: null, vat_rate: null,
  fx_rate: null, materials: [{ material: "copper", kg_per_m: 0.029 }, { material: "silicone", kg_per_m: 0.012 }, { material: "lszh", kg_per_m: 0.02 }], fuel_cost_per_m: null, ...o });
const calc = (d: Doc, l: Line, comp = d.competitor, idx = flatIdx, kavix: { price: number } | null = null) =>
  computeLine({ sku: SKU15U, comp, doc: d, line: l, rule: rules.find((r) => r.competitor === comp)!, idx, calcDate: "2026-12-14", kavix: kavix ? { policy_id: "p", version: 1, price: kavix.price, effective_from: "2026-12-01" } : null, f120: l.fire_confirmed || comp === "spl" });

describe("Phép tính nghiệm thu", () => {
  it("Việt Hàn 19.403 đ/m gồm VAT 8%, biến động 0 → OEM chưa VAT 17.965,74 → giá thị trường 18.864 đ/m (chia 1,08 đúng một lần)", () => {
    const r = calc(doc(), line());
    expect(r.status).toBe("ok");
    expect(r.base_low!.toFixed(2)).toBe("17965.74");
    expect(r.d_copper).toBe(0); expect(r.d_plastic).toBe(0); expect(r.d_fuel).toBe(0);
    expect(Math.round(r.market_low!)).toBe(18864);
    // dòng cũng ghi "gồm VAT 8%" → vẫn chia đúng một lần
    expect(Math.round(calc(doc(), line({ vat_included: true, vat_rate: 0.08 })).market_low!)).toBe(18864);
    // 18.031 đ/m
    expect(Math.round(calc(doc(), line({ raw_price: 18031 })).market_low!)).toBe(17530);
  });
  it("Hotion EXW 10.000 đ/m → 10.815; SPL giá bán 20.000 → 20.000", () => {
    const h = calc(doc({ competitor: "hotion", vat_included: false, vat_rate: null, issued_on: "2026-05-01" }), line({ price_kind: "exw", raw_price: 10000 }));
    expect(h.factor).toBeCloseTo(1.0815, 10);
    expect(Math.round(h.market_low!)).toBe(10815);
    const s = calc(doc({ competitor: "spl", vat_included: false, vat_rate: null, copper_series: "copper_smm", copper_mode: "spot", issued_on: "2026-05-01" }), line({ price_kind: "sale", raw_price: 20000, fire_rating: "120PH", fire_confirmed: false }));
    expect(s.status).toBe("ok");
    expect(s.market_low).toBe(20000);
  });
  it("USD/cuộn 500 m: chia số mét trước, đổi tỷ giá, rồi hệ số", () => {
    const h = calc(doc({ competitor: "hotion", currency: "USD", vat_included: false, vat_rate: null, issued_on: "2026-05-01" }), line({ price_kind: "exw", raw_price: 250, price_unit: "roll", m_per_roll: 500 }));
    expect(h.base_low).toBeCloseTo(0.5 * 25000, 6); // 250/500 USD/m × 25.000
    expect(h.market_low).toBeCloseTo(12500 * 1.0815, 6);
    // thiếu số mét/cuộn → không chuẩn hóa được
    expect(calc(doc({ competitor: "hotion", currency: "USD", vat_included: false, vat_rate: null }), line({ price_kind: "exw", raw_price: 250, price_unit: "roll", m_per_roll: null })).status).toBe("no_base");
  });
  it("chưa có định mức nhựa → giả định Δ nhựa = 0, ghi giả định (CEO 23:29); có định mức mà thiếu giá nhựa → vẫn 'Thiếu dữ liệu nội suy'", () => {
    const r = calc(doc(), line({ materials: [{ material: "copper", kg_per_m: 0.029 }] }), "viet_han", flatIdx, { price: 20000 });
    expect(r.status).toBe("ok");
    expect(r.assumptions.join(" ")).toMatch(/nhựa = 0/);
    expect(r.d_plastic).toBe(0);
    expect(r.diff_vnd_low).not.toBeNull();
    const r2 = calc(doc(), line(), "viet_han", flatIdx.filter((x) => x.series !== "resin_lszh"), { price: 20000 });
    expect(r2.status).toBe("partial"); expect(r2.missing.join(" ")).toMatch(/LSZH/);
  });
  it("VAT không xác định → không mặc định 8%", () => {
    const r = calc(doc({ vat_included: null, vat_rate: null }), line());
    expect(r.status).toBe("no_base"); expect(r.market_low).toBeNull(); expect(r.missing.join(" ")).toMatch(/VAT/);
  });
  it("F120: chưa xác nhận → Chờ xác nhận F120; 30PH/180PH/khác tiết diện không dùng; SPL chỉ dòng 120PH", () => {
    const r = calc(doc(), line({ fire_rating: null, fire_confirmed: false }), "viet_han", flatIdx, { price: 20000 });
    expect(r.status).toBe("pending_f120"); expect(r.diff_vnd_low).toBeNull();
    const docs = [doc()];
    expect(pickLatest(SKU15U, "viet_han", docs, [line({ fire_rating: "30PH" })], "2026-12-14")).toBeNull();
    expect(pickLatest(SKU15U, "viet_han", docs, [line({ section_mm2: 2.5 })], "2026-12-14")).toBeNull();
    expect(pickLatest(SKU15U, "spl", [doc({ competitor: "spl" })], [line({ fire_rating: "180PH" })], "2026-12-14")).toBeNull();
    expect(pickLatest(SKU15U, "spl", [doc({ competitor: "spl" })], [line({ fire_rating: null })], "2026-12-14")).toBeNull();
    expect(pickLatest(SKU15U, "spl", [doc({ competitor: "spl" })], [line({ fire_rating: "120PH", fire_confirmed: false })], "2026-12-14")?.lines[0].f120).toBe(true);
    expect(fireClass("CXV/FR 120 phút")).toBe("f120");
    // CEO 14/12 22:23: F180 (trên 120 phút) đủ nền F120 với đối thủ khác SPL khi đã xác nhận; SPL vẫn chỉ 120PH; dưới 120 vẫn loại
    expect(fireClass("F180")).toBe("above");
    expect(pickLatest(SKU15U, "hotion", [doc({ competitor: "hotion" })], [line({ fire_rating: "F180", fire_confirmed: true })], "2026-12-14")?.lines[0].f120).toBe(true);
    expect(pickLatest(SKU15U, "hotion", [doc({ competitor: "hotion" })], [line({ fire_rating: "F180", fire_confirmed: false })], "2026-12-14")?.lines[0].f120).toBe(false);
    expect(pickLatest(SKU15U, "hotion", [doc({ competitor: "hotion" })], [line({ fire_rating: "90 phút" })], "2026-12-14")).toBeNull();
  });
  it("Việt Hàn: đồng theo bình quân tháng trước (gốc T4 cho báo giá T5, hiện tại T11 cho tháng 12); không cộng dồn", () => {
    const idx = flatIdx.map((x) => (x.series === "copper_lme" && x.as_of === "2026-11-01" ? { ...x, value: 10000 } : x));
    const r = calc(doc(), line(), "viet_han", idx, { price: 20000 });
    // Δ = 0,029 kg/m × (10.000 − 9.000) USD/t / 1000 × 25.000 = 725 đ/m
    expect(r.d_copper).toBeCloseTo(725, 6);
    expect(r.market_low).toBeCloseTo((19403 / 1.08 + 725) * 1.05, 6);
    expect(r.diff_vnd_low).toBeCloseTo(20000 - r.market_low!, 6);
    expect(r.diff_pct_low).toBeCloseTo(((20000 - r.market_low!) / r.market_low!) * 100, 6);
    // tính lại tuần sau trong cùng tháng: cùng kỳ đồng → cùng kết quả (không cộng dồn)
    const r2 = computeLine({ sku: SKU15U, comp: "viet_han", doc: doc(), line: line(), rule: rules[0], idx, calcDate: "2026-12-21", kavix: null, f120: true });
    expect(r2.market_low).toBeCloseTo(r.market_low!, 9);
  });
  it("Nhiên liệu chỉ điều chỉnh phần cước có căn cứ", () => {
    const idx = [...flatIdx, ix("diesel", "day", "2026-05-01", 20000, "VND/l"), ix("diesel", "day", "2026-12-10", 22000, "VND/l")];
    const r = calc(doc(), line({ fuel_cost_per_m: 100 }), "viet_han", idx);
    expect(r.d_fuel).toBeCloseTo(10, 9); // 100 × (22.000/20.000 − 1)
    expect(calc(doc(), line(), "viet_han", idx).assumptions.join(" ")).toMatch(/không điều chỉnh theo giá dầu/);
  });
  it("giá dạng khoảng giữ cả hai đầu", () => {
    const r = calc(doc({ vat_included: false, vat_rate: null }), line({ raw_price: 18000, raw_price_max: 19000 }), "viet_han", flatIdx, { price: 20000 });
    expect(r.market_low).toBeCloseTo(18900, 6); expect(r.market_high).toBeCloseTo(19950, 6);
    expect(r.diff_vnd_low).toBeCloseTo(1100, 6); expect(r.diff_vnd_high).toBeCloseTo(50, 6);
  });
  it("chuẩn hóa tên hãng, số tiền, quy cách", () => {
    expect(normalizeCompetitor("SLP")).toBe("spl"); expect(normalizeCompetitor("Hottion")).toBe("hotion"); expect(normalizeCompetitor("Việt Hàn")).toBe("viet_han");
    expect(normalizeCompetitor("Cadivi")).toBeNull();
    expect(parseAmount("19.403")).toBe(19403); expect(parseAmount("18,031")).toBe(18031); expect(parseAmount("12,5")).toBe(12.5); expect(parseAmount("0.029")).toBe(0.029);
    expect(parseSpec("Cáp chống cháy 2x1.5mm2 chống nhiễu")).toEqual({ cores: 2, section_mm2: 1.5, shielded: true });
    expect(parseSpec("2C x 0,75 không chống nhiễu")).toEqual({ cores: 2, section_mm2: 0.75, shielded: false });
    expect(weekStartOf("2026-12-20")).toBe("2026-12-14");
  });
  it("bảng ma trận: nội suy theo tiết diện; 1 cỡ → theo tỷ lệ đường tham chiếu; không đủ căn cứ → null", () => {
    const spl = [{ sec: 1, v: 16403 }, { sec: 1.5, v: 22092 }, { sec: 2.5, v: 34585 }];
    const f = fillSizes(spl, [0.75, 1, 1.5, 2.5]);
    expect(Math.round(f.get(0.75)!.v!)).toBe(13559); expect(f.get(0.75)!.interp).toBe(true); expect(f.get(1)!.interp).toBe(false);
    expect(Math.round(piecewiseAt(spl, 2)!)).toBe(28339);
    const vh = fillSizes([{ sec: 1.5, v: 18942 }], [0.75, 1, 1.5, 2.5], spl, "SPL");
    expect(Math.round(vh.get(2.5)!.v!)).toBe(29654); expect(Math.round(vh.get(1)!.v!)).toBe(14064);
    expect(fillSizes([{ sec: 1.5, v: 1 }], [1]).get(1)!.v).toBeNull();
  });
  it("CSV: không mở đường chèn công thức, số âm giữ nguyên", () => {
    const csv = toCsv([{ week: "2026-12-14", kavix_sku: "=cmd", competitor: "spl", diff_vnd_low: -1200 }]);
    expect(csv).toContain("\"'=cmd\""); expect(csv).toContain(",-1200,");
  });
});

// ---------------------------------------------------------------- DB: quyền, phiên bản giá, chạy tuần
let orgId = "";
let binh = "", giang = "", sales = "", bodOnly = "", admin = "";
const web = <T,>(uid: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor: `user:${uid}`, role: "kmc_web" }, fn);
const sys = <T,>(fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor: SYSTEM_ACTOR, role: "kmc_worker" }, fn);
const agent = <T,>(fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor: "agent:A01S", role: "kmc_worker" }, fn);
const err = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const V = (id: string, role = "ceo") => ({ userId: id, orgId, role });
const TODAY = "2026-12-14";
const COMP_TABLES = ["competitor_docs", "competitor_doc_files", "competitor_quote_lines", "market_indices", "competitor_rules", "price_comparison_runs", "price_comparisons"];

async function approvePrice(by: string, sku: string, price: number, from: string) {
  const id = await web(by, (c) => createKavixDraft(c, V(by), { sku, price, effectiveFrom: from, note: "test" }));
  await web(by, (c) => setKavixStatus(c, V(by), id, "pending", ""));
  await web(binh, (c) => setKavixStatus(c, V(binh), id, "approved", "ok"));
  return id;
}

const L0: LineInput = {
  spec_text: "Cáp tín hiệu chống cháy 2x1.5mm2", kavix_sku: "F120-KV15U2LZ", cores: 2, section_mm2: 1.5, shielded: false, fire_rating: "F120", fire_confirmed: true,
  price_kind: "oem", raw_price: 19403, raw_price_max: null, currency: null, price_unit: "m", m_per_roll: null, qty: 1000, vat_included: null, vat_rate: null, fx_rate: null,
  materials: [{ material: "copper", kg_per_m: 0.029 }, { material: "silicone", kg_per_m: 0.012 }, { material: "lszh", kg_per_m: 0.02 }], fuel_cost_per_m: null,
};

beforeAll(async () => {
  orgId = await resetDb();
  binh = await makeUser(orgId, "binh@test.vn", "ceo");
  giang = await makeUser(orgId, "giang@test.vn", "admin");
  sales = await makeUser(orgId, "sales@test.vn", "sales");
  bodOnly = await makeUser(orgId, "bod@test.vn", "admin");
  admin = await makeUser(orgId, "admin@test.vn", "admin");
  await asOwner(orgId, async (c) => {
    await c.query("select kmc.pricing_default_rules($1)", [orgId]);
    for (const [code, name, shield] of [["F120-KV15U2LZ", "Cáp tín hiệu KAVIX F120 2 lõi x 1.5mm, không chống nhiễu (U), vỏ LSZH", false], ["F120-KV15S2LZ", "Cáp tín hiệu KAVIX F120 2 lõi x 1.5mm, có chống nhiễu (S), vỏ LSZH", true],
      ["F120-KV15S4LZ", "Cáp tín hiệu KAVIX F120 4 lõi x 1.5mm, có chống nhiễu (S)", true]] as const) {
      await c.query("insert into kmc.mes_products (org_id, code, sales_name, spec, source_ref) values ($1,$2,$3,$4,'test')", [orgId, code, name, JSON.stringify({ cores: code.includes("S4") ? 4 : 2, shield })]);
    }
    // Quyền theo ID: Bình + Giang xem dữ liệu đối thủ; bodOnly chỉ có quyền BoD.
    await c.query("insert into kmc.pricing_access (org_id, user_id, scope, granted_by) values ($1,$2,'intel','test'),($1,$3,'intel','test'),($1,$4,'bod','test')", [orgId, binh, giang, bodOnly]);
  });
});
afterAll(async () => { await closePool(); });

describe("Giá Kavix: phiên bản, chờ duyệt, chỉ BoD ban hành, một giá hiệu lực", () => {
  it("Sales/Quản trị không ban hành; CEO hoặc tài khoản BoD (theo ID) ban hành; bản mới tự đóng bản cũ", async () => {
    const id = await web(admin, (c) => createKavixDraft(c, V(admin, "admin"), { sku: "F120-KV15U2LZ", price: 21000, effectiveFrom: "2026-12-01", note: "" }));
    await web(admin, (c) => setKavixStatus(c, V(admin, "admin"), id, "pending", ""));
    expect(await err(web(sales, (c) => setKavixStatus(c, V(sales, "sales"), id, "approved", "")))).toMatch(/BoD/);
    expect(await err(web(admin, (c) => setKavixStatus(c, V(admin, "admin"), id, "approved", "")))).toMatch(/BoD/);
    // đi tắt DB: sales tự gán approved_by → trigger chặn
    expect(await err(web(sales, (c) => c.query("update kmc.price_policies set status='approved', approved_by=$2, approved_at=now() where id=$1", [id, sales])))).toMatch(/PRICE_POLICY_APPROVER/);
    await web(bodOnly, (c) => setKavixStatus(c, V(bodOnly, "admin"), id, "approved", "BoD"));
    expect((await web(sales, (c) => kavixPriceAt(c, "F120-KV15U2LZ", TODAY)))?.price).toBe(21000);
    // đổi phiên bản giá BoD
    await approvePrice(admin, "F120-KV15U2LZ", 22000, "2026-12-10");
    expect((await web(sales, (c) => kavixPriceAt(c, "F120-KV15U2LZ", "2026-12-05")))?.price).toBe(21000);
    expect((await web(sales, (c) => kavixPriceAt(c, "F120-KV15U2LZ", TODAY)))?.price).toBe(22000);
    const act = await web(sales, async (c) => (await c.query("select count(*)::int n from kmc.price_policies where kind='list_price' and sku='F120-KV15U2LZ' and status='approved' and effective_from <= $1 and (effective_to is null or effective_to >= $1)", [TODAY])).rows[0].n);
    expect(act).toBe(1);
    // Sales AI vẫn đọc giá theo đường cũ (price_vnd)
    const ps = await web(sales, (c) => loadPolicies(c));
    expect(ps.filter((p) => p.kind === "list_price" && p.sku === "F120-KV15U2LZ").length).toBe(2);
    expect(() => computeQuote(ps, { segment: null, lines: [{ sku: "F120-KV15U2LZ", qty: 1 }], on: TODAY })).toThrow(/thẩm quyền/); // chưa có ma trận: vẫn fail closed như cũ
  });
  it("tác vụ cập nhật thị trường không được sửa giá Kavix", async () => {
    expect(await err(sys((c) => c.query("insert into kmc.price_policies (org_id, code, kind, sku, rules, effective_from) values ($1,'X','list_price','F120-KV15U2LZ','{\"price_vnd\":1}', current_date)", [orgId])))).toMatch(/PRICE_POLICY_SYSTEM/);
    expect(await err(sys((c) => c.query("update kmc.price_policies set effective_to = current_date where kind = 'list_price'")))).toMatch(/PRICE_POLICY_SYSTEM/);
  });
});

describe("Quyền dữ liệu đối thủ: chỉ Bình + Giang theo ID", () => {
  it("Bình, Giang có quyền; Sales, BoD-only, Quản trị, CEO chưa cấp, Sales AI không", async () => {
    expect((await web(binh, (c) => pricingAccess(c, V(binh)))).intel).toBe(true);
    expect((await web(giang, (c) => pricingAccess(c, V(giang, "admin")))).intel).toBe(true);
    for (const [u, role] of [[sales, "sales"], [bodOnly, "admin"], [admin, "admin"]] as const) {
      expect((await web(u, (c) => pricingAccess(c, V(u, role)))).intel).toBe(false);
      expect(await err(web(u, (c) => assertIntel(c, V(u, role))))).toMatch(/quyền/);
    }
    const otherCeo = await makeUser(orgId, "ceo2@test.vn", "ceo");
    expect((await web(otherCeo, (c) => pricingAccess(c, V(otherCeo)))).intel).toBe(false);
    // Không tự cấp quyền: web/worker không ghi được pricing_access
    expect(await err(web(sales, (c) => c.query("insert into kmc.pricing_access (org_id, user_id, scope) values ($1,$2,'intel')", [orgId, sales])))).toMatch(/permission denied|row-level/);
  });
  it("nhập 3 báo giá (Việt Hàn, SPL, Hotion) bằng Giang, chạy tuần ngay; Sales/BoD-only/Sales AI đọc trực tiếp DB → 0 dòng, ghi → bị chặn", async () => {
    const g = V(giang, "admin");
    const vh = await web(giang, (c) => createDoc(c, g, { competitor: "Việt Hàn", title: "VH OEM 23/05", issued_on: "2026-05-23", currency: "VND", vat_included: true, vat_rate: 0.08, vat_note: "CEO xác nhận 8%", source_kind: "manual" }));
    await web(giang, (c) => upsertLine(c, g, vh, null, L0));
    await web(giang, (c) => upsertLine(c, g, vh, null, { ...L0, spec_text: "2x1.5 30 phút", fire_rating: "30PH" }));
    await web(giang, (c) => confirmDoc(c, g, vh));
    const spl = await web(giang, (c) => createDoc(c, g, { competitor: "SLP", title: "SPL", issued_on: "2026-11-20", currency: "VND", vat_included: false, vat_rate: null, source_kind: "manual", copper_series: "copper_smm", copper_mode: "spot" }));
    await web(giang, (c) => upsertLine(c, g, spl, null, { ...L0, price_kind: "sale", raw_price: 20000, fire_rating: "120PH", fire_confirmed: false }));
    await web(giang, (c) => upsertLine(c, g, spl, null, { ...L0, spec_text: "2x1.5 30PH", price_kind: "sale", raw_price: 18000, fire_rating: "30PH", fire_confirmed: false }));
    await web(giang, (c) => confirmDoc(c, g, spl));
    const ho = await web(binh, (c) => createDoc(c, V(binh), { competitor: "Hottion", title: "Hotion EXW", issued_on: "2026-11-01", currency: "USD", vat_included: false, vat_rate: null, source_kind: "manual" }));
    await web(binh, (c) => upsertLine(c, V(binh), ho, null, { ...L0, price_kind: "exw", raw_price: 250, price_unit: "roll", m_per_roll: 500, fire_rating: null, fire_confirmed: false }));
    await web(binh, (c) => confirmDoc(c, V(binh), ho));
    for (const [series, kind, as_of, value, unit] of [["copper_lme", "month_avg", "2026-04-01", 9000, "USD/t"], ["copper_lme", "month_avg", "2026-11-01", 9000, "USD/t"],
      ["fx_usd_vnd", "day", "2026-04-30", 25000, "VND/USD"], ["fx_usd_vnd", "day", "2026-11-30", 25000, "VND/USD"], ["resin_silicone", "day", "2026-05-01", 80000, "VND/kg"],
      ["resin_lszh", "day", "2026-05-01", 40000, "VND/kg"], ["copper_smm", "day", "2026-05-01", 70000, "CNY/t"], ["fx_cny_vnd", "day", "2026-05-01", 3500, "VND/CNY"]] as const) {
      await web(giang, (c) => addIndex(c, g, { series, period_kind: kind, as_of, value, unit, source: "nhập thử nghiệm" }));
    }
    const run = await web(giang, (c) => runComparison(c, orgId, { today: TODAY, trigger: "manual" }));
    expect(run.errors).toEqual([]);
    const rows = await web(binh, (c) => comparisonRows(c, "2026-12-14"));
    const by = (comp: string) => rows.filter((r) => r.competitor === comp && r.kavix_sku === "F120-KV15U2LZ");
    expect(by("viet_han").length).toBe(1); // dòng 30PH không được dùng
    expect(Math.round(Number(by("viet_han")[0].market_low))).toBe(18864);
    expect(by("viet_han")[0].status).toBe("ok");
    expect(Number(by("viet_han")[0].diff_vnd_low)).toBeCloseTo(22000 - Number(by("viet_han")[0].market_low), 6);
    expect(by("spl")[0].status).toBe("ok"); expect(Number(by("spl")[0].market_low)).toBe(20000);
    expect(by("hotion")[0].status).toBe("pending_f120"); expect(Math.round(Number(by("hotion")[0].market_low))).toBe(13519); // 250/500 × 25.000 × 1,0815
    expect(by("hotion")[0].diff_vnd_low).toBeNull();
    // SPL 30PH: chỉ tham khảo trên bảng ma trận, không vào kết quả so sánh; Sales không đọc được
    expect(by("spl").length).toBe(1);
    const ref = await web(binh, (c) => splLowerFireRef(c, TODAY));
    expect(ref.find((x) => x.sku === "F120-KV15U2LZ")?.fire).toBe("30PH");
    expect(Number(ref.find((x) => x.sku === "F120-KV15U2LZ")?.market)).toBeGreaterThan(0);
    expect(await web(sales, (c) => splLowerFireRef(c, TODAY))).toEqual([]);
    // SKU chưa có giá Kavix duyệt
    expect(rows.filter((r) => r.kavix_sku === "F120-KV15S2LZ").length).toBe(0);
    expect(await web(binh, (c) => kavixPriceAt(c, "F120-KV15S2LZ", TODAY))).toBeNull();

    for (const [label, run2] of [["sales", <T,>(fn: Parameters<typeof withOrg<T>>[1]) => web<T>(sales, fn)], ["bod", <T,>(fn: Parameters<typeof withOrg<T>>[1]) => web<T>(bodOnly, fn)], ["agent", agent]] as const) {
      for (const t of COMP_TABLES) {
        const n = await run2(async (c) => (await c.query(`select count(*)::int n from kmc.${t}`)).rows[0].n);
        expect(n, `${label} đọc ${t}`).toBe(0);
      }
      expect(await err(run2((c) => c.query("insert into kmc.market_indices (org_id, series, period_kind, as_of, value, unit, source) values ($1,'copper_lme','day',current_date,1,'USD/t','x')", [orgId])))).toMatch(/row-level security/);
      expect(await err(run2((c) => runComparison(c, orgId, { today: TODAY, trigger: "manual" })))).toMatch(/row-level security/);
    }
    expect((await web(binh, async (c) => (await c.query("select count(*)::int n from kmc.competitor_docs")).rows[0].n))).toBe(3);
  });
  it("Sales AI không tham chiếu dữ liệu đối thủ (quét mã nguồn v41, agents, tìm kiếm chung)", () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
    const files = [...walk("src/v41"), ...walk("src/agents"), ...walk("src/core"), ...walk("src/v4")].filter((f) => /\.tsx?$/.test(f));
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/competitor_(docs|quote_lines|doc_files|rules)|price_comparisons|market_indices|@\/pricing\//);
    // route tải chứng từ + xuất file đều kiểm quyền máy chủ trước khi đọc
    for (const f of ["src/app/api/pricing/files/[id]/route.ts", "src/app/api/pricing/f120/export/route.ts"]) expect(readFileSync(f, "utf8")).toMatch(/assertIntel\(c/);
  });
});

describe("Chạy tuần: idempotent, có lịch sử, lỗi không ghi đè", () => {
  it("chạy lại/đồng thời không sinh bản trùng; đổi giá BoD → bản tính mới, giữ lịch sử", async () => {
    const before = await web(binh, async (c) => (await c.query("select count(*)::int n from kmc.price_comparisons")).rows[0].n);
    const [a, b] = await Promise.all([web(binh, (c) => runComparison(c, orgId, { today: TODAY, trigger: "manual" })), web(giang, (c) => runComparison(c, orgId, { today: TODAY, trigger: "manual" }))]);
    expect(a.written + b.written).toBe(0);
    expect(await web(binh, async (c) => (await c.query("select count(*)::int n from kmc.price_comparisons")).rows[0].n)).toBe(before);
    await approvePrice(admin, "F120-KV15U2LZ", 23000, "2026-12-12");
    const r = await web(binh, (c) => runComparison(c, orgId, { today: TODAY, trigger: "manual" }));
    expect(r.written).toBe(3);
    const h = await web(binh, async (c) => (await c.query("select revision, is_current, kavix_price from kmc.price_comparisons where competitor='viet_han' and kavix_sku='F120-KV15U2LZ' order by revision")).rows);
    expect(h.map((x) => [x.revision, x.is_current, Number(x.kavix_price)])).toEqual([[1, false, 22000], [2, true, 23000]]);
    // kết quả không sửa được
    expect(await err(web(binh, (c) => c.query("update kmc.price_comparisons set market_low = 0")))).toMatch(/IMMUTABLE|check constraint/);
  });
  it("lỗi một SKU/nguồn không ghi đè kết quả hợp lệ; hủy chứng từ → hạ khỏi hiện tại, giữ lịch sử", async () => {
    await asOwner(orgId, (c) => c.query("alter table kmc.competitor_quote_lines disable trigger competitor_lines_log").then(() =>
      c.query("update kmc.competitor_quote_lines set materials = '[null]' where price_kind = 'sale' and fire_rating = '120PH'")).then(() => c.query("alter table kmc.competitor_quote_lines enable trigger competitor_lines_log")));
    const r = await web(binh, (c) => runComparison(c, orgId, { today: TODAY, trigger: "manual" }));
    expect(r.errors.length).toBe(1); expect(r.errors[0].competitor).toBe("spl");
    const spl = await web(binh, (c) => comparisonRows(c, "2026-12-14", { competitors: ["spl"] }));
    expect(spl.length).toBe(1); expect(Number(spl[0].market_low)).toBe(20000);
    const vhDoc = await web(binh, async (c) => (await c.query("select id from kmc.competitor_docs where competitor='viet_han'")).rows[0].id);
    await web(binh, (c) => voidDoc(c, V(binh), vhDoc, "test hủy"));
    const r2 = await web(binh, (c) => runComparison(c, orgId, { today: TODAY, trigger: "manual" }));
    expect(r2.retired).toBe(1);
    expect((await web(binh, (c) => comparisonRows(c, "2026-12-14", { competitors: ["viet_han"] }))).length).toBe(0);
    expect(await web(binh, async (c) => (await c.query("select count(*)::int n from kmc.price_comparisons where competitor='viet_han'")).rows[0].n)).toBe(2);
  });
  it("lịch 08:00 thứ Hai giờ VN, chạy một lần mỗi tuần, chạy bằng tác vụ hệ thống", async () => {
    expect(scheduleDue(new Date("2026-12-14T00:59:00Z")).due).toBe(false); // 07:59 ICT
    expect(scheduleDue(new Date("2026-12-14T01:00:00Z")).due).toBe(true);  // 08:00 ICT
    expect(scheduleDue(new Date("2026-12-13T05:00:00Z")).week).toBe("2026-12-07");
    const first = await sys((c) => scheduledRun(c, orgId, new Date("2026-12-14T01:05:00Z")));
    expect(first?.runId).toBeTruthy();
    expect(await sys((c) => scheduledRun(c, orgId, new Date("2026-12-14T02:05:00Z")))).toBeNull();
    expect(await err(web(binh, (c) => runComparison(c, orgId, { week: "2026-12-21", today: TODAY, trigger: "manual" })))).toMatch(/tương lai/);
    // dữ liệu đổi sau lần tính (giá Kavix ban hành ngoài màn hình) → tự tính lại một lần, rồi thôi
    expect(await sys((c) => dataChangedRun(c, orgId, new Date("2026-12-14T03:00:00Z")))).toBeNull();
    await approvePrice(binh, "F120-KV15U2LZ", 23000, "2026-12-14");
    const dc = await sys((c) => dataChangedRun(c, orgId, new Date("2026-12-14T03:00:00Z")));
    expect(dc?.runId).toBeTruthy();
    expect(await sys((c) => dataChangedRun(c, orgId, new Date("2026-12-14T03:01:00Z")))).toBeNull();
  });
});

describe("Tự cập nhật tỷ giá Vietcombank + đồng LME (CEO 14/12 22:23)", () => {
  const WM = (rows: [string, string][]) => `<table><tr><th>Month</th><th>LME Copper Cash-Settlement</th><th>3-month</th><th>stock</th></tr>${rows.map(([m, v]) => `<tr><td>${m}</td><td>${v}</td><td>1</td><td>1</td></tr>`).join("")}</table>`;
  it("đọc giá BÁN USD Vietcombank và bảng bình quân tháng; bỏ tháng chưa khép", () => {
    expect(parseVcb({ Date: "2026-11-26T00:00:00", Data: [{ currencyCode: "EUR", sell: "30000" }, { currencyCode: "USD", cash: "25600.00", transfer: "25630.00", sell: "26010.00" }] }, "2026-11-26")).toEqual({ as_of: "2026-11-26", sell: 26010 });
    expect(parseVcb({ Data: [] }, "2026-11-26")).toBeNull();
    expect(parseVcb({ Date: "2026-12-12T00:00:00", Data: [{ currencyCode: "USD", sell: "26,240.00" }] }, "2026-12-13")).toEqual({ as_of: "2026-12-12", sell: 26240 });
    expect(parseWestmetallDaily("<table><tr><th>date</th><th>x</th></tr><tr><td>11. December 2026</td><td>12,007.00</td><td>1</td></tr><tr><td>09. December 2026</td><td>12,195.00</td></tr></table>"))
      .toEqual([{ date: "2026-12-11", value: 12007 }, { date: "2026-12-09", value: 12195 }]);
    const r = parseWestmetallAverages(WM([["December", "12,179.39"], ["November", "13,165.88"], ["April", "12,891.38"]]), 2026, "2026-12-14");
    expect(r).toEqual([{ month: "2026-11-01", value: 13165.88 }, { month: "2026-04-01", value: 12891.38 }]);
  });
  it("bổ sung số thiếu (idempotent, không ghi đè số nhập tay); nguồn lỗi → ghi lỗi, không ghi 0", async () => {
    await sys((c) => c.query("update kmc.market_indices set status='void' where series in ('fx_usd_vnd','copper_lme') and status='active'"));
    const calls: string[] = [];
    const ok = (async (url: string) => {
      calls.push(url);
      if (url.includes("fredgraph")) return new Response("observation_date,DCOILBRENTEU\n2026-11-25,91.40\n2026-12-08,101.36\n2026-12-09,.\n");
      if (url.includes("symbol=OIL")) return new Response("var _OIL=();"); // Sina Brent trống → dùng FRED dự phòng
      if (url.includes("yahoo.com") || url.includes("stooq.com")) throw new Error("fetch failed");
      if (url.includes("sina.com.cn")) return new Response('var _L0=([{"d":"2026-11-26","o":"7000.000","c":"7050.000","s":"7040.00"},{"d":"2026-12-11","o":"7100.000","c":"7120.000","s":"7105.00"}]);');
      if (url.includes("action=table")) return new Response("<table><tr><td>11. December 2026</td><td>12,007.00</td></tr><tr><td>26. November 2026</td><td>11,500.00</td></tr></table>");
      if (url.includes("westmetall")) return new Response(WM([["December", "12,179.39"], ["November", "13,165.88"], ["October", "14,532.48"], ["April", "12,891.38"]]));
      const d = new URL(url).searchParams.get("date")!;
      return new Response(JSON.stringify({ Date: `${d}T00:00:00`, Data: [{ currencyCode: "USD", sell: "26000.00" }] }));
    }) as typeof fetch;
    const r1 = await sys((c) => refreshIndices(c, orgId, TODAY, ok));
    expect(r1.errors).toEqual([]); expect(r1.added).toBeGreaterThan(0);
    const n1 = await sys(async (c) => (await c.query("select count(*)::int n from kmc.market_indices where status='active' and source like '%tự động%'")).rows[0].n);
    const r2 = await sys((c) => refreshIndices(c, orgId, TODAY, ok));
    expect(r2.added).toBe(0);
    expect(await sys(async (c) => (await c.query("select count(*)::int n from kmc.market_indices where status='active' and source like '%tự động%'")).rows[0].n)).toBe(n1);
    expect(await sys(async (c) => (await c.query("select count(*)::int n from kmc.market_indices where series='copper_lme' and as_of='2026-12-01'")).rows[0].n)).toBe(0);
    expect(await sys(async (c) => Number((await c.query("select value from kmc.market_indices where series='fx_usd_vnd' and as_of=$1 and status='active'", [TODAY])).rows[0].value))).toBe(26000);
    expect(calls.some((u) => u === VCB_URL(TODAY))).toBe(true);
    // LME giao ngay: phiên gần nhất ≤ hôm nay (11/12), kèm tỷ giá cùng ngày
    expect(await sys(async (c) => Number((await c.query("select value from kmc.market_indices where series='copper_lme' and period_kind='day' and as_of='2026-12-11' and status='active'")).rows[0]?.value))).toBe(12007);
    expect(calls.some((u) => u === VCB_URL("2026-12-11"))).toBe(true);
    // Brent (FRED) + LLDPE (DCE/Sina) theo ngày, CEO 15/12/2026
    const day = async (s: string, d: string) => sys(async (c) => Number((await c.query("select value from kmc.market_indices where series=$1 and as_of=$2 and status='active'", [s, d])).rows[0]?.value));
    expect(await day("brent", "2026-12-08")).toBe(101.36);
    expect(await day("lldpe_dce", "2026-12-11")).toBe(7105);
    const bad = (async () => { throw new Error("mạng lỗi"); }) as typeof fetch;
    await sys((c) => c.query("update kmc.market_indices set status='void' where series='fx_usd_vnd' and as_of=$1", [TODAY]));
    const r3 = await sys((c) => refreshIndices(c, orgId, TODAY, bad));
    expect(r3.added).toBe(0); expect(r3.errors.join()).toMatch(/VCB .*mạng lỗi/);
    expect(await sys(async (c) => (await c.query("select count(*)::int n from kmc.market_indices where series='fx_usd_vnd' and as_of=$1 and status='active'", [TODAY])).rows[0].n)).toBe(0);
    // 0061: đóng quy tắc cũ (bảng không có updated_at) không còn lỗi
    expect(await err(web(binh, (c) => c.query("update kmc.competitor_rules set note = note where competitor='spl'")))).toBe("");
    // Sales không có quyền đọc chỉ số đối thủ
    expect(await web(sales, async (c) => (await c.query("select count(*)::int n from kmc.market_indices")).rows[0].n)).toBe(0);
  });
  it("lịch: chỉ phút 07 mỗi giờ, dừng khi đã cập nhật thành công trong ngày", async () => {
    expect(await sys((c) => indicesDue(c, new Date("2026-12-14T01:06:00Z")))).toBeNull();
    expect(await sys((c) => indicesDue(c, new Date("2026-12-14T01:07:00Z")))).toBeNull(); // r1/r2 thành công vừa ghi
  });
});
