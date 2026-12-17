/* Dữ liệu hiển thị hội thoại Sales (dùng chung trang lead + trang Bán hàng): tin, tệp, báo giá, cơ hội để chọn, bảng trưởng phòng. */
import type { PoolClient } from "pg";
import { canViewAllZalo, zaloVisibleSql, type Viewer } from "./access";

export const QUOTE_STATUS_VI: Record<string, string> = { draft: "Nháp", pending_approval: "Chờ duyệt", approved: "Đã duyệt", sent: "Đã gửi", accepted: "Khách đồng ý",
  rejected: "Từ chối", expired: "Hết hạn", superseded: "Đã thay" };
export const quoteLabel = (q: { status: string; customer_responded_at: Date | string | null }) =>
  q.status === "sent" && q.customer_responded_at ? "Khách đã phản hồi" : QUOTE_STATUS_VI[q.status] ?? q.status;

/** Các hội thoại của một lead mà người xem được phép thấy (Sales chỉ thấy cuộc chat Zalo của nick mình). */
export async function convsForLead(c: PoolClient, v: Viewer, leadId: string) {
  const mgr = canViewAllZalo(v);
  const convs = (await c.query(
    `select c.id, c.channel, c.mode, c.opted_out, c.last_inbound_at, c.display_name, c.owner_user_id, c.work_scope, c.profile, c.insights, c.next_action, c.next_action_at,
            u.full_name owner_name, za.phone zalo_phone, za.status zalo_status
       from kmc.sales_conversations c left join kmc.users u on u.id = c.owner_user_id left join kmc.zalo_accounts za on za.id = c.zalo_account_id
      where c.lead_id = $1 and ($2 or ${zaloVisibleSql("c", "$3")}) order by coalesce(c.last_inbound_at, c.created_at) desc limit 10`, [leadId, mgr, v.userId])).rows;
  const out = [];
  for (const cv of convs) out.push({ conv: cv, ...(await convDetail(c, cv.id)) });
  return out;
}

export async function convDetail(c: PoolClient, convId: string) {
  const msgs = (await c.query(
    "select id, direction, author_kind, author_ref, body, status, platform_at, block_reason, original_body from kmc.sales_messages where conversation_id = $1 order by platform_at, created_at limit 300", [convId])).rows;
  const files = (await c.query(
    `select f.id, f.message_id, f.kind, f.file_name, f.fetch_status, f.version_check, q.quote_ref from kmc.sales_message_files f
       join kmc.sales_messages m on m.id = f.message_id left join kmc.quotes q on q.id = f.quote_id where m.conversation_id = $1`, [convId])).rows;
  return { msgs, files };
}

export async function quotesForLead(c: PoolClient, leadId: string) {
  return (await c.query(
    `select q.id, q.quote_ref, q.status, q.amount_vnd, q.valid_until, q.sent_at, q.customer_responded_at,
            (select count(*)::int from kmc.quote_files f where f.quote_id = q.id) pdfs
       from kmc.quotes q where q.lead_id = $1 order by q.created_at desc limit 20`, [leadId])).rows;
}

/** Cơ hội có thể gắn: cùng công ty hoặc cùng số điện thoại với lead hiện tại (khách nhiều công trình). */
export async function leadOptions(c: PoolClient, leadId: string) {
  return (await c.query(
    `select l2.id, coalesce(l2.need, l2.product_interest, l2.contact_name, 'Cơ hội') label, l2.stage, l2.created_at from kmc.leads l
       join kmc.leads l2 on (l2.company_id = l.company_id and l.company_id is not null) or (l2.contact_phone = l.contact_phone and l.contact_phone is not null) or l2.id = l.id
      where l.id = $1 and l2.stage not in ('lost','opted_out') order by l2.created_at desc limit 20`, [leadId])).rows;
}

/** Bảng theo dõi Zalo: CEO thấy mọi nick, người khác chỉ nick của mình: khách chờ trả lời (tách riêng trường hợp kênh gián đoạn), lịch hẹn quá hạn, cần can thiệp, nick lỗi. */
export async function zaloManagerBoard(c: PoolClient, v: Viewer) {
  const mgr = canViewAllZalo(v);
  const waiting = (await c.query(
    `select w.*, u.full_name owner_name from kmc.v_zalo_waiting w left join kmc.users u on u.id = w.owner_user_id
      where ($1::uuid is null or w.owner_user_id = $1) order by w.last_inbound_at limit 30`, [mgr ? null : v.userId])).rows;
  const overdue = (await c.query(
    `select c.id, c.display_name, c.next_action, c.next_action_at, u.full_name owner_name from kmc.sales_conversations c left join kmc.users u on u.id = c.owner_user_id
      where c.channel = 'zalo' and c.work_scope = 'work' and c.next_action_at < now() and c.stage not in ('won','lost') and ($1::uuid is null or c.owner_user_id = $1)
      order by c.next_action_at limit 20`, [mgr ? null : v.userId])).rows;
  const attention = (await c.query(
    `select c.id, c.display_name, u.full_name owner_name,
            jsonb_array_length(coalesce(c.insights->'canh_bao_gia','[]')) canh_bao_gia, jsonb_array_length(coalesce(c.insights->'vuong_mac','[]')) vuong_mac
       from kmc.sales_conversations c left join kmc.users u on u.id = c.owner_user_id
      where c.channel = 'zalo' and c.work_scope = 'work' and c.stage not in ('won','lost') and ($1::uuid is null or c.owner_user_id = $1)
        and (jsonb_array_length(coalesce(c.insights->'canh_bao_gia','[]')) > 0 or jsonb_array_length(coalesce(c.insights->'vuong_mac','[]')) > 0
             or exists (select 1 from kmc.sales_messages m join kmc.sales_message_files f on f.message_id = m.id
                         where m.conversation_id = c.id and f.version_check in ('mismatch','name_only')))
      order by c.updated_at desc limit 20`, [mgr ? null : v.userId])).rows;
  const accounts = mgr ? (await c.query(
    `select a.id, a.phone, a.status, a.display_name, a.disconnected_at, a.disconnect_reason, u.full_name from kmc.zalo_accounts a join kmc.users u on u.id = a.user_id
      where a.status in ('disconnected','mismatch') order by a.updated_at desc limit 10`)).rows : [];
  return { waiting, overdue, attention, accounts, mgr };
}
