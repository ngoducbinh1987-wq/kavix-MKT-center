/* 0037 — Điểm chất lượng + hạng tự tính trên data khách hàng chung (CEO 11/12/2026 13:46). DB Postgres thật. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, asOwner, ctxOf } from "./helpers";
import { ingestInboundLead, InboundLeadSchema } from "@/core/leads";
import { findSharedCustomer } from "@/core/customers";
import { randomBytes, createHash } from "node:crypto";

let orgId: string;
const TOKEN = randomBytes(24).toString("hex");
const today = new Date();
const dmy = (d: Date) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
const recent = dmy(new Date(today.getTime() - 30 * 86400e3));
const old = dmy(new Date(today.getTime() - 900 * 86400e3));

const q = (phone: string) => asOwner(orgId, async (c) =>
  (await c.query("select quality_score, quality_tier, quality_reason, updated_at from kmc.customer_master where phone = $1", [phone])).rows[0]);
const push = (rows: unknown[]) => asOwner(orgId, async (c) =>
  (await c.query("select public.kmc_sheet_push($1, $2::jsonb, 'edit') r", [TOKEN, JSON.stringify(rows)])).rows[0].r);
const add = (phone: string, f: Record<string, string | null>) => asOwner(orgId, (c) => c.query(
  `insert into kmc.customer_master (org_id, ma_kh, phone, phone_type, full_name, company, tax_code, email, province, region, customer_group,
     potential, kavix_status, fb_use, heizka_status, old_class, origin_date, update_source)
   values ($1, kmc.next_ma_kh(), $2, 'Di động', $3, $4, $5, $6, $7, $8, $9, coalesce($10, 'Chưa đánh giá'), coalesce($11, 'Chưa liên hệ'), 'Có', $12, $13, $14, 'Nhập data gốc')`,
  [orgId, phone, f.full_name ?? null, f.company ?? null, f.tax_code ?? null, f.email ?? null, f.province ?? null, f.region ?? null,
    f.customer_group ?? null, f.potential ?? null, f.kavix_status ?? null, f.heizka_status ?? null, f.old_class ?? null, f.origin_date ?? null]));

beforeAll(async () => {
  orgId = await resetDb();
  await asOwner(orgId, (c) => c.query("insert into kmc.sheet_sync_tokens (token_sha, label) values ($1, 'test')",
    [createHash("sha256").update(TOKEN).digest("hex")]));
  // Vàng: đã báo giá (40) + PCCC (25) + công ty, họ tên (9) + Hà Nội (10) + data mới (10) = 94
  await add("0900000021", { full_name: "Anh Nam", company: "Công ty PCCC Nam", province: "Hà Nội", region: "Bắc",
    customer_group: "Nhà thầu / thương mại PCCC", heizka_status: "Đã báo giá", origin_date: recent });
  // Lạnh: danh bạ, không thông tin
  await add("0900000022", {});
  // Đồng: đại lý vật tư (20) + miền Nam (3) + data cũ (0) = 23
  await add("0900000023", { customer_group: "Đại lý / thương mại vật tư", region: "Nam", origin_date: old });
  // Loại: Heizka ghi Bỏ
  await add("0900000024", { customer_group: "Nhà thầu / thương mại PCCC", heizka_status: "Bỏ" });
  // Loại: data học viên
  await add("0900000025", { full_name: "Học viên A", customer_group: "Kỹ sư / học viên PCCC" });
});
afterAll(async () => { await closePool(); });

describe("Tự chấm điểm khi thêm khách", () => {
  it("chia đúng hạng Vàng / Đồng / Lạnh và ghi lý do", async () => {
    expect(await q("0900000021")).toMatchObject({ quality_score: 94, quality_tier: "Vàng" });
    expect((await q("0900000021")).quality_reason).toMatch(/Heizka 40.*nhóm 25.*khu vực 10.*độ mới 10/);
    expect(await q("0900000023")).toMatchObject({ quality_score: 23, quality_tier: "Đồng" });
    expect(await q("0900000022")).toMatchObject({ quality_score: 0, quality_tier: "Lạnh" });
  });
  it("loại khách Heizka đã bỏ và data học viên (điểm 0, có lý do)", async () => {
    expect(await q("0900000024")).toMatchObject({ quality_score: 0, quality_tier: "Loại", quality_reason: "Heizka ghi: Bỏ" });
    expect((await q("0900000025")).quality_reason).toMatch(/học viên/);
  });
});

describe("Tự phân loại lại khi có thay đổi", () => {
  it("Sales sửa trạng thái Kavix trên Sheet → điểm và hạng đổi ngay", async () => {
    await push([{ phone: "0900000023", kavix_status: "Yêu cầu báo giá" }]);
    expect(await q("0900000023")).toMatchObject({ quality_score: 73, quality_tier: "Vàng" });
    await push([{ phone: "0900000023", kavix_status: "Không nghe máy lần 2" }]);
    expect(await q("0900000023")).toMatchObject({ quality_score: 13, quality_tier: "Lạnh" });
    await push([{ phone: "0900000023", kavix_status: "Không nghe máy lần 3" }]);
    expect(await q("0900000023")).toMatchObject({ quality_tier: "Loại", quality_reason: "Gọi 3 lần không nghe máy" });
  });
  it("khách đã bỏ với Heizka nhưng tự gửi lead Kavix → không còn bị loại", async () => {
    const lead = InboundLeadSchema.parse({ event_id: "ev-q-1", form: "rfq", contact_name: "Anh Bỏ", phone: "0900000024",
      province: "Hà Nội", need: "Báo giá cáp F120", consent: true });
    await withOrg(ctxOf(orgId), (c) => ingestInboundLead(c, orgId, "website", "hq1", lead));
    const r = await q("0900000024");
    expect(r.quality_tier).not.toBe("Loại");
    expect(r.quality_score).toBeGreaterThanOrEqual(60); // lead mới 30 + PCCC 25 + họ tên 4 + Hà Nội 10
  });
  it("thêm vào danh sách đã mua Heizka → chuyển Loại", async () => {
    await asOwner(orgId, (c) => c.query("insert into kmc.customer_exclusions (phone, reason) values ('0900000021', 'Đã mua')"));
    expect(await q("0900000021")).toMatchObject({ quality_tier: "Loại", quality_reason: "Đã mua Heizka" });
  });
  it("khách mua Kavix → hạng Đã mua Kavix", async () => {
    await push([{ phone: "0900000022", kavix_status: "Đã mua (Kavix)" }]);
    expect(await q("0900000022")).toMatchObject({ quality_tier: "Đã mua Kavix" });
  });
});

describe("Sheet và CRM đọc điểm", () => {
  it("kmc_sheet_quality trả điểm + hạng mọi khách, tính lại không đổi Ngày cập nhật", async () => {
    const before = await q("0900000025");
    await asOwner(orgId, (c) => c.query("update kmc.customer_master set quality_score = null, quality_tier = null where phone = '0900000025'"));
    const all = await asOwner(orgId, async (c) => (await c.query("select public.kmc_sheet_quality($1) v", [TOKEN])).rows[0].v as [string, number, string][]);
    expect(all.find((x) => x[0] === "0900000025")).toEqual(["0900000025", 0, "Loại"]);
    expect(all.length).toBe(5);
    expect((await q("0900000025")).updated_at).toEqual(before.updated_at);
  });
  it("token sai bị chặn", async () => {
    await expect(asOwner(orgId, (c) => c.query("select public.kmc_sheet_quality('sai')"))).rejects.toThrow(/token sai/);
  });
  it("kmc_sheet_pull có thêm điểm + hạng", async () => {
    const rows = await asOwner(orgId, async (c) => (await c.query("select public.kmc_sheet_pull($1, null) v", [TOKEN])).rows[0].v);
    expect(rows[0]).toHaveProperty("quality_score");
    expect(rows[0]).toHaveProperty("quality_tier");
  });
  it("0049 (CEO 13/12 21:49): tệp Meta gồm Vàng/Bạc/Đồng/Lạnh, AI đoán, từ chối, không nghe máy lần 3, học viên, mức D; loại đã mua Heizka và số sai", async () => {
    const seed = async () => asOwner(orgId, async (c) => (await c.query("select h from kmc.ad_audience_hashes('seed') h")).rows.map((x) => x.h as string));
    const h = (p: string) => createHash("sha256").update("84" + p.slice(1)).digest("hex");
    await add("0900000026", { customer_group: "Nhà thầu ELV / IT" });
    await asOwner(orgId, (c) => c.query("update kmc.customer_master set industry_note = 'AI đoán (chờ sale xác nhận): FPT' where phone = '0900000026'"));
    await add("0900000031", { kavix_status: "Từ chối liên hệ" });
    await add("0900000032", { kavix_status: "Không nghe máy lần 3" });
    await add("0900000033", { potential: "D - Loại" });
    await add("0900000034", { kavix_status: "Sai số" });
    await add("0900000035", { customer_group: "Chủ đầu tư" });
    await add("0900000036", {}); // Lạnh
    await add("0900000037", { customer_group: "Nhà thầu / thương mại PCCC", heizka_status: "Bỏ" });
    expect((await q("0900000036")).quality_tier).toBe("Lạnh");
    expect((await q("0900000031")).quality_tier).toBe("Loại");
    expect((await q("0900000033")).quality_reason).toBe("Mức tiềm năng D");
    const s = await seed();
    for (const p of ["0900000023", "0900000026", "0900000031", "0900000032", "0900000033", "0900000035", "0900000036"]) expect(s.includes(h(p)) ? p : JSON.stringify(await q(p))).toBe(p);
    expect(s).not.toContain(h("0900000021")); // đã mua Heizka (test trước)
    expect(s).not.toContain(h("0900000022")); // đã mua Kavix (test trước)
    expect(s).toContain(h("0900000025")); // data học viên PCCC
    expect(s).not.toContain(h("0900000034")); // số sai
    expect(s).not.toContain(h("0900000037")); // Heizka ghi Bỏ: CEO chưa nhắc → chưa chạy
    // số khách đã mua Heizka: không vào tệp nguồn, nằm ở tệp loại trừ
    await asOwner(orgId, (c) => c.query("insert into kmc.customer_exclusions (phone, reason) values ('0900000035', 'test') on conflict do nothing"));
    expect(await seed()).not.toContain(h("0900000035"));
    // khách từ chối liên hệ qua Messenger (fb_use = Không, lý do từ chối) vẫn chạy; số Sales đánh "Không" vì lý do khác thì không
    await asOwner(orgId, (c) => c.query("update kmc.customer_master set fb_use = 'Không', fb_exclude_reason = 'Khách từ chối liên hệ' where phone = '0900000031'"));
    await asOwner(orgId, (c) => c.query("update kmc.customer_master set fb_use = 'Không', fb_exclude_reason = 'Sales loại' where phone = '0900000032'"));
    const s2 = await seed();
    expect(s2).toContain(h("0900000031"));
    expect(s2).not.toContain(h("0900000032"));
  });
  it("CRM đọc được hạng khách", async () => {
    const s = await withOrg(ctxOf(orgId), (c) => findSharedCustomer(c, { phone: "0900000024" }));
    expect(s).toMatchObject({ quality_tier: expect.any(String) });
  });
});
