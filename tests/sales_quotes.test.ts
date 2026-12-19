/* Báo giá Sales form chung Kavix (CEO 18/12/2026): ngưỡng giảm 3%, quản lý cấp cao duyệt, báo giá ngoài KMC, hợp đồng, hóa đơn MISA. Postgres thật. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, asOwner } from "./helpers";
import type { Who } from "@/v41/inbox";
import { createSalesQuote, decideSalesQuote, markQuoteSent, recordExternalQuote, setQuoteOutcome, addInvoice, cancelInvoice, linkInvoice,
  parseMisaPaste, salesMoneyKpis, catalog } from "@/v41/sales_quotes";
import { quotePdf } from "@/v41/quote_pdf";

let orgId: string, ceoId: string, salesId: string, sales2Id: string, bodId: string;
let ceo: Who, sales: Who, sales2: Who, bod: Who;
const as = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor, role: "kmc_worker" }, fn);
const web = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor, role: "kmc_web" }, fn);
const u = <T,>(w: Who, fn: Parameters<typeof withOrg<T>>[1]) => web<T>(`user:${w.userId}`, fn);
const err = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const q1 = async (sql: string, p: unknown[] = []) => as("system:test", async (c) => (await c.query(sql, p)).rows[0]);

async function newLead(owner?: string) {
  return as("system:test", async (c) => (await c.query(
    "insert into kmc.leads (org_id, contact_name, source, lead_type, sales_owner) values ($1,'Anh Khách','meta_messenger','contact',$2) returning id", [orgId, owner ?? null])).rows[0].id as string);
}

beforeAll(async () => {
  orgId = await resetDb();
  ceoId = await makeUser(orgId, "ceo-q@kavix.vn", "ceo");
  salesId = await makeUser(orgId, "sales-q@kavix.vn", "sales");
  sales2Id = await makeUser(orgId, "sales2-q@kavix.vn", "sales");
  bodId = await makeUser(orgId, "gd-q@kavix.vn", "sales");
  ceo = { userId: ceoId, role: "ceo", orgId }; sales = { userId: salesId, role: "sales", orgId };
  sales2 = { userId: sales2Id, role: "sales", orgId }; bod = { userId: bodId, role: "sales", orgId };
  await asOwner(orgId, (c) => c.query("insert into kmc.pricing_access (org_id, user_id, scope, granted_by) values ($1,$2,'quote_senior','test')", [orgId, bodId]));
  for (const [sku, p] of [["F120-KV15S2LZ", 20000], ["HOME-KV15X1SI", 8000]] as const) {
    const id = await web(`user:${ceoId}`, async (c) => (await c.query(
      "insert into kmc.price_policies (org_id, code, kind, sku, rules, effective_from) values ($1,$2,'list_price',$3,$4, date '2026-12-01') returning id",
      [orgId, `LP-${sku}`, sku, JSON.stringify({ price_vnd: p, unit: "m", vat: "excluded" })])).rows[0].id);
    await web(`user:${ceoId}`, (c) => c.query("update kmc.price_policies set status = 'approved', approved_by = $2, approved_at = now() where id = $1", [id, ceoId]));
  }
  await asOwner(orgId, (c) => c.query("insert into kmc.mes_products (org_id, code, sales_name, spec, spec_status, source_ref) values ($1,'F120-KV15S2LZ','Cáp chống cháy chống nhiễu 2 lõi x1.5mm2','{\"cores\":2,\"shield\":true,\"conductor_mat\":\"CU\",\"insulation\":\"SIL\",\"sheath\":\"LSZH\",\"m_per_pack\":200}','RELEASED','test')", [orgId])).catch(() => undefined);
});
afterAll(async () => { await closePool(); });

describe("Form báo giá chung: ngưỡng giảm 3%", () => {
  it("giá niêm yết đang hiệu lực lấy đúng 2 mã", async () => {
    const cat = await u(sales, (c) => catalog(c));
    expect(cat.map((x) => x.sku).sort()).toEqual(["F120-KV15S2LZ", "HOME-KV15X1SI"]);
  });

  it("giảm ≤3% (và tăng giá) → Sales tự chốt ngay; DB tự tính mức giảm", async () => {
    const lead = await newLead(salesId);
    const r = await u(sales, (c) => createSalesQuote(c, sales, { leadId: lead, lines: [{ sku: "F120-KV15S2LZ", qty: 1000, unit_price: 19400 }, { sku: "HOME-KV15X1SI", qty: 500, unit_price: 8500 }] }));
    expect(r.status).toBe("approved");
    expect(r.maxDisc).toBe(3);
    const q = await q1("select * from kmc.quotes where id = $1", [r.quoteId]);
    expect(Number(q.amount_vnd)).toBe(19400 * 1000 + 8500 * 500);
    await u(sales, (c) => markQuoteSent(c, sales, r.quoteId, "zalo"));
    expect((await q1("select status, sent_channel from kmc.quotes where id = $1", [r.quoteId]))).toMatchObject({ status: "sent", sent_channel: "zalo" });
  });

  it("giảm >3% → chờ quản lý cấp cao; Sales không gửi/không tự duyệt; DB chặn lách", async () => {
    const lead = await newLead(salesId);
    const r = await u(sales, (c) => createSalesQuote(c, sales, { leadId: lead, lines: [{ sku: "F120-KV15S2LZ", qty: 100, unit_price: 19000 }] }));
    expect(r.status).toBe("pending_approval");
    expect(r.maxDisc).toBe(5);
    expect(await err(u(sales, (c) => markQuoteSent(c, sales, r.quoteId, "zalo")))).toMatch(/chưa được quản lý duyệt/);
    expect(await err(u(sales2, (c) => decideSalesQuote(c, sales2, r.quoteId, true, "")))).toMatch(/quản lý cấp cao/);
    // Lách bằng SQL: tự gắn phiếu đã duyệt do Sales chốt → DB chặn
    const msg = await err(u(sales, async (c) => {
      const h = (await c.query("select kmc.quote_hash(lead_id, items, amount_vnd, valid_until) h from kmc.quotes where id = $1", [r.quoteId])).rows[0].h;
      const ap = (await c.query(`insert into kmc.approvals (org_id, action_type, target_type, target_id, artifact_hash, scope, summary, requested_by_agent, status, approver_id, decided_at, expires_at)
        values ($1,'price_commit','quote',$2,$3,'{}','x','SYSTEM','approved',$4, now(), now() + interval '1 hour') returning id`, [orgId, r.quoteId, h, salesId])).rows[0].id;
      await c.query("update kmc.quotes set status = 'approved', approval_id = $2 where id = $1", [r.quoteId, ap]);
    }));
    expect(msg).toMatch(/QUOTE_DISCOUNT_NEEDS_SENIOR/);
    // Có thông báo cho CEO + Giám đốc (BoD)
    const nt = await q1("select count(*)::int n from kmc.notifications where kind = 'quote_approval' and link = $1", [`/sales/quotes/${r.quoteId}`]);
    expect(nt.n).toBe(2);
    // Giám đốc (BoD) duyệt được
    await u(bod, (c) => decideSalesQuote(c, bod, r.quoteId, true, "Khách lớn"));
    expect((await q1("select status from kmc.quotes where id = $1", [r.quoteId])).status).toBe("approved");
  });

  it("quản lý không duyệt → về nháp kèm lý do; CEO tự lập mức giảm lớn → chốt ngay", async () => {
    const lead = await newLead(salesId);
    const r = await u(sales, (c) => createSalesQuote(c, sales, { leadId: lead, lines: [{ sku: "F120-KV15S2LZ", qty: 100, unit_price: 18000 }] }));
    expect(await err(u(ceo, (c) => decideSalesQuote(c, ceo, r.quoteId, false, "")))).toMatch(/lý do/);
    await u(ceo, (c) => decideSalesQuote(c, ceo, r.quoteId, false, "Giảm quá sâu"));
    expect(await q1("select status, feedback from kmc.quotes where id = $1", [r.quoteId])).toMatchObject({ status: "draft", feedback: "Quản lý không duyệt: Giảm quá sâu" });
    const r2 = await u(ceo, (c) => createSalesQuote(c, ceo, { leadId: lead, lines: [{ sku: "F120-KV15S2LZ", qty: 100, unit_price: 18000 }] }));
    expect(r2.status).toBe("approved");
  });

  it("mã chưa có giá niêm yết → không lập được; Sales khác không lập cho khách người khác", async () => {
    const lead = await newLead(salesId);
    expect(await err(u(sales, (c) => createSalesQuote(c, sales, { leadId: lead, lines: [{ sku: "CTRL-XYZ", qty: 1, unit_price: 1000 }] })))).toMatch(/chưa có giá niêm yết/);
    expect(await err(u(sales2, (c) => createSalesQuote(c, sales2, { leadId: lead, lines: [{ sku: "F120-KV15S2LZ", qty: 1, unit_price: 20000 }] })))).toMatch(/Sales khác/);
  });
});

describe("Báo giá lập ngoài KMC (Zalo/Messenger)", () => {
  it("ghi nhận được, không cần duyệt; giảm vượt ngưỡng → báo quản lý cấp cao", async () => {
    const lead = await newLead(salesId);
    const r = await u(sales, (c) => recordExternalQuote(c, sales, { leadId: lead, externalRef: "BG-ZL-01", amount: 0, sentAt: "2026-12-17", channel: "zalo",
      lines: [{ sku: "F120-KV15S2LZ", qty: 200, unit_price: 18800 }] }));
    expect(r.overLimit).toBe(true);
    expect(r.maxDisc).toBe(6);
    const q = await q1("select status, computed_by, amount_vnd, sent_channel, external_ref from kmc.quotes where id = $1", [r.quoteId]);
    expect(q).toMatchObject({ status: "sent", computed_by: "external", sent_channel: "zalo", external_ref: "BG-ZL-01" });
    expect(Number(q.amount_vnd)).toBe(200 * 18800);
    expect((await q1("select count(*)::int n from kmc.notifications where kind = 'quote_over_limit'")).n).toBe(2);
    // Chỉ có tổng tiền (không dòng hàng) vẫn ghi được
    const r2 = await u(sales, (c) => recordExternalQuote(c, sales, { leadId: lead, amount: 15_000_000, sentAt: "2026-12-16", channel: "messenger" }));
    expect(r2.maxDisc).toBeNull();
  });
});

describe("Hợp đồng và doanh thu theo hóa đơn MISA", () => {
  it("khách đồng ý → hợp đồng; hóa đơn gắn HĐ → doanh thu theo ngày hóa đơn; hủy hóa đơn → trừ", async () => {
    const lead = await newLead(salesId);
    const r = await u(sales, (c) => createSalesQuote(c, sales, { leadId: lead, lines: [{ sku: "F120-KV15S2LZ", qty: 1000, unit_price: 20000 }], distributor: "NPP Miền Bắc" }));
    await u(sales, (c) => markQuoteSent(c, sales, r.quoteId, "email"));
    expect(await err(u(sales, (c) => setQuoteOutcome(c, sales, r.quoteId, "accepted", { contract: { contractNo: "", signedAt: "2026-12-18", value: 1 } })))).toMatch(/số hợp đồng/);
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const o = await u(sales, (c) => setQuoteOutcome(c, sales, r.quoteId, "accepted", { contract: { contractNo: "HD-001", signedAt: today, value: 20_000_000 } }));
    const ord = await q1("select * from kmc.orders where id = $1", [o.orderId]);
    expect(ord).toMatchObject({ contract_no: "HD-001", distributor: "NPP Miền Bắc", quote_id: r.quoteId, status: "confirmed" });
    expect(ord.actual_revenue).toBeNull();
    expect((await q1("select status from kmc.quotes where id = $1", [r.quoteId])).status).toBe("accepted");
    const i1 = await u(sales, (c) => addInvoice(c, sales, { no: "0000123", series: "1C26TKV", date: today, amount: 12_000_000, vat: 960_000, orderId: o.orderId }));
    await u(sales, (c) => addInvoice(c, sales, { no: "0000124", series: "1C26TKV", date: today, amount: 8_000_000 }));
    const dup = await u(sales, (c) => addInvoice(c, sales, { no: "0000124", series: "1C26TKV", date: today, amount: 8_000_000 }));
    expect(dup.duplicate).toBe(true);
    expect(Number((await q1("select actual_revenue from kmc.orders where id = $1", [o.orderId])).actual_revenue)).toBe(12_000_000);
    const inv2 = (await q1("select id from kmc.invoices where invoice_no = '0000124'")).id;
    await u(sales, (c) => linkInvoice(c, sales, inv2, o.orderId));
    expect(Number((await q1("select actual_revenue from kmc.orders where id = $1", [o.orderId])).actual_revenue)).toBe(20_000_000);
    expect(await err(u(sales, (c) => cancelInvoice(c, sales, i1.id!)))).toMatch(/CEO/);
    await u(ceo, (c) => cancelInvoice(c, ceo, i1.id!));
    expect(Number((await q1("select actual_revenue from kmc.orders where id = $1", [o.orderId])).actual_revenue)).toBe(8_000_000);
    expect(await err(u(sales, (c) => c.query("delete from kmc.invoices where id = $1", [inv2])))).toMatch(/permission denied/);
    const k = await u(ceo, (c) => salesMoneyKpis(c, today.slice(0, 7)));
    expect(k.contracts_v).toBeGreaterThanOrEqual(20_000_000);
    expect(k.revenue_v).toBe(8_000_000);
  });

  it("khách từ chối phải ghi lý do", async () => {
    const lead = await newLead(salesId);
    const r = await u(sales, (c) => createSalesQuote(c, sales, { leadId: lead, lines: [{ sku: "HOME-KV15X1SI", qty: 10, unit_price: 8000 }] }));
    await u(sales, (c) => markQuoteSent(c, sales, r.quoteId, "zalo"));
    expect(await err(u(sales, (c) => setQuoteOutcome(c, sales, r.quoteId, "rejected", { reason: "" })))).toMatch(/lý do/);
    await u(sales, (c) => setQuoteOutcome(c, sales, r.quoteId, "rejected", { reason: "Giá cao hơn đối thủ" }));
    expect((await q1("select status, feedback from kmc.quotes where id = $1", [r.quoteId]))).toMatchObject({ status: "rejected", feedback: "Giá cao hơn đối thủ" });
  });

  it("báo giá quá hạn tự chuyển hết hạn", async () => {
    const lead = await newLead(salesId);
    const r = await u(sales, (c) => createSalesQuote(c, sales, { leadId: lead, lines: [{ sku: "HOME-KV15X1SI", qty: 10, unit_price: 8000 }] }));
    await u(sales, (c) => markQuoteSent(c, sales, r.quoteId, "zalo"));
    await asOwner(orgId, async (c) => {
      await c.query("alter table kmc.quotes disable trigger quotes_guard");
      await c.query("update kmc.quotes set valid_until = current_date - 3 where id = $1", [r.quoteId]);
      await c.query("alter table kmc.quotes enable trigger quotes_guard");
    });
    const n = (await q1("select kmc.expire_quotes() n")).n;
    expect(n).toBeGreaterThanOrEqual(1);
    expect((await q1("select status from kmc.quotes where id = $1", [r.quoteId])).status).toBe("expired");
  });
});

describe("Dán bảng kê MISA + PDF báo giá", () => {
  it("nhận diện cột tiếng Việt, số kiểu Việt Nam, bỏ dòng tổng", () => {
    const t = "Bảng kê hóa đơn\nNgày hóa đơn\tKý hiệu\tSố hóa đơn\tTên người mua\tMã số thuế\tTiền hàng\tTiền thuế GTGT\tTổng tiền thanh toán\n"
      + "17/12/2026\t1C26TKV\t0000125\tCông ty A\t0101234567\t10.000.000\t800.000\t10.800.000\n"
      + "18/12/2026\t1C26TKV\t0000126\tCông ty B\t\t5.500.000\t440.000\t5.940.000\n"
      + "Tổng cộng\t\t\t\t\t15.500.000\t1.240.000\t16.740.000\n";
    const r = parseMisaPaste(t);
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ no: "0000125", date: "2026-12-17", series: "1C26TKV", buyer: "Công ty A", taxCode: "0101234567", amount: 10_000_000, vat: 800_000, total: 10_800_000 });
    expect(parseMisaPaste("a\tb\n1\t2").errors[0]).toMatch(/tiêu đề/);
  });

  it("PDF tiếng Việt, cùng báo giá → cùng mã băm (đối chiếu được khi Sales gửi Zalo)", async () => {
    const q = { quote_ref: "BG-20261218-001", created_at: new Date("2026-12-18T03:00:00Z"), valid_until: "2026-12-25", amount_vnd: 19_400_000,
      items: [{ sku: "F120-KV15S2LZ", name: "Cáp chống cháy", qty: 1000, unit: "m", list_price: 20000, unit_price: 19400, discount_pct: 3, amount: 19_400_000 }],
      pricing_snapshot: { terms: { payment: "Thanh toán 100% trước khi giao" } }, distributor: "NPP Miền Bắc" };
    const who = { customer: "Anh Khách", company: "Công ty Xây lắp Điện", phone: "0912345678", sales: "Nguyễn Văn Sales", salesPhone: null, salesEmail: "sales@kavix.vn" };
    const a = await quotePdf(q, who, { name: "Công ty Kavix (thử)", address: "Hà Nội" });
    const b = await quotePdf(q, who, { name: "Công ty Kavix (thử)", address: "Hà Nội" });
    expect(Buffer.from(a).subarray(0, 5).toString()).toBe("%PDF-");
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});
