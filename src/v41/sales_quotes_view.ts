/* Đọc dữ liệu cho trang Báo giá & doanh thu (/sales/quotes, /sales/invoices). Sales thường chỉ thấy báo giá của khách mình phụ trách
   hoặc mình lập; CEO, Quản trị và quản lý cấp cao (BoD) thấy tất cả. */
import type { PoolClient } from "pg";
import { isSenior } from "./sales_quotes";

export interface QViewer { userId: string; role: string; orgId: string }

export async function seesAll(c: PoolClient, v: QViewer) {
  return v.role === "ceo" || v.role === "admin" || (await isSenior(c, v.userId));
}

export async function listQuotes(c: PoolClient, v: QViewer, f: { status?: string; q?: string }) {
  const all = await seesAll(c, v);
  const st = f.status && /^[a-z_]{3,20}$/.test(f.status) ? f.status : null;
  return (await c.query(
    `select q.id, q.quote_ref, q.status, q.amount_vnd::float amount, q.max_discount_pct::float max_disc, q.computed_by, q.sent_channel, q.external_ref,
            q.valid_until::text, q.created_at, q.sent_at, q.lead_id, l.contact_name, co.legal_name company, us.full_name creator,
            o.contract_no, o.contract_value::float contract_value
       from kmc.quotes q join kmc.leads l on l.id = q.lead_id left join kmc.companies co on co.id = l.company_id
       left join kmc.users us on 'user:' || us.id::text = q.created_by
       left join lateral (select contract_no, contract_value from kmc.orders o where o.quote_id = q.id and o.status = 'confirmed' order by created_at desc limit 1) o on true
      where q.status <> 'superseded' and ($1::text is null or q.status = $1)
        and ($2::boolean or l.sales_owner = $3::uuid or q.created_by = 'user:' || $3::text)
        and ($4::text is null or q.quote_ref ilike '%' || $4 || '%' or l.contact_name ilike '%' || $4 || '%' or co.legal_name ilike '%' || $4 || '%' or q.external_ref ilike '%' || $4 || '%')
      order by q.created_at desc limit 200`, [st, all, v.userId, f.q?.trim().slice(0, 60) || null])).rows as {
    id: string; quote_ref: string; status: string; amount: number; max_disc: number | null; computed_by: string; sent_channel: string | null; external_ref: string | null;
    valid_until: string | null; created_at: Date; sent_at: Date | null; lead_id: string; contact_name: string | null; company: string | null; creator: string | null;
    contract_no: string | null; contract_value: number | null }[];
}

export async function quoteDetail(c: PoolClient, id: string) {
  const q = (await c.query(
    `select q.*, q.amount_vnd::float amount, q.max_discount_pct::float max_disc, q.valid_until::text valid_txt, l.contact_name, l.contact_phone, l.sales_owner,
            co.legal_name company, us.full_name creator, a.status ap_status, a.approver_id, au.full_name approver, a.decision_note, a.decided_at,
            (select count(*)::int from kmc.quote_files f where f.quote_id = q.id) pdfs
       from kmc.quotes q join kmc.leads l on l.id = q.lead_id left join kmc.companies co on co.id = l.company_id
       left join kmc.users us on 'user:' || us.id::text = q.created_by
       left join kmc.approvals a on a.id = q.approval_id left join kmc.users au on au.id = a.approver_id
      where q.id = $1`, [id])).rows[0];
  if (!q) return null;
  const orders = (await c.query(
    `select o.id, o.contract_no, o.signed_at::text, o.contract_value::float contract_value, o.distributor, o.actual_revenue::float revenue,
            (select count(*)::int from kmc.invoices i where i.order_id = o.id and i.status = 'issued') invoices
       from kmc.orders o where o.quote_id = $1 and o.status = 'confirmed' order by o.created_at`, [id])).rows;
  return { q, orders };
}

export async function canSeeQuote(c: PoolClient, v: QViewer, q: { sales_owner: string | null; created_by: string }) {
  return (await seesAll(c, v)) || q.sales_owner === v.userId || q.created_by === `user:${v.userId}`;
}

export async function leadBrief(c: PoolClient, v: QViewer, leadId: string) {
  const l = (await c.query(
    `select l.id, l.contact_name, l.contact_phone, l.sales_owner, l.need, co.legal_name company,
            (select id from kmc.sales_conversations s where s.lead_id = l.id order by s.updated_at desc limit 1) conv_id
       from kmc.leads l left join kmc.companies co on co.id = l.company_id where l.id = $1 and l.merged_into is null`, [leadId])).rows[0];
  if (!l) return null;
  const ok = (await seesAll(c, v)) || v.role !== "sales" || !l.sales_owner || l.sales_owner === v.userId;
  return ok ? l as { id: string; contact_name: string | null; contact_phone: string | null; sales_owner: string | null; need: string | null; company: string | null; conv_id: string | null } : null;
}

/** Tìm khách để lập/ghi nhận báo giá (theo tên, SĐT, công ty). Sales thường: khách của mình hoặc chưa có người phụ trách. */
export async function findLeads(c: PoolClient, v: QViewer, q: string) {
  if (q.trim().length < 2) return [];
  const all = (await seesAll(c, v)) || v.role !== "sales";
  return (await c.query(
    `select l.id, l.contact_name, l.contact_phone, co.legal_name company, us.full_name owner
       from kmc.leads l left join kmc.companies co on co.id = l.company_id left join kmc.users us on us.id = l.sales_owner
      where l.merged_into is null and ($2::boolean or l.sales_owner is null or l.sales_owner = $3::uuid)
        and (l.contact_name ilike '%' || $1 || '%' or l.contact_phone ilike '%' || $1 || '%' or co.legal_name ilike '%' || $1 || '%')
      order by l.updated_at desc nulls last limit 15`, [q.trim().slice(0, 60), all, v.userId])).rows as
    { id: string; contact_name: string | null; contact_phone: string | null; company: string | null; owner: string | null }[];
}

export async function listInvoices(c: PoolClient, month: string) {
  return (await c.query(
    `select i.id, i.invoice_series, i.invoice_no, i.invoice_date::text, i.buyer_name, i.buyer_tax_code, i.amount_before_vat::float amount,
            i.total_amount::float total, i.status, i.source, i.order_id, o.contract_no, l.contact_name
       from kmc.invoices i left join kmc.orders o on o.id = i.order_id left join kmc.leads l on l.id = coalesce(o.lead_id, i.lead_id)
      where to_char(i.invoice_date, 'YYYY-MM') = $1 order by i.invoice_date desc, i.invoice_no desc limit 500`, [month])).rows as {
    id: string; invoice_series: string | null; invoice_no: string; invoice_date: string; buyer_name: string | null; buyer_tax_code: string | null; amount: number;
    total: number | null; status: string; source: string; order_id: string | null; contract_no: string | null; contact_name: string | null }[];
}

/** Hợp đồng để gắn hóa đơn: 300 hợp đồng gần nhất. */
export async function contractOptions(c: PoolClient) {
  return (await c.query(
    `select o.id, coalesce(o.contract_no, o.order_ref) no, o.distributor, l.contact_name, o.contract_value::float value
       from kmc.orders o left join kmc.leads l on l.id = o.lead_id where o.status = 'confirmed' order by coalesce(o.signed_at, o.order_date) desc nulls last limit 300`)).rows as
    { id: string; no: string; distributor: string | null; contact_name: string | null; value: number | null }[];
}
