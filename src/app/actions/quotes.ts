"use server";
/* Báo giá form chung Kavix, báo giá lập ngoài KMC, hợp đồng, hóa đơn MISA (CEO 18/12/2026). Lớp gọi mỏng: quyền và ngưỡng giảm
   nằm ở src/v41/sales_quotes.ts + DB (kmc.quote_guard). */
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";
import { runAction, str, num, safeBack } from "./run";
import { createSalesQuote, decideSalesQuote, markQuoteSent, recordExternalQuote, setQuoteOutcome, addInvoice, linkInvoice, cancelInvoice,
  parseMisaPaste, type FormLine } from "@/v41/sales_quotes";

const who = (u: Awaited<ReturnType<typeof requireAction>>) => ({ userId: u.userId, role: u.role, orgId: u.orgId });
const uuid = (f: FormData, k: string) => { const v = str(f, k, 60); if (!/^[0-9a-f-]{36}$/.test(v)) throw new AppError("BAD_ID", "Mã không hợp lệ", 400); return v; };
const optUuid = (f: FormData, k: string) => { const v = str(f, k, 60); return /^[0-9a-f-]{36}$/.test(v) ? v : null; };

/** Dòng hàng từ form: sku[], qty[], price[] (cùng thứ tự); dòng trống bỏ qua. */
function lines(f: FormData): FormLine[] {
  const sku = f.getAll("sku").map(String), qty = f.getAll("qty").map(String), price = f.getAll("price").map(String);
  const n = (s: string) => Number(s.replace(/[.\s]/g, "").replace(",", "."));
  return sku.map((s, i) => ({ sku: s.trim(), qty: n(qty[i] ?? ""), unit_price: n(price[i] ?? "") })).filter((l) => l.sku);
}

export async function createQuoteAction(f: FormData) {
  const u = await requireAction("crm.read");
  const leadId = uuid(f, "lead");
  return runAction(`/sales/quotes/new?lead=${leadId}`, async () => {
    const r = await db(u, (c) => createSalesQuote(c, who(u), {
      leadId, conversationId: optUuid(f, "conv"), lines: lines(f), validUntil: str(f, "valid_until", 10) || null,
      distributor: str(f, "distributor", 200) || null, payment: str(f, "payment", 300) || null, shipping: str(f, "shipping", 300) || null, note: str(f, "note", 500) || null,
    }));
    return { msg: r.status === "approved" ? `Đã lập ${r.ref}: trong thẩm quyền, tải PDF để gửi khách` : `Đã lập ${r.ref}: giảm ${r.maxDisc}% vượt ngưỡng, đã gửi CEO/anh Giang duyệt`,
      to: `/sales/quotes/${r.quoteId}` };
  }, u);
}

async function decideQuote(f: FormData, ok: boolean) {
  const u = await requireAction("crm.read");
  const id = uuid(f, "id");
  return runAction(`/sales/quotes/${id}`, async () => {
    const note = str(f, "note", 500);
    if (!ok && note.length < 3) throw new AppError("NOTE_REQUIRED", "Ghi lý do không duyệt để Sales sửa", 422);
    await db(u, (c) => decideSalesQuote(c, who(u), id, ok, note));
    return ok ? "Đã duyệt báo giá, Sales tải PDF gửi khách được" : "Đã trả báo giá về Sales kèm lý do";
  }, u);
}
export async function approveQuoteDecision(f: FormData) { return decideQuote(f, true); }
export async function rejectQuoteDecision(f: FormData) { return decideQuote(f, false); }

export async function markSentAction(f: FormData) {
  const u = await requireAction("crm.read");
  const id = uuid(f, "id");
  return runAction(`/sales/quotes/${id}`, async () => { await db(u, (c) => markQuoteSent(c, who(u), id, str(f, "channel", 20))); return "Đã ghi nhận gửi khách"; }, u);
}

export async function outcomeAction(f: FormData) {
  const u = await requireAction("crm.read");
  const id = uuid(f, "id");
  return runAction(`/sales/quotes/${id}`, async () => {
    const o = str(f, "outcome", 10) === "accepted" ? "accepted" : "rejected";
    await db(u, (c) => setQuoteOutcome(c, who(u), id, o, o === "rejected" ? { reason: str(f, "reason", 500) } : {
      contract: { contractNo: str(f, "contract_no", 60), signedAt: str(f, "signed_at", 10), value: num(f, "value") ?? 0,
        distributor: str(f, "distributor", 200) || null, note: str(f, "note", 500) || null } }));
    return o === "accepted" ? "Đã ghi hợp đồng — tính vào doanh số ký" : "Đã ghi khách từ chối";
  }, u);
}

export async function externalQuoteAction(f: FormData) {
  const u = await requireAction("crm.read");
  return runAction(safeBack(f, "/sales/quotes"), async () => {
    const r = await db(u, (c) => recordExternalQuote(c, who(u), {
      leadId: uuid(f, "lead"), externalRef: str(f, "external_ref", 60) || null, amount: num(f, "amount") ?? 0, sentAt: str(f, "sent_at", 10),
      channel: str(f, "channel", 20), validUntil: str(f, "valid_until", 10) || null, lines: lines(f), distributor: str(f, "distributor", 200) || null, note: str(f, "note", 500) || null,
    }));
    return { msg: r.overLimit ? `Đã ghi ${r.ref}. Giảm ${r.maxDisc}% vượt ngưỡng: đã báo CEO/anh Giang` : `Đã ghi nhận báo giá ${r.ref}`, to: `/sales/quotes/${r.quoteId}` };
  }, u);
}

export async function addInvoiceAction(f: FormData) {
  const u = await requireAction("crm.read");
  return runAction("/sales/invoices", async () => {
    const r = await db(u, (c) => addInvoice(c, who(u), { series: str(f, "series", 20) || null, no: str(f, "no", 40), date: str(f, "date", 10),
      buyer: str(f, "buyer", 200) || null, taxCode: str(f, "tax_code", 20) || null, amount: num(f, "amount") ?? NaN, vat: num(f, "vat"), total: num(f, "total"),
      orderId: optUuid(f, "order"), note: str(f, "note", 300) || null }));
    return r.duplicate ? "Hóa đơn này đã có, không nhập lại" : "Đã nhập hóa đơn";
  }, u);
}

export async function importMisaAction(f: FormData) {
  const u = await requireAction("crm.read");
  return runAction("/sales/invoices", async () => {
    const p = parseMisaPaste(String(f.get("paste") ?? "").slice(0, 400_000));
    if (!p.rows.length) throw new AppError("EMPTY", p.errors[0] ?? "Không đọc được dòng hóa đơn nào");
    if (p.rows.length > 2000) throw new AppError("TOO_MANY", "Tối đa 2.000 hóa đơn mỗi lần");
    let added = 0, dup = 0;
    await db(u, async (c) => { for (const r of p.rows) { const x = await addInvoice(c, who(u), r, "misa_import"); if (x.duplicate) dup++; else added++; } });
    return `Đã nhập ${added} hóa đơn${dup ? `, bỏ qua ${dup} hóa đơn đã có` : ""}${p.errors.length ? `, ${p.errors.length} dòng lỗi: ${p.errors.slice(0, 3).join("; ")}` : ""}`;
  }, u);
}

export async function linkInvoiceAction(f: FormData) {
  const u = await requireAction("crm.read");
  return runAction("/sales/invoices", async () => { await db(u, (c) => linkInvoice(c, who(u), uuid(f, "id"), optUuid(f, "order"))); return "Đã gắn hóa đơn vào hợp đồng"; }, u);
}

export async function cancelInvoiceAction(f: FormData) {
  const u = await requireAction("crm.read");
  return runAction("/sales/invoices", async () => { await db(u, (c) => cancelInvoice(c, who(u), uuid(f, "id"))); return "Đã hủy hóa đơn (không tính doanh thu)"; }, u);
}

/** CEO sửa thông tin công ty + điều kiện in trên báo giá. DB (sales_settings_guard) chỉ cho CEO. Ngưỡng giảm giữ nguyên trừ khi CEO đổi. */
export async function saveQuoteSettingsAction(f: FormData) {
  const u = await requireAction("crm.read");
  return runAction("/sales/quotes?tab=settings", async () => {
    if (u.role !== "ceo") throw new AppError("FORBIDDEN", "Chỉ CEO sửa cài đặt báo giá", 403);
    const lim = Number(str(f, "max_pct", 6).replace(",", "."));
    const days = Number(str(f, "valid_days", 4));
    if (!(lim >= 0 && lim <= 30)) throw new AppError("BAD", "Ngưỡng giảm phải từ 0 đến 30%");
    if (!(days >= 1 && days <= 90)) throw new AppError("BAD", "Hiệu lực từ 1 đến 90 ngày");
    const company: Record<string, unknown> = {};
    for (const k of ["name", "address", "tax_code", "hotline", "email", "website", "bank", "intro"]) { const v = str(f, k, 400); if (v) company[k] = v; }
    const terms = String(f.get("terms") ?? "").split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 15).map((x) => x.slice(0, 400));
    if (terms.length) company.terms = terms;
    await db(u, async (c) => {
      await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'sales_quote',$2,'approved',$3)
                     on conflict (org_id, key) do update set value = excluded.value, status = 'approved', updated_by = excluded.updated_by, updated_at = now()`,
        [u.orgId, JSON.stringify({ max_sales_discount_pct: lim, valid_days: days, company }), `user:${u.userId}`]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, detail) values ($1,$2,'sales_quote.settings','org_settings',$3)",
        [u.orgId, `user:${u.userId}`, JSON.stringify({ max_sales_discount_pct: lim, valid_days: days })]);
    });
    return "Đã lưu cài đặt báo giá";
  }, u);
}
