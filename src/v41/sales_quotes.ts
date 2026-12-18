/* Báo giá Sales theo form chung Kavix (CEO 18/12/2026) — doanh số báo giá → hợp đồng → doanh thu (hóa đơn MISA).
   - Sales chọn mã hàng từ giá niêm yết đang hiệu lực, nhập số lượng, chỉnh đơn giá tăng/giảm.
   - Giảm ≤ ngưỡng (mặc định 3%, org_settings sales_quote, chỉ CEO đổi) → Sales tự chốt; vượt → quản lý cấp cao (CEO hoặc quyền quote_senior/BoD) duyệt.
     DB (kmc.quote_guard) tự tính mức giảm theo giá niêm yết và chặn nếu người duyệt không đủ cấp — app không thể lách.
   - Báo giá lập ngoài KMC (gửi Zalo/Messenger/email) được ghi nhận nguồn "external": không chặn, nhưng tính mức giảm để cảnh báo.
   - Khách đồng ý → hợp đồng (kmc.orders) có số HĐ, ngày ký, giá trị, nhà phân phối. Doanh thu = hóa đơn MISA theo ngày hóa đơn. */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { decideApproval } from "@/core/approvals";
import { todayVN } from "./pricing";
import type { Who } from "./inbox";

export const CHANNEL_VI: Record<string, string> = { zalo: "Zalo", messenger: "Messenger", email: "Email", kmc: "KMC", direct: "Gặp trực tiếp", other: "Khác" };
export const STATUS_VI: Record<string, string> = {
  draft: "Nháp", pending_approval: "Chờ quản lý duyệt", approved: "Đã chốt, chưa gửi", sent: "Đã gửi khách", accepted: "Khách đồng ý",
  rejected: "Khách từ chối", expired: "Hết hạn", superseded: "Đã thay",
};

export interface CatalogItem { sku: string; price: number; unit: string; name: string | null; policy_id: string }
export interface QuoteSettings { max_sales_discount_pct: number; valid_days: number; company: Record<string, string> }
export interface FormLine { sku: string; qty: number; unit_price: number }
export interface QuoteItem { sku: string; name: string | null; qty: number; unit: string; list_price: number; unit_price: number; discount_pct: number; amount: number }

const r2 = (n: number) => Math.round(n * 100) / 100;

export async function quoteSettings(c: PoolClient): Promise<QuoteSettings> {
  const v = (await c.query("select value from kmc.org_settings where key = 'sales_quote'")).rows[0]?.value ?? {};
  const lim = Number(v.max_sales_discount_pct);
  return { max_sales_discount_pct: Number.isFinite(lim) && lim >= 0 ? lim : 3, valid_days: Number(v.valid_days) > 0 ? Number(v.valid_days) : 7, company: v.company ?? {} };
}

/** Giá niêm yết đang hiệu lực hôm nay (VN), một dòng/SKU. Mã có nhiều giá cùng hiệu lực → bỏ (mâu thuẫn, không báo giá). */
export async function catalog(c: PoolClient, on = todayVN()): Promise<CatalogItem[]> {
  const rows = (await c.query(
    `select p.id, p.sku, p.rules, m.sales_name from kmc.price_policies p left join kmc.mes_products m on m.code = p.sku
      where p.kind = 'list_price' and p.status = 'approved' and p.sku is not null
        and p.effective_from <= $1::date and (p.effective_to is null or p.effective_to >= $1::date)
      order by p.sku`, [on])).rows;
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(r.sku, [...(by.get(r.sku) ?? []), r]);
  return [...by.values()].filter((v) => v.length === 1 && Number(v[0].rules?.price_vnd) > 0)
    .map(([r]) => ({ sku: r.sku, price: Number(r.rules.price_vnd), unit: String(r.rules.unit ?? "m"), name: r.sales_name ?? null, policy_id: r.id }));
}

export function priceLines(cat: CatalogItem[], lines: FormLine[]): { items: QuoteItem[]; total: number; maxDisc: number } {
  if (!lines.length) throw new AppError("NO_LINES", "Chưa chọn sản phẩm", 422);
  if (lines.length > 50) throw new AppError("TOO_MANY", "Tối đa 50 dòng hàng", 422);
  const items = lines.map((l) => {
    const p = cat.find((x) => x.sku === l.sku);
    if (!p) throw new AppError("NO_LIST_PRICE", `${l.sku} chưa có giá niêm yết đang hiệu lực`, 422);
    if (!(l.qty > 0) || l.qty > 10_000_000) throw new AppError("BAD_QTY", `${l.sku}: số lượng không hợp lệ`, 422);
    if (!(l.unit_price > 0) || l.unit_price > p.price * 5) throw new AppError("BAD_PRICE", `${l.sku}: đơn giá không hợp lệ`, 422);
    const unitPrice = Math.round(l.unit_price * 100) / 100;
    return { sku: p.sku, name: p.name, qty: l.qty, unit: p.unit, list_price: p.price, unit_price: unitPrice,
      discount_pct: r2((1 - unitPrice / p.price) * 100), amount: Math.round(unitPrice * l.qty) };
  });
  return { items, total: items.reduce((s, x) => s + x.amount, 0), maxDisc: Math.max(0, ...items.map((x) => x.discount_pct)) };
}

async function newRef(c: PoolClient) {
  const day = todayVN().replace(/-/g, "");
  const n = (await c.query("select count(*)::int n from kmc.quotes where quote_ref like $1", [`BG-${day}-%`])).rows[0].n + 1;
  return `BG-${day}-${String(n).padStart(3, "0")}`;
}

async function canTouchLead(c: PoolClient, who: Who, leadId: string) {
  const l = (await c.query("select id, sales_owner from kmc.leads where id = $1 and merged_into is null", [leadId])).rows[0];
  if (!l) throw new AppError("NOT_FOUND", "Không thấy khách hàng", 404);
  if (!["ceo", "admin", "sales"].includes(who.role)) throw new AppError("FORBIDDEN", "Chỉ Sales/CEO lập báo giá", 403);
  if (who.role === "sales" && l.sales_owner && l.sales_owner !== who.userId && !(await isSenior(c, who.userId))) {
    throw new AppError("FORBIDDEN", "Khách này do Sales khác phụ trách", 403);
  }
  return l;
}

export async function isSenior(c: PoolClient, userId: string): Promise<boolean> {
  return (await c.query("select kmc.is_senior_manager($1) ok", [userId])).rows[0].ok === true;
}

async function quoteHash(c: PoolClient, id: string): Promise<string> {
  return (await c.query("select kmc.quote_hash(lead_id, items, amount_vnd, valid_until) h from kmc.quotes where id = $1", [id])).rows[0].h;
}

function addDays(d: string, n: number) { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }

export interface NewQuote { leadId: string; conversationId?: string | null; lines: FormLine[]; validUntil?: string | null; distributor?: string | null;
  payment?: string | null; shipping?: string | null; note?: string | null }

/** Lập báo giá theo form chung. Trong ngưỡng → Sales tự chốt ngay; vượt → chờ quản lý cấp cao. */
export async function createSalesQuote(c: PoolClient, who: Who, a: NewQuote) {
  await canTouchLead(c, who, a.leadId);
  const st = await quoteSettings(c);
  const { items, total, maxDisc } = priceLines(await catalog(c), a.lines);
  const today = todayVN();
  const valid = a.validUntil && /^\d{4}-\d{2}-\d{2}$/.test(a.validUntil) ? a.validUntil : addDays(today, st.valid_days);
  if (valid < today) throw new AppError("BAD_DATE", "Hạn báo giá đã qua", 422);
  if (a.conversationId) {
    const cv = (await c.query("select lead_id from kmc.sales_conversations where id = $1", [a.conversationId])).rows[0];
    if (!cv || cv.lead_id !== a.leadId) throw new AppError("BAD_CONV", "Hội thoại không thuộc khách này", 422);
  }
  const snap = { terms: { payment: a.payment?.trim() || undefined, shipping: a.shipping?.trim() || undefined }, note: a.note?.trim() || undefined, limit_pct: st.max_sales_discount_pct };
  const q = (await c.query(
    `insert into kmc.quotes (org_id, lead_id, quote_ref, amount_vnd, items, status, valid_until, created_by, conversation_id, computed_by, pricing_snapshot, required_role, distributor)
     values ($1,$2,$3,$4,$5,'draft',$6,$7,$8,'sales_form',$9,$10,$11) returning id, quote_ref, max_discount_pct`,
    [who.orgId, a.leadId, await newRef(c), total, JSON.stringify(items), valid, `user:${who.userId}`, a.conversationId ?? null, JSON.stringify(snap),
     maxDisc > st.max_sales_discount_pct ? "senior" : "sales", a.distributor?.trim() || null])).rows[0];
  const dbDisc = Number(q.max_discount_pct);
  const h = await quoteHash(c, q.id);
  const senior = dbDisc > st.max_sales_discount_pct && await isSenior(c, who.userId);
  if (dbDisc <= st.max_sales_discount_pct || senior) {
    // Trong thẩm quyền người lập (Sales ≤ ngưỡng; quản lý cấp cao mọi mức): phiếu price_commit do chính người lập chốt.
    // DB (quote_guard) kiểm lại ngưỡng + cấp người chốt khi chuyển trạng thái.
    const ap = (await c.query(
      `insert into kmc.approvals (org_id, action_type, target_type, target_id, artifact_hash, scope, summary, requested_by_agent, status, approver_id, decision_note, decided_at, expires_at)
       values ($1,'price_commit','quote',$2,$3,$4,$5,'SYSTEM','approved',$6,$7, now(), now() + interval '1 hour') returning id`,
      [who.orgId, q.id, h, JSON.stringify({ kind: "sales_form", max_discount_pct: dbDisc, limit_pct: st.max_sales_discount_pct }),
       `Báo giá ${q.quote_ref}: giảm tối đa ${dbDisc}% (${senior ? "quản lý cấp cao tự lập" : "trong thẩm quyền Sales"})`, who.userId,
       senior ? "Quản lý cấp cao tự lập và chốt" : `Giảm ≤ ${st.max_sales_discount_pct}%: Sales tự chốt`])).rows[0].id;
    await c.query("update kmc.quotes set status = 'approved', approval_id = $2 where id = $1", [q.id, ap]);
    await leadNote(c, who, a.leadId, `Lập báo giá ${q.quote_ref}: ${fmt(total)} đ (giảm tối đa ${dbDisc}%)`);
    return { quoteId: q.id, ref: q.quote_ref, status: "approved" as const, maxDisc: dbDisc };
  }
  const ap = (await c.query(
    `insert into kmc.approvals (org_id, action_type, target_type, target_id, artifact_hash, scope, summary, requested_by_user, expires_at)
     values ($1,'price_commit','quote',$2,$3,$4,$5,$6, now() + interval '72 hours') returning id`,
    [who.orgId, q.id, h, JSON.stringify({ kind: "sales_form", max_discount_pct: dbDisc, limit_pct: st.max_sales_discount_pct, needs: "senior" }),
     `Báo giá ${q.quote_ref} ${fmt(total)} đ: giảm ${dbDisc}% > ${st.max_sales_discount_pct}% — cần quản lý cấp cao duyệt`, who.userId])).rows[0].id;
  await c.query("update kmc.quotes set status = 'pending_approval', approval_id = $2 where id = $1", [q.id, ap]);
  await c.query(
    `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
     select $1, u.id, 'quote_approval', $2, $3, $4, 'quote_ap:' || $5 || ':' || u.id from kmc.users u where kmc.is_senior_manager(u.id) and u.id <> $6
     on conflict do nothing`,
    [who.orgId, `Báo giá ${q.quote_ref} cần duyệt (giảm ${dbDisc}%)`, `Tổng ${fmt(total)} đ, vượt ngưỡng Sales ${st.max_sales_discount_pct}%.`, `/sales/quotes/${q.id}`, q.id, who.userId]);
  await leadNote(c, who, a.leadId, `Lập báo giá ${q.quote_ref}: ${fmt(total)} đ, giảm ${dbDisc}% — chờ quản lý cấp cao duyệt`);
  return { quoteId: q.id, ref: q.quote_ref, status: "pending_approval" as const, maxDisc: dbDisc };
}

/** Quản lý cấp cao duyệt / không duyệt báo giá vượt ngưỡng. Không duyệt → về nháp kèm lý do để Sales sửa. */
export async function decideSalesQuote(c: PoolClient, who: Who, quoteId: string, approve: boolean, note: string) {
  if (!(await isSenior(c, who.userId))) throw new AppError("FORBIDDEN", "Chỉ quản lý cấp cao (CEO, anh Giang) duyệt báo giá vượt ngưỡng", 403);
  const q = (await c.query("select * from kmc.quotes where id = $1 for update", [quoteId])).rows[0];
  if (!q || q.computed_by !== "sales_form") throw new AppError("NOT_FOUND", "Không thấy báo giá", 404);
  if (q.status !== "pending_approval" || !q.approval_id) throw new AppError("NOT_PENDING", `Báo giá đang ở trạng thái ${STATUS_VI[q.status] ?? q.status}`, 409);
  // Quyền duyệt ở đây là "quản lý cấp cao" (đã kiểm ở trên, DB kiểm lại); vai trò hệ thống chỉ cần có quyền price_commit.
  await decideApproval(c, { userId: who.userId, role: who.role === "admin" ? "sales" : who.role, orgId: who.orgId }, q.approval_id,
    approve ? "approved" : "rejected", note || (approve ? "Duyệt báo giá" : ""), await quoteHash(c, quoteId));
  if (approve) await c.query("update kmc.quotes set status = 'approved' where id = $1", [quoteId]);
  else await c.query("update kmc.quotes set status = 'draft', approval_id = null, feedback = $2 where id = $1", [quoteId, `Quản lý không duyệt: ${note}`.slice(0, 500)]);
  await leadNote(c, who, q.lead_id, `${approve ? "Duyệt" : "Không duyệt"} báo giá ${q.quote_ref}${note ? `: ${note}` : ""}`);
  return { status: approve ? "approved" : "draft" };
}

/** Sales đánh dấu đã gửi khách (PDF qua Zalo/email/Messenger gửi tay). */
export async function markQuoteSent(c: PoolClient, who: Who, quoteId: string, channel: string) {
  if (!CHANNEL_VI[channel]) throw new AppError("BAD_CHANNEL", "Kênh gửi không hợp lệ", 422);
  const q = (await c.query("select * from kmc.quotes where id = $1 for update", [quoteId])).rows[0];
  if (!q) throw new AppError("NOT_FOUND", "Không thấy báo giá", 404);
  await canTouchLead(c, who, q.lead_id);
  if (q.status !== "approved") throw new AppError("NOT_READY", q.status === "pending_approval" ? "Báo giá chưa được quản lý duyệt" : `Báo giá đang ở trạng thái ${STATUS_VI[q.status] ?? q.status}`, 409);
  await c.query("update kmc.quotes set status = 'sent', sent_channel = $2 where id = $1", [quoteId, channel]);
  await c.query("update kmc.approvals set status = 'used' where id = $1 and status = 'approved'", [q.approval_id]);
  await leadNote(c, who, q.lead_id, `Đã gửi báo giá ${q.quote_ref} qua ${CHANNEL_VI[channel]}`);
}

export interface ExternalQuote { leadId: string; externalRef?: string | null; amount: number; sentAt: string; channel: string; validUntil?: string | null;
  lines?: FormLine[]; distributor?: string | null; note?: string | null }

/** Ghi nhận báo giá Sales đã lập và gửi ngoài KMC. Có dòng hàng → DB tính mức giảm; vượt ngưỡng → báo quản lý cấp cao. */
export async function recordExternalQuote(c: PoolClient, who: Who, a: ExternalQuote) {
  await canTouchLead(c, who, a.leadId);
  if (!CHANNEL_VI[a.channel]) throw new AppError("BAD_CHANNEL", "Kênh gửi không hợp lệ", 422);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.sentAt) || a.sentAt > todayVN()) throw new AppError("BAD_DATE", "Ngày gửi không hợp lệ", 422);
  let items: unknown[] = [], amount = Math.round(a.amount);
  if (a.lines?.length) {
    const p = priceLines(await catalog(c, a.sentAt), a.lines);
    items = p.items; if (!(amount > 0)) amount = p.total;
  }
  if (!(amount > 0)) throw new AppError("BAD_AMOUNT", "Cần tổng giá trị báo giá", 422);
  const st = await quoteSettings(c);
  const q = (await c.query(
    `insert into kmc.quotes (org_id, lead_id, quote_ref, amount_vnd, items, status, valid_until, created_by, computed_by, pricing_snapshot, external_ref, sent_channel, sent_at, distributor, created_at)
     values ($1,$2,$3,$4,$5,'sent',$6,$7,'external',$8,$9,$10, ($11::date + time '12:00') at time zone 'Asia/Ho_Chi_Minh',$12, ($11::date + time '12:00') at time zone 'Asia/Ho_Chi_Minh')
     returning id, quote_ref, max_discount_pct`,
    [who.orgId, a.leadId, await newRef(c), amount, JSON.stringify(items), a.validUntil || null, `user:${who.userId}`,
     JSON.stringify({ note: a.note?.trim() || undefined, limit_pct: st.max_sales_discount_pct }), a.externalRef?.trim() || null, a.channel, a.sentAt, a.distributor?.trim() || null])).rows[0];
  const d = q.max_discount_pct == null ? null : Number(q.max_discount_pct);
  if (d !== null && d > st.max_sales_discount_pct) {
    await c.query(
      `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
       select $1, u.id, 'quote_over_limit', $2, $3, $4, 'quote_ext:' || $5 || ':' || u.id from kmc.users u where kmc.is_senior_manager(u.id)
       on conflict do nothing`,
      [who.orgId, `Báo giá ngoài KMC giảm ${d}% (vượt ${st.max_sales_discount_pct}%)`, `${q.quote_ref}${a.externalRef ? ` (${a.externalRef})` : ""}: ${fmt(amount)} đ, gửi qua ${CHANNEL_VI[a.channel]}.`, `/sales/quotes/${q.id}`, q.id]);
  }
  await leadNote(c, who, a.leadId, `Ghi nhận báo giá ngoài KMC ${a.externalRef || q.quote_ref}: ${fmt(amount)} đ qua ${CHANNEL_VI[a.channel]}`);
  return { quoteId: q.id, ref: q.quote_ref, maxDisc: d, overLimit: d !== null && d > st.max_sales_discount_pct };
}

export interface ContractIn { contractNo: string; signedAt: string; value: number; distributor?: string | null; note?: string | null }

/** Khách đồng ý → hợp đồng (doanh số ký); khách từ chối → lưu lý do. */
export async function setQuoteOutcome(c: PoolClient, who: Who, quoteId: string, outcome: "accepted" | "rejected", a: { reason?: string; contract?: ContractIn }) {
  const q = (await c.query("select * from kmc.quotes where id = $1 for update", [quoteId])).rows[0];
  if (!q) throw new AppError("NOT_FOUND", "Không thấy báo giá", 404);
  const l = await canTouchLead(c, who, q.lead_id);
  if (!["sent", "approved", "expired"].includes(q.status)) throw new AppError("NOT_SENT", `Báo giá đang ở trạng thái ${STATUS_VI[q.status] ?? q.status}`, 409);
  if (outcome === "rejected") {
    const reason = (a.reason ?? "").trim();
    if (reason.length < 3) throw new AppError("NOTE_REQUIRED", "Ghi lý do khách từ chối", 422);
    await c.query("update kmc.quotes set status = 'rejected', feedback = $2 where id = $1", [quoteId, reason.slice(0, 500)]);
    await leadNote(c, who, q.lead_id, `Khách từ chối báo giá ${q.quote_ref}: ${reason}`);
    return { orderId: null };
  }
  const k = a.contract;
  if (!k || !k.contractNo.trim()) throw new AppError("EMPTY", "Cần số hợp đồng/đơn hàng", 422);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(k.signedAt) || k.signedAt > todayVN()) throw new AppError("BAD_DATE", "Ngày ký không hợp lệ", 422);
  if (!(k.value > 0)) throw new AppError("BAD_AMOUNT", "Giá trị hợp đồng phải > 0", 422);
  if (q.status === "approved" && q.computed_by === "sales_form") await c.query("update kmc.quotes set status = 'sent', sent_channel = coalesce(sent_channel,'direct') where id = $1", [quoteId]);
  await c.query("update kmc.quotes set status = 'accepted', customer_responded_at = now() where id = $1", [quoteId]);
  const lead = (await c.query("select company_id from kmc.leads where id = $1", [l.id])).rows[0];
  const first = lead?.company_id ? !(await c.query("select 1 from kmc.orders where company_id = $1 and status = 'confirmed'", [lead.company_id])).rowCount : null;
  const o = (await c.query(
    `insert into kmc.orders (org_id, order_ref, lead_id, company_id, status, is_first_order, confirmed_by, confirmed_at, attribution_method, order_date,
                             quote_id, contract_no, signed_at, contract_value, distributor, note)
     values ($1,$2,$3,$4,'confirmed',$5,$6, now(),'quote',$7,$8,$2,$7,$9,$10,$11) returning id`,
    [who.orgId, k.contractNo.trim().slice(0, 60), q.lead_id, lead?.company_id ?? null, first, who.userId, k.signedAt, quoteId, Math.round(k.value),
     (k.distributor ?? q.distributor ?? "").trim() || null, k.note?.trim() || null])).rows[0];
  await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'order_confirmed',$3,$4)",
    [who.orgId, q.lead_id, `user:${who.userId}`, `Ký hợp đồng ${k.contractNo.trim()} từ báo giá ${q.quote_ref}: ${fmt(k.value)} đ`]);
  return { orderId: o.id as string };
}

export interface InvoiceIn { series?: string | null; no: string; date: string; buyer?: string | null; taxCode?: string | null; amount: number; vat?: number | null; total?: number | null; orderId?: string | null; note?: string | null }

export async function addInvoice(c: PoolClient, who: Who, i: InvoiceIn, source: "manual" | "misa_import" = "manual") {
  if (!["ceo", "admin", "sales"].includes(who.role)) throw new AppError("FORBIDDEN", "Không có quyền nhập hóa đơn", 403);
  if (!i.no.trim()) throw new AppError("EMPTY", "Thiếu số hóa đơn", 422);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.date)) throw new AppError("BAD_DATE", `Hóa đơn ${i.no}: ngày không hợp lệ`, 422);
  if (!(i.amount >= 0)) throw new AppError("BAD_AMOUNT", `Hóa đơn ${i.no}: thiếu tiền hàng chưa VAT`, 422);
  let leadId: string | null = null;
  if (i.orderId) {
    const o = (await c.query("select lead_id from kmc.orders where id = $1", [i.orderId])).rows[0];
    if (!o) throw new AppError("NOT_FOUND", "Không thấy hợp đồng", 404);
    leadId = o.lead_id;
  }
  const r = (await c.query(
    `insert into kmc.invoices (org_id, invoice_series, invoice_no, invoice_date, buyer_name, buyer_tax_code, amount_before_vat, vat_amount, total_amount, order_id, lead_id, source, note)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     on conflict (org_id, coalesce(invoice_series, ''), invoice_no) do nothing returning id`,
    [who.orgId, i.series?.trim() || null, i.no.trim(), i.date, i.buyer?.trim() || null, i.taxCode?.trim() || null, Math.round(i.amount),
     i.vat == null ? null : Math.round(i.vat), i.total == null ? null : Math.round(i.total), i.orderId || null, leadId, source, i.note?.trim() || null])).rows[0];
  return { id: (r?.id as string) ?? null, duplicate: !r };
}

export async function linkInvoice(c: PoolClient, who: Who, invoiceId: string, orderId: string | null) {
  if (!["ceo", "admin", "sales"].includes(who.role)) throw new AppError("FORBIDDEN", "Không có quyền", 403);
  const lead = orderId ? (await c.query("select lead_id from kmc.orders where id = $1", [orderId])).rows[0]?.lead_id ?? null : null;
  if (orderId && !lead) throw new AppError("NOT_FOUND", "Không thấy hợp đồng", 404);
  await c.query("update kmc.invoices set order_id = $2, lead_id = coalesce($3, lead_id) where id = $1", [invoiceId, orderId, lead]);
}

export async function cancelInvoice(c: PoolClient, who: Who, invoiceId: string) {
  if (!["ceo", "admin"].includes(who.role)) throw new AppError("FORBIDDEN", "Chỉ CEO/Quản trị hủy hóa đơn", 403);
  await c.query("update kmc.invoices set status = 'cancelled' where id = $1", [invoiceId]);
}

/** Dán bảng kê hóa đơn từ MISA (copy từ Excel: cột tách bằng Tab). Nhận diện cột theo tiêu đề tiếng Việt thường gặp. */
export function parseMisaPaste(text: string): { rows: InvoiceIn[]; errors: string[] } {
  const lines = text.replace(/\r/g, "").split("\n").map((l) => l.split("\t").map((x) => x.trim())).filter((r) => r.some((x) => x));
  const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
  const hi = lines.findIndex((r) => r.some((x) => /so hoa don|so hd/.test(norm(x))) && r.some((x) => /ngay/.test(norm(x))));
  if (hi < 0) return { rows: [], errors: ["Không thấy dòng tiêu đề (cần có cột \"Số hóa đơn\" và \"Ngày hóa đơn\")"] };
  const h = lines[hi].map(norm);
  const col = (...re: RegExp[]) => h.findIndex((x) => re.some((r) => r.test(x)));
  const cNo = col(/^so hoa don/, /^so hd/), cDate = col(/^ngay hoa don/, /^ngay hd/, /^ngay/), cSer = col(/ky hieu/);
  const cBuyer = col(/ten (nguoi mua|khach hang|don vi)/, /nguoi mua/, /khach hang/), cTax = col(/ma so thue/, /^mst/);
  const cAmt = col(/tien hang/, /chua (co )?thue/, /truoc thue/, /doanh thu/), cVat = col(/tien thue/, /thue gtgt/), cTot = col(/tong (tien|cong)/, /tong thanh toan/);
  const errors: string[] = [];
  if (cNo < 0 || cDate < 0 || cAmt < 0) return { rows: [], errors: ["Thiếu cột bắt buộc: Số hóa đơn, Ngày hóa đơn, Tiền hàng (chưa VAT)"] };
  const money = (s: string | undefined) => { if (!s) return null; const v = Number(s.replace(/[.\s]/g, "").replace(/,/g, ".").replace(/[^\d.-]/g, "")); return Number.isFinite(v) ? v : null; };
  const date = (s: string | undefined) => {
    if (!s) return null;
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
  };
  const rows: InvoiceIn[] = [];
  for (const [i, r] of lines.slice(hi + 1).entries()) {
    const no = r[cNo]; if (!no || /tong|cong/i.test(norm(r[0] ?? "")) && !date(r[cDate])) continue;
    const d = date(r[cDate]), amt = money(r[cAmt]);
    if (!d || amt === null) { errors.push(`Dòng ${hi + i + 2}: thiếu ngày hoặc tiền hàng`); continue; }
    rows.push({ no, date: d, series: cSer >= 0 ? r[cSer] || null : null, buyer: cBuyer >= 0 ? r[cBuyer] || null : null, taxCode: cTax >= 0 ? r[cTax] || null : null,
      amount: amt, vat: cVat >= 0 ? money(r[cVat]) : null, total: cTot >= 0 ? money(r[cTot]) : null });
  }
  return { rows, errors };
}

/** Chỉ số tháng: doanh số báo giá (đã gửi), doanh số ký HĐ, doanh thu (ngày hóa đơn). */
export async function salesMoneyKpis(c: PoolClient, month?: string) {
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : todayVN().slice(0, 7);
  return (await c.query(
    `with b as (select ($1 || '-01')::date d0, (($1 || '-01')::date + interval '1 month')::date d1)
     select (select count(*)::int from kmc.quotes q, b where q.status in ('sent','accepted','rejected','expired') and (q.sent_at at time zone 'Asia/Ho_Chi_Minh')::date >= b.d0 and (q.sent_at at time zone 'Asia/Ho_Chi_Minh')::date < b.d1) quotes_n,
            (select coalesce(sum(amount_vnd),0)::float from kmc.quotes q, b where q.status in ('sent','accepted','rejected','expired') and (q.sent_at at time zone 'Asia/Ho_Chi_Minh')::date >= b.d0 and (q.sent_at at time zone 'Asia/Ho_Chi_Minh')::date < b.d1) quotes_v,
            (select count(*)::int from kmc.quotes where status = 'pending_approval') pending_n,
            (select count(*)::int from kmc.orders o, b where o.status = 'confirmed' and coalesce(o.signed_at, o.order_date) >= b.d0 and coalesce(o.signed_at, o.order_date) < b.d1) contracts_n,
            (select coalesce(sum(coalesce(o.contract_value, o.actual_revenue)),0)::float from kmc.orders o, b where o.status = 'confirmed' and coalesce(o.signed_at, o.order_date) >= b.d0 and coalesce(o.signed_at, o.order_date) < b.d1) contracts_v,
            (select count(*)::int from kmc.invoices i, b where i.status = 'issued' and i.invoice_date >= b.d0 and i.invoice_date < b.d1) invoices_n,
            (select coalesce(sum(amount_before_vat),0)::float from kmc.invoices i, b where i.status = 'issued' and i.invoice_date >= b.d0 and i.invoice_date < b.d1) revenue_v,
            (select count(*)::int from kmc.invoices i, b where i.status = 'issued' and i.order_id is null and i.invoice_date >= b.d0 and i.invoice_date < b.d1) invoices_unlinked`, [m])).rows[0] as
    { quotes_n: number; quotes_v: number; pending_n: number; contracts_n: number; contracts_v: number; invoices_n: number; revenue_v: number; invoices_unlinked: number };
}

async function leadNote(c: PoolClient, who: Who, leadId: string, note: string) {
  await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'note',$3,$4)", [who.orgId, leadId, `user:${who.userId}`, note.slice(0, 500)]);
}

const fmt = (n: number) => Math.round(n).toLocaleString("vi-VN");
