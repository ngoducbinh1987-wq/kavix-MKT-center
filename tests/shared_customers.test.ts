/* 0035 — Một bộ data khách hàng chung (CEO 11/12/2026 12:52). DB Postgres thật. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, asOwner, ctxOf } from "./helpers";
import { ingestInboundLead, InboundLeadSchema } from "@/core/leads";
import { findSharedCustomer, sharedCustomerSummary } from "@/core/customers";
import { keepVerifiable, ingestDiscovered } from "@/agents/prospecting";
import { hashPhone } from "@/v31/ads/meta_messages";
import { randomBytes, createHash } from "node:crypto";

let orgId: string;
const TOKEN = randomBytes(24).toString("hex"); // token thử, chỉ nạp mã băm vào DB test
const master = (phone: string) => asOwner(orgId, async (c) => (await c.query("select * from kmc.customer_master where phone = $1", [phone])).rows[0]);
const lead = (event_id: string, phone: string, extra: Record<string, unknown> = {}) => InboundLeadSchema.parse({
  event_id, form: "rfq", contact_name: "Anh Hưng", phone, province: "Hà Nội", need: "Báo giá cáp F120 cho công trình", consent: true, ...extra,
});

beforeAll(async () => {
  orgId = await resetDb();
  await asOwner(orgId, async (c) => {
    await c.query("insert into kmc.sheet_sync_tokens (token_sha, label) values ($1, 'test')", [createHash("sha256").update(TOKEN).digest("hex")]);
    await c.query("insert into kmc.customer_exclusions (phone, company, reason) values ('0900000013', 'Công ty Đã Mua', 'Trạng thái đã mua')");
    await c.query(`insert into kmc.customer_master (org_id, ma_kh, phone, phone_type, company, customer_group, potential, kavix_status, fb_use, heizka_status, heizka_sale, origin_sources, update_source)
                   values ($1, 'KH000001', '0900000011', 'Di động', 'Công ty PCCC Cũ', 'Nhà thầu / thương mại PCCC', 'A - Cao', 'Chưa liên hệ', 'Có', 'Đã báo giá', 'Sale A', 'Sale Heizka 01-06', 'Nhập data gốc (4 file Heizka)')`, [orgId]);
  });
});
afterAll(async () => { await closePool(); });

describe("Lead CRM → data chung", () => {
  it("lead mới có số di động tự vào data chung, ghi nguồn KMC", async () => {
    await withOrg(ctxOf(orgId), (c) => ingestInboundLead(c, orgId, "website", "h1", lead("ev-shared-1", "+84 900 000 012")));
    const m = await master("0900000012");
    expect(m).toMatchObject({ phone_type: "Di động", full_name: "Anh Hưng", kavix_status: "Mới (lead)", update_source: "KMC - website", updated_by: "KMC", fb_use: "Có" });
    expect(m.ma_kh).toMatch(/^KH\d{6}$/);
  });
  it("lead trùng số đã có: cập nhật trạng thái, không ghi đè thông tin cũ", async () => {
    await withOrg(ctxOf(orgId), (c) => ingestInboundLead(c, orgId, "website", "h2", lead("ev-shared-2", "0900000011", { contact_name: "Chị Lan" })));
    const m = await master("0900000011");
    expect(m).toMatchObject({ ma_kh: "KH000001", company: "Công ty PCCC Cũ", full_name: "Chị Lan", heizka_status: "Đã báo giá", kavix_status: "Mới (lead)" });
    expect(m.update_source).toMatch(/^KMC/);
    const log = await asOwner(orgId, async (c) => (await c.query("select action from kmc.customer_master_log where phone = '0900000011'")).rows);
    expect(log.map((x) => x.action)).toContain("Cập nhật");
  });
  it("số bàn không vào data chung", async () => {
    await withOrg(ctxOf(orgId), (c) => ingestInboundLead(c, orgId, "website", "h3", lead("ev-shared-3", "024 3000 0001")));
    expect(await master("02430000001")).toBeUndefined();
  });
  it("khách cũ đã mua Heizka gửi lead: vào data nhưng không chạy quảng cáo", async () => {
    await withOrg(ctxOf(orgId), (c) => ingestInboundLead(c, orgId, "website", "h4", lead("ev-shared-4", "0900000013")));
    expect(await master("0900000013")).toMatchObject({ fb_use: "Không", fb_exclude_reason: "Đã mua Heizka" });
  });
});

describe("CRM và A07 đọc data chung", () => {
  it("tra theo số (mọi cách viết) và báo khách đã mua Heizka", async () => {
    const a = await withOrg(ctxOf(orgId), (c) => findSharedCustomer(c, { phone: "+84900000011" }));
    expect(a).toMatchObject({ ma_kh: "KH000001", bought_heizka: false });
    expect(sharedCustomerSummary(a!)).toMatch(/KH000001.*A - Cao.*Đã báo giá/);
    const b = await withOrg(ctxOf(orgId), (c) => findSharedCustomer(c, { phone: "0900 000 013" }));
    expect(b?.bought_heizka).toBe(true);
    expect(await withOrg(ctxOf(orgId), (c) => findSharedCustomer(c, { phone: "0900000000" }))).toBeNull();
  });
  it("A07 tìm ra doanh nghiệp đã có trong data chung → ghi rõ cho Sales", async () => {
    await asOwner(orgId, (c) => c.query("update kmc.customer_master set tax_code = '0100000001' where ma_kh = 'KH000001'"));
    const found = {
      search_results: [{ url: "https://trangvangvietnam.com/listings/9-pccc-cu.html", title: "Công ty PCCC Cũ" }],
      companies: [{ legal_name: "Công ty PCCC Cũ", province: "Hà Nội", category: "nha_thau_pccc", tax_code: "0100000001", business_phone: "024 3000 0002",
        evidence: "Thi công hệ thống báo cháy", source_url: "https://trangvangvietnam.com/listings/9-pccc-cu.html", approach: "Giới thiệu cáp F120" }],
    };
    const k = keepVerifiable(found as never, "Hà Nội");
    const r = await withOrg(ctxOf(orgId), (c) => ingestDiscovered(c, orgId, k.rows));
    expect(r.known).toBe(1);
    const co = await asOwner(orgId, async (c) => (await c.query("select next_action from kmc.companies where tax_code = '0100000001'")).rows[0]);
    expect(co.next_action).toMatch(/Đã có trong data chung KH000001/);
  });
  it("doanh nghiệp KMC có số di động tự vào data chung", async () => {
    await asOwner(orgId, (c) => c.query(`insert into kmc.companies (org_id, legal_name, normalized_name, business_phone, province, category, tier, status, created_by)
                                          values ($1, 'Công ty Đại lý Mới', 'dai ly moi', '0900 000 014', 'Bắc Ninh', 'dai_ly_vat_tu_dien', 'B', 'new', 'agent:A07')`, [orgId]));
    expect(await master("0900000014")).toMatchObject({ company: "Công ty Đại lý Mới", customer_group: "Đại lý / thương mại vật tư", potential: "B - Khá", update_source: "KMC - Tìm khách doanh nghiệp" });
  });
});

describe("Quảng cáo Meta lấy tệp từ data chung", () => {
  it("seed: nhóm phù hợp, chạy được FB, bỏ khách đã mua; exclude: khách đã mua", async () => {
    const [seed, excl] = await withOrg(ctxOf(orgId), async (c) => [
      (await c.query("select h from kmc.ad_audience_hashes('seed') h")).rows.map((r) => r.h),
      (await c.query("select h from kmc.ad_audience_hashes('exclude') h")).rows.map((r) => r.h),
    ]);
    expect(seed).toContain(hashPhone("84900000011"));
    expect(seed).toContain(hashPhone("84900000014"));
    expect(seed).not.toContain(hashPhone("84900000013"));
    expect(seed).toContain(hashPhone("84900000012")); // lead mới KMC phân nhóm nhà thầu → vào tệp nguồn
    expect(excl).toEqual([hashPhone("84900000013")]);
  });
});

describe("Google Sheet ↔ data chung (RPC)", () => {
  it("token sai bị chặn; sửa trên Sheet ghi nhật ký và nguồn", async () => {
    await expect(asOwner(orgId, (c) => c.query("select public.kmc_sheet_pull('sai', null)"))).rejects.toThrow(/token sai/);
    const r = await asOwner(orgId, async (c) => (await c.query("select public.kmc_sheet_push($1, $2::jsonb, 'edit') r",
      [TOKEN, JSON.stringify([{ phone: "0900000011", potential: "B - Khá", update_source: "Google Sheet", updated_by: "sale@kavix.vn" }, { phone: "02430000001" }])])).rows[0].r);
    expect(r).toMatchObject({ updated: 1, invalid: [{ phone: "02430000001" }] });
    expect(await master("0900000011")).toMatchObject({ potential: "B - Khá", update_source: "Google Sheet", updated_by: "sale@kavix.vn" });
  });
});
