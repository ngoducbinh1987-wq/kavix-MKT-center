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
    expect(r.status).toBe("ok");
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
    expect(r?.status).toBe("ok");
    expect(await sys((c) => modelWeeklyRun(c, orgId, new Date("2026-12-14T05:00:00Z")))).toBeNull();
  });
});
