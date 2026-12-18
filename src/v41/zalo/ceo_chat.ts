/* Màn hình chat Zalo của từng nhân viên kiểu Zalo Web — CHỈ CEO (CEO 17/12, D41-18).
   Chỉ đọc: KMC không gửi Zalo; Sales trả lời trên điện thoại. Mỗi lần CEO mở một cuộc chat ghi nhật ký (gộp trong 10 phút). */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { canViewAllZalo, type Viewer } from "./access";

const UUID = /^[0-9a-f-]{36}$/;

export interface ChatScreenArgs { accountId?: string | null; convId?: string | null; q?: string | null }

export async function ceoChatScreen(c: PoolClient, v: Viewer, a: ChatScreenArgs) {
  if (!canViewAllZalo(v)) throw new AppError("FORBIDDEN", "Chỉ CEO hoặc Quản trị được xem chat Zalo của nhân viên", 403);
  // Nick: mọi nick đang/đã có chat (kể cả nick đã thu hồi — lịch sử vẫn giữ).
  const accounts = (await c.query(
    `select a.id, a.phone, a.status, a.display_name, a.last_event_at, u.full_name,
            (select count(*)::int from kmc.sales_conversations c where c.zalo_account_id = a.id) convs,
            (select count(*)::int from kmc.v_zalo_waiting w where w.zalo_account_id = a.id) waiting
       from kmc.zalo_accounts a join kmc.users u on u.id = a.user_id
      where a.status in ('linked','disconnected') or exists (select 1 from kmc.sales_conversations c where c.zalo_account_id = a.id)
      order by (a.status = 'linked') desc, u.full_name, a.created_at desc limit 100`)).rows;
  const accountId = a.accountId && UUID.test(a.accountId) && accounts.some((x) => x.id === a.accountId) ? a.accountId : accounts[0]?.id ?? null;
  const q = (a.q ?? "").trim().slice(0, 60);
  const convs = accountId ? (await c.query(
    `select c.id, c.display_name, c.work_scope, c.lead_id, c.last_inbound_at, lm.body last_body, lm.direction last_dir, lm.msg_type last_type, lm.platform_at last_at,
            exists (select 1 from kmc.v_zalo_waiting w where w.conversation_id = c.id) waiting
       from kmc.sales_conversations c
       left join lateral (select m.body, m.direction, m.msg_type, m.platform_at from kmc.sales_messages m where m.conversation_id = c.id
                           order by m.platform_at desc, m.created_at desc limit 1) lm on true
      where c.zalo_account_id = $1 and ($2 = '' or c.display_name ilike '%' || $2 || '%')
      order by coalesce(lm.platform_at, c.created_at) desc limit 200`, [accountId, q])).rows : [];
  const convId = a.convId && UUID.test(a.convId) && convs.some((x) => x.id === a.convId) ? a.convId : null;
  let conv = null, msgs: Record<string, unknown>[] = [], files: Record<string, unknown>[] = [];
  if (convId) {
    conv = (await c.query(
      `select c.id, c.display_name, c.work_scope, c.lead_id, c.profile, c.insights, c.next_action, c.next_action_at, c.channel,
              u.full_name owner_name, za.phone zalo_phone, za.status zalo_status, l.contact_name lead_name
         from kmc.sales_conversations c left join kmc.users u on u.id = c.owner_user_id left join kmc.zalo_accounts za on za.id = c.zalo_account_id
         left join kmc.leads l on l.id = c.lead_id where c.id = $1`, [convId])).rows[0] ?? null;
    msgs = (await c.query(
      `select * from (select id, direction, author_kind, body, msg_type, platform_at, created_at from kmc.sales_messages where conversation_id = $1
                      order by platform_at desc, created_at desc limit 300) x order by platform_at, created_at`, [convId])).rows;
    files = (await c.query(
      `select f.id, f.message_id, f.kind, f.file_name, f.fetch_status, f.version_check, q.quote_ref from kmc.sales_message_files f
         join kmc.sales_messages m on m.id = f.message_id left join kmc.quotes q on q.id = f.quote_id where m.conversation_id = $1`, [convId])).rows;
    await c.query(
      `insert into kmc.audit_logs (org_id, actor, action, target_type, target_id)
       select $1, $2, 'zalo.ceo_view', 'sales_conversation', $3
        where not exists (select 1 from kmc.audit_logs where action = 'zalo.ceo_view' and actor = $2 and target_id = $3 and created_at > now() - interval '10 minutes')`,
      [v.orgId, `user:${v.userId}`, convId]);
  }
  return { accounts, accountId, convs, convId, conv, msgs, files, q };
}
