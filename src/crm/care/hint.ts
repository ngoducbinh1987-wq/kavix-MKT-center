/* Gợi ý chăm sóc cho Sales AI (Skill 13) khi đang trả lời khách trên Messenger — 0 đ AI, tách riêng để không phụ thuộc vòng. */
import type { PoolClient } from "pg";
import { shouldAskPhone } from "./policy";

/** Gợi ý cho Sales AI khi đang trả lời khách trên Messenger: có nên xin số / xin chuyển Zalo không (0 đ). */
export async function careHintForConversation(c: PoolClient, convId: string): Promise<{ xin_so_dien_thoai: boolean; xin_chuyen_zalo: boolean; ly_do: string } | null> {
  const r = (await c.query(
    `select l.contact_phone, l.phone_declined_at, l.phone_ask_count, l.phone_asked_at, l.zalo_state,
            (select count(*) from kmc.sales_messages m where m.conversation_id = cv.id and m.direction = 'in')::int n_in
       from kmc.sales_conversations cv join kmc.leads l on l.id = coalesce((select merged_into from kmc.leads where id = cv.lead_id), cv.lead_id) where cv.id = $1`, [convId])).rows[0];
  if (!r) return null;
  const ask = shouldAskPhone({ phone: r.contact_phone, declined: !!r.phone_declined_at, askCount: r.phone_ask_count, lastAskedAt: r.phone_asked_at, customerMsgs: r.n_in });
  const zalo = !!r.contact_phone && r.zalo_state === "unknown" && r.n_in >= 2;
  return { xin_so_dien_thoai: ask.ask, xin_chuyen_zalo: zalo, ly_do: zalo ? "Đã có số, chưa kết nối Zalo với Sales phụ trách" : ask.why };
}

