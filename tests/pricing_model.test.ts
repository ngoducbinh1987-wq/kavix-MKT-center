/* Bảng giá theo Excel CEO duyệt 14/12/2026 — khớp từng ô Tong_hop; đồng Kavix = LME BQ tháng trước + phí gia công; tuần tự tính; quyền intel. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, asOwner } from "./helpers";
import { computeModel, type ModelParams, type Market } from "@/pricing/costModel";
import { saveParams, runModel, latestRun, modelWeeklyRun, latestParams } from "@/pricing/modelStore";
import { SYSTEM_ACTOR } from "@/pricing/store";
import fx from "./fixtures/pricing_model_2026-12-14.json";

const P = fx.params as unknown as ModelParams;
const MK = fx.market as unknown as Market;
const close = (a: number | null, b: number) => expect(Math.abs((a ?? NaN) - b)).toBeLessThan(1e-6);

describe("Khớp file Excel đã duyệt (cùng đầu vào → cùng kết quả từng ô)", () => {
  const r = computeModel(P, MK);
  it("A. chống nhiễu: bán lẻ, OEM, giá thành, Hottion, Việt Hàn, SPL 120/30", () => {
    fx.expected.S.forEach((e, i) => {
      const x = r.S.rows[i];
      close(x.retail.v, e[0]); close(x.hotion.v, e[1]); close(x.vh.v, e[2]); close(x.spl120.v, e[3]); close(x.spl30.v, e[4]); close(x.cost.v, e[5]);
      close(x.oem.v, fx.expected.S_oem[i]);
    });
    expect(r.S.rows.map((x) => x.oem.v)).toEqual([11340, 13580, 17930, 27250]);
    expect(r.S.rows[0].spl120.interp).toBe(true); expect(r.S.rows[1].hotion.interp).toBe(true); expect(r.S.rows[2].vh.interp).toBe(false);
  });
  it("B. không chống nhiễu: bán lẻ, OEM, giá thành, Hottion, Việt Hàn, SPL 180", () => {
    fx.expected.U.forEach((e, i) => {
      const x = r.U.rows[i];
      close(x.retail.v, e[0]); close(x.hotion.v, e[1]); close(x.vh.v, e[2]); close(x.spl180.v, e[3]); close(x.cost.v, e[4]);
      close(x.oem.v, fx.expected.U_oem[i]);
    });
  });
  it("Đồng Kavix = LME BQ tháng 11 × tỷ giá + phí gia công → 391.154 đ/kg sợi 0,24 (số CEO 15/12), OEM như Excel", () => {
    const m: Market = { ...MK, copper_override: undefined, lme_month_avg: 13165.88, lme_month: "2026-11", fx: 26180 };
    const r2 = computeModel(P, m);
    expect(Math.round(r2.kavix_copper.c024!)).toBe(391154);
    expect(Math.round(r2.kavix_copper.c020!)).toBe(391931);
  });
  it("Thiếu phí gia công hoặc LME BQ → OEM/giá thành N/A, không thay bằng 0; đối thủ vẫn tính", () => {
    const r3 = computeModel({ ...P, kavix: { ...P.kavix, copper_fee_024: null } }, { ...MK, copper_override: undefined, lme_month_avg: 13000, lme_month: "2026-11" });
    expect(r3.S.rows[0].oem.v).toBeNull(); expect(r3.S.rows[0].retail.v).toBeNull();
    expect(r3.S.rows[0].hotion.v).toBeGreaterThan(0); expect(r3.S.rows[0].vh.v).toBeGreaterThan(0);
    expect(r3.warnings.join()).toMatch(/phí gia công/);
  });
});

let orgId = "", binh = "", sales = "";
const web = <T,>(uid: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor: `user:${uid}`, role: "kmc_web" }, fn);
const sys = <T,>(fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor: SYSTEM_ACTOR, role: "kmc_worker" }, fn);

beforeAll(async () => {
  orgId = await resetDb();
  binh = await makeUser(orgId, "binh@test.vn", "ceo");
  sales = await makeUser(orgId, "sales@test.vn", "sales");
  await asOwner(orgId, async (c) => {
    await c.query("insert into kmc.pricing_access (org_id, user_id, scope, granted_by) values ($1,$2,'intel','test')", [orgId, binh]);
    for (const [s, k, d, v, u] of [["copper_lme", "day", "2026-12-11", 12007, "USD/t"], ["copper_lme", "month_avg", "2026-11-01", 13165.88, "USD/t"], ["fx_usd_vnd", "day", "2026-12-14", 26180, "VND/USD"]] as const)
      await c.query("insert into kmc.market_indices (org_id, series, period_kind, as_of, value, unit, source) values ($1,$2,$3,$4,$5,$6,'test')", [orgId, s, k, d, v, u]);
  });
});
afterAll(async () => { await closePool(); });

describe("Lưu tham số, tính tuần, quyền", () => {
  it("Bình lưu tham số + tính; LME giao ngay & tỷ giá lấy từ chỉ số tự cập nhật", async () => {
    await web(binh, (c) => saveParams(c, orgId, P, "Excel CEO duyệt 14/12/2026"));
    const r = await web(binh, (c) => runModel(c, orgId, "manual", "2026-12-14"));
    expect(r.status).toBe("partial"); expect(r.errors).toEqual(["Chưa lấy được LLDPE/Brent tự động → tạm dùng số trong file Excel đã duyệt"]);
    expect(r.market.lme).toBe(12007); expect(r.market.fx).toBe(26180); expect(r.market.lme_month).toBe("2026-11");
    expect(Math.round(r.result.kavix_copper.c024!)).toBe(391154);
    expect(r.result.S.rows[2].oem.v).toBe(17930);
  });
  it("Sales không đọc/ghi được tham số và kết quả (RLS intel)", async () => {
    expect(await web(sales, (c) => latestParams(c))).toBeNull();
    expect(await web(sales, (c) => latestRun(c))).toBeNull();
    await expect(web(sales, (c) => saveParams(c, orgId, P, "x"))).rejects.toThrow(/row-level|permission/);
  });
  it("Tham số và kết quả không sửa/xóa được (chỉ thêm phiên bản)", async () => {
    await expect(web(binh, (c) => c.query("update kmc.pricing_model_params set note = 'x'"))).rejects.toThrow();
    await expect(web(binh, (c) => c.query("delete from kmc.pricing_model_runs"))).rejects.toThrow();
  });
  it("Lịch tuần: thứ Hai 08:00 giờ VN chạy 1 lần; trước giờ đó không chạy", async () => {
    expect(await sys((c) => modelWeeklyRun(c, orgId, new Date("2026-12-14T00:30:00Z")))).toBeNull(); // 07:30 ICT
    const r = await sys((c) => modelWeeklyRun(c, orgId, new Date("2026-12-14T01:30:00Z")));
    expect(r?.status).toBe("partial"); // chưa có LLDPE/Brent tự động trong DB thử
    expect(await sys((c) => modelWeeklyRun(c, orgId, new Date("2026-12-14T05:00:00Z")))).toBeNull();
  });
});

describe("LLDPE + Brent tự động (CEO 15/12/2026 00:31)", () => {
  it("đọc CSV FRED và JSONP Sina (giá thanh toán s, thiếu thì c)", async () => {
    const { parseFredCsv, parseSinaKline } = await import("@/pricing/indices");
    expect(parseFredCsv("observation_date,DCOILBRENTEU\n2026-12-08,101.36\n2026-12-09,.\n")).toEqual([{ date: "2026-12-08", value: 101.36 }]);
    expect(parseSinaKline('var _L0=([{"d":"2026-12-10","c":"7120.000","s":"0"},{"d":"2026-12-11","o":"1","c":"7120.000","v":"9","s":"7105.00"}]);'))
      .toEqual([{ date: "2026-12-10", value: 7120 }, { date: "2026-12-11", value: 7105 }]);
  });
  it("có LLDPE/Brent tự động → hiện nay và mốc đối thủ lấy cùng nguồn; thiếu → dùng số Excel + lưu ý", async () => {
    const before = await web(binh, (c) => runModel(c, orgId, "manual", "2026-12-14"));
    expect(before.errors.join()).toMatch(/LLDPE\/Brent/);
    expect(before.market.lldpe).toBe(P.current_manual.lldpe);
    await asOwner(orgId, async (c) => {
      for (const [s, d, v, u] of [["lldpe_dce", "2026-12-11", 7105, "CNY/t"], ["brent", "2026-12-08", 101.36, "USD/bbl"],
        ["lldpe_dce", "2026-06-03", 7300, "CNY/t"], ["brent", "2026-06-03", 98, "USD/bbl"], ["lldpe_dce", "2026-11-13", 7200, "CNY/t"], ["brent", "2026-11-13", 96, "USD/bbl"],
        ["lldpe_dce", "2026-11-26", 7050, "CNY/t"], ["brent", "2026-11-26", 92, "USD/bbl"], ["lldpe_dce", "2026-08-06", 7400, "CNY/t"], ["brent", "2026-08-06", 80, "USD/bbl"]] as const)
        await c.query("insert into kmc.market_indices (org_id, series, period_kind, as_of, value, unit, source) values ($1,$2,'day',$3,$4,$5,'test')", [orgId, s, d, v, u]);
    });
    const r = await web(binh, (c) => runModel(c, orgId, "manual", "2026-12-14"));
    expect(r.status).toBe("ok");
    expect(r.market.lldpe).toBe(7105); expect(r.market.brent).toBe(101.36);
    expect(r.market.anchors_used.find((a) => a.key === "vh")).toMatchObject({ lldpe: 7300, brent: 98, lldpe_date: "2026-06-03" });
    expect(r.result.S.rows[2].oem.v).toBe(17930); // giá Kavix không phụ thuộc LLDPE/Brent
  });
});

describe("Giá Kavix đồng bộ cột KAVIX bán lẻ; Giám đốc duyệt trên Bảng so sánh", () => {
  it("trình duyệt → chờ duyệt đúng giá bảng → CEO duyệt → giá đang áp dụng = bảng; Sales không duyệt được", async () => {
    const { submitFromModel, decideFromModel, syncRows } = await import("@/pricing/modelStore");
    const { kavixPriceAt } = await import("@/pricing/store");
    await asOwner(orgId, async (c) => {
      for (const [code, sec, sh] of [["F120-KV15S2LZ", "1.5", true], ["F120-KV075U2LZ", "0.75", false]] as const)
        await c.query("insert into kmc.mes_products (org_id, code, sales_name, spec, source_ref) values ($1,$2,$3,$4,'test')", [orgId, code, `Cáp tín hiệu KAVIX F120 2 lõi x ${sec}mm, ${sh ? "có chống nhiễu" : "không chống nhiễu"}`, JSON.stringify({ cores: 2, shield: sh })]);
    });
    const V = { userId: binh, orgId, role: "ceo" };
    const n = await web(binh, (c) => submitFromModel(c, V, "2026-12-15"));
    expect(n).toBe(2);
    expect(await web(binh, (c) => submitFromModel(c, V, "2026-12-15"))).toBe(0); // không trình trùng
    const rows = await web(binh, async (c) => syncRows(c, await latestRun(c), "2026-12-15"));
    const s15 = rows.find((x) => x.sku === "F120-KV15S2LZ")!;
    expect(s15).toMatchObject({ model: 19900, state: "pending" });
    expect(rows.find((x) => x.sku === "F120-KV075U2LZ")?.model).toBe(12190);
    const ids = rows.map((x) => x.open!.id);
    await expect(web(sales, (c) => decideFromModel(c, { userId: sales, orgId, role: "sales" }, ids, "approved", ""))).rejects.toThrow(/BoD|row-level|permission/);
    expect(await web(binh, (c) => decideFromModel(c, V, ids, "approved", "ok"))).toBe(2);
    expect((await web(sales, (c) => kavixPriceAt(c, "F120-KV15S2LZ", "2026-12-15")))?.price).toBe(19900);
    expect((await web(binh, async (c) => syncRows(c, await latestRun(c), "2026-12-15"))).every((x) => x.state === "same")).toBe(true);
  });

  it("duyệt lần hai trong cùng ngày: giá mới áp dụng ngay, bản cũ cùng ngày/hẹn sau chuyển retired (lỗi prod 15/12/2026)", async () => {
    const { createKavixDraft, setKavixStatus, kavixPriceAt } = await import("@/pricing/store");
    const V = { userId: binh, orgId, role: "ceo" };
    const mk = async (price: number, from: string) => {
      const id = await web(binh, (c) => createKavixDraft(c, V, { sku: "F120-KV15S2LZ", price, effectiveFrom: from, note: "" }));
      await web(binh, (c) => setKavixStatus(c, V, id, "pending", ""));
      await web(binh, (c) => setKavixStatus(c, V, id, "approved", "ok"));
    };
    await mk(19950, "2026-12-17"); // bản hẹn sau
    await mk(19910, "2026-12-15"); // ban hành lại hôm nay → thay cả bản 15/12 cũ và bản hẹn 17/12
    expect((await web(sales, (c) => kavixPriceAt(c, "F120-KV15S2LZ", "2026-12-15")))?.price).toBe(19910);
    expect((await web(sales, (c) => kavixPriceAt(c, "F120-KV15S2LZ", "2026-12-20")))?.price).toBe(19910);
    const st = await asOwner(orgId, async (c) => (await c.query("select status, count(*)::int n from kmc.price_policies where sku = 'F120-KV15S2LZ' group by 1 order by 1")).rows);
    expect(st).toEqual([{ status: "approved", n: 1 }, { status: "retired", n: 2 }]);
  });
});

describe("Mô tả hàng hóa từ MES (CEO 15/12/2026 00:37)", () => {
  it("đúng mẫu anh Bình; mã lạ giữ nguyên, thiếu → chưa xác định", async () => {
    const { describeGoods } = await import("@/pricing/describe");
    const spec = { cores: 2, shield: true, sheath: "LSZH", insulation: "SIL", conductor_mat: "BC", m_per_pack: 500 };
    expect(describeGoods("F120-KV075S2LZ", "Cáp tín hiệu KAVIX F120 2 lõi x 0.75mm, có chống nhiễu (S), vỏ LSZH", spec)).toEqual({
      title: "Cáp tín hiệu chống cháy, chống nhiễu KAVIX F120 2×0,75 mm²", structure: "CU / Silicone Resin Ceramic Composite / AL-PET / LSZH", packing: "500 m/cuộn" });
    expect(describeGoods("F120-KV15U2LZ", "Cáp tín hiệu KAVIX F120 2 lõi x 1.5mm, không chống nhiễu (U), vỏ LSZH", { ...spec, shield: false, insulation: "MICA" }))
      .toEqual({ title: "Cáp tín hiệu chống cháy, không chống nhiễu KAVIX F120 2×1,5 mm²", structure: "CU / MICA / LSZH", packing: "500 m/cuộn" });
    expect(describeGoods("F120-KV10S2LZ", "Cáp tín hiệu KAVIX F120 2 lõi x 1mm, có chống nhiễu", null).packing).toBe("chưa xác định");
  });
});

describe("Brent từ Sina (FRED lỗi trên Vercel 15/12/2026)", () => {
  it("parseSinaGlobal đọc giá đóng cửa theo ngày", async () => {
    const { parseSinaGlobal } = await import("@/pricing/indices");
    expect(parseSinaGlobal('var _OIL=([{"date":"2026-12-11","open":"60.10","high":"61","low":"59.8","close":"60.75","volume":"1"},{"date":"2026-12-12","open":"60.7","close":"61.20"}]);'))
      .toEqual([{ date: "2026-12-11", value: 60.75 }, { date: "2026-12-12", value: 61.2 }]);
    expect(parseSinaGlobal("var _OIL=null;")).toEqual([]);
  });
});

describe("Brent nhiều nguồn dự phòng (15/12/2026 16:42)", () => {
  it("parseYahooChart / parseStooqCsv", async () => {
    const { parseYahooChart, parseStooqCsv } = await import("@/pricing/indices");
    expect(parseYahooChart({ chart: { result: [{ timestamp: [1765497600, 1765584000], indicators: { quote: [{ close: [61.234, null] }] } }] } }))
      .toEqual([{ date: "2025-12-12", value: 61.23 }]);
    expect(parseStooqCsv("Date,Open,High,Low,Close,Volume\n2026-12-11,60,61,59,60.75,100\n2026-12-12,N/D,,,,\n")).toEqual([{ date: "2026-12-11", value: 60.75 }]);
    expect(parseYahooChart(null)).toEqual([]);
  });
});

describe("Dây đơn KAVIX HOMESAFE (CEO 18/12/2026)", () => {
  it("mô tả theo mẫu CEO, lấy từ MES", async () => {
    const { describeGoods } = await import("@/pricing/describe");
    const spec = { cores: 1, shield: false, sheath: "Không", insulation: "SIL", conductor_mat: "BC", m_per_pack: 100 };
    expect(describeGoods("HOME-KV075X1SI", "Dây điện dân dụng KAVIX HOMESAFE 1 lõi x 0.75mm, Silicone", spec)).toEqual({
      title: "Dây điện dân dụng, cách điện silicone Composite KAVIX HOMESAFE 1×0,75 mm²", structure: "CU / Silicone Resin Ceramic Composite", packing: "100 m/cuộn" });
    expect(describeGoods("HOME-KV10X1SI", "Dây điện dân dụng KAVIX HOMESAFE 1 lõi x 1mm, Silicone", spec).title).toBe("Dây điện dân dụng, cách điện silicone Composite KAVIX HOMESAFE 1×1 mm²");
  });

  it("giá bán lẻ có số lẻ + OEM trong rules; Giám đốc duyệt ở mục Giá Kavix; Sales không duyệt được", async () => {
    const { decideFromModel } = await import("@/pricing/modelStore");
    const { kavixPriceAt } = await import("@/pricing/store");
    const id = await asOwner(orgId, async (c) => {
      await c.query("insert into kmc.mes_products (org_id, code, sales_name, spec, source_ref) values ($1,'HOME-KV075X1SI','Dây điện dân dụng KAVIX HOMESAFE 1 lõi x 0.75mm, Silicone','{}','test')", [orgId]);
      return (await c.query(`insert into kmc.price_policies (org_id, code, version, kind, sku, rules, effective_from) values ($1,'KAVIX-LIST-HOME-KV075X1SI-truc_tiep',1,'list_price','HOME-KV075X1SI',
        '{"price_vnd":5470.8,"oem_vnd":4950,"unit":"m","currency":"VND","vat":"excluded","channel":"truc_tiep"}','2026-12-18') returning id`, [orgId])).rows[0].id as string;
    });
    await web(binh, (c) => c.query("update kmc.price_policies set status = 'pending' where id = $1", [id]));
    await expect(web(sales, (c) => decideFromModel(c, { userId: sales, orgId, role: "sales" }, [id], "approved", ""))).rejects.toThrow(/BoD|row-level|permission/);
    expect(await web(binh, (c) => decideFromModel(c, { userId: binh, orgId, role: "ceo" }, [id], "approved", "ok"))).toBe(1);
    expect((await web(sales, (c) => kavixPriceAt(c, "HOME-KV075X1SI", "2026-12-18")))?.price).toBe(5470.8);
  });
});
