/* V3.1 Lead-to-Deal — nhắc Sales khi lead quá hạn liên hệ lần đầu (0 đồng AI). Chạy mỗi nhịp tick.
   Lần 1: nhắc người phụ trách. Lần 2: nhắc lại + báo trưởng phòng KD. Lần 3: báo trưởng phòng lần cuối, dừng nhắc.
   D41-24 (CEO 18/12/2026): CEO không nhận email cảnh báo CRM; CEO xem tổng hợp trong báo cáo 06:30.
   Nhắc tiếp theo cách lần trước đúng bằng hạn SLA của mức ưu tiên. Không bao giờ liên hệ khách. */
import type { PoolClient } from "pg";
import { crmEscalationRecipients } from "@/core/leads";
import { slaMinutes, PRIORITY_LABEL, SEGMENT_LABEL, type Priority, type Segment } from "./classify";

export async function remindOverdueLeads(c: PoolClient, orgId: string, now = new Date()): Promise<number> {
  const settings = (await c.query("select value from kmc.org_settings where key = 'lead_sla'")).rows[0]?.value ?? {};
  const rows = (await c.query(
    `select id, sales_owner, priority, segment, sla_due_at, sla_reminders, coalesce(contact_name, '') who, coalesce(province, '') province
       from kmc.leads
      where stage in ('new','assigned') and first_contact_at is null and not is_test and sla_reminders < 3 and sla_due_at < $1
      order by sla_due_at limit 50`, [now])).rows;
  let n = 0;
  for (const r of rows) {
    const p = (r.priority ?? "cold") as Priority;
    const gap = slaMinutes(p, settings) * 60_000;
    const nextAt = new Date(new Date(r.sla_due_at).getTime() + r.sla_reminders * gap);
    if (nextAt > now) continue;
    const late = Math.round((now.getTime() - new Date(r.sla_due_at).getTime()) / 60_000);
    const title = `Quá hạn liên hệ ${late} phút — [${PRIORITY_LABEL[p]}] ${SEGMENT_LABEL[(r.segment ?? "khac") as Segment]}${r.province ? " — " + r.province : ""}`;
    const body = `${r.who ? r.who + ". " : ""}Sales gọi khách rồi cập nhật trạng thái lead (chuyển sang "Đang xác minh" hoặc bước sau) để dừng nhắc.`;
    const k = r.sla_reminders + 1;
    if (r.sales_owner && k <= 2) {
      await c.query(`insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key) values ($1,$2,'lead_assigned',$3,$4,$5,$6) on conflict do nothing`,
        [orgId, r.sales_owner, title, body, `/crm/leads/${r.id}`, `lead:${r.id}:sla:${k}`]);
    }
    if (k >= 2 || !r.sales_owner) {
      // D41-24: cấp trên = trưởng phòng KD (không phải CEO); CEO xem trong báo cáo 06:30.
      await c.query(
        `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
         select $1, u, 'lead_unassigned', $2, $3, $4, $5 || ':' || u from unnest($6::uuid[]) u on conflict do nothing`,
        [orgId, `Cần nhắc Sales: ${title}`, body, `/crm/leads/${r.id}`, `lead:${r.id}:sla:${k}:ceo`, await crmEscalationRecipients(c, r.sales_owner)]);
    }
    await c.query("update kmc.leads set sla_reminders = $2 where id = $1", [r.id, k]);
    await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'note','system:sla',$3)", [orgId, r.id, `Nhắc lần ${k}: quá hạn ${late} phút`]);
    n++;
  }
  return n;
}
