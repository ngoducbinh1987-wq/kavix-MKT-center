/* Phân tích hội thoại (0 đ AI): chỉ đọc phần trao đổi MỚI ghi nhận (created_at > insights_upto — kể cả tin lấy bù đến muộn), mỗi kết luận kèm mã tin gốc (src).
   - Nhu cầu cáp, quy cách, khối lượng, hạn giao → hồ sơ khách 4.1 (mergeProfile: suy luận không đè dữ liệu đã xác nhận).
   - Vướng mắc → insights.vuong_mac. Sales tự gõ giá mà không khớp báo giá đã duyệt → insights.canh_bao_gia (chỉ cảnh báo sau khi tin đã gửi).
   Thiếu dữ liệu → giao diện hiện "Chưa đủ thông tin". Không bịa: chỉ ghi điều có chữ trong tin. */
import type { PoolClient } from "pg";
import { applySlots } from "../inbox";
import type { SlotUpdate } from "../profile";

export interface Finding { text: string; src: string; at: string }
export interface Insights { vuong_mac?: Finding[]; canh_bao_gia?: Finding[] }

const PRODUCT = /(cáp|dây)[^.\n?!]{0,40}(chống cháy|chậm cháy|báo cháy|tín hiệu|f120|fr|lszh|chống nhiễu)|\bf120\b/iu;
const SPEC = /\b(\d{1,2})\s*[x×*]\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*(mm2|mm²|mm)?|\b(\d{1,2})\s*(lõi|core)\b|\bawg\s*\d{2}\b|\b\d{2}\s*awg\b/iu;
const QTY = /\b(\d{1,3}(?:[.,]\d{3})*|\d+)\s*(m|mét|met|md|km|cuộn|cuon|rulo)\b/iu;
const WHEN = /(giao|lấy hàng|cần hàng|nhận hàng|cần gấp|tiến độ)[^.\n?!]{0,30}?(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|ngày mai|tuần (?:này|sau|tới)|tháng (?:này|sau|tới)|cuối tháng|đầu tháng|\d+\s*ngày nữa)/iu;
const OBSTACLE = /(giá (?:cao|hơi cao|đắt)|đắt quá|chưa (?:duyệt|chốt|có ngân sách|có vốn)|chờ (?:chủ đầu tư|cđt|duyệt|phê duyệt|tư vấn)|bên (?:kia|khác) (?:rẻ|báo) hơn|so sánh (?:giá|với)|đối thủ|không kịp|tiến độ (?:chậm|lùi)|công nợ|thanh toán (?:chậm|sau)|chưa đúng (?:quy cách|thông số)|thiếu (?:chứng nhận|hồ sơ|co ?cq))/iu;

/** Thuần: rút kết luận từ một tin. */
export function extractFromText(text: string, src: string, dir: "in" | "out") {
  const slots: SlotUpdate[] = [];
  const obstacles: string[] = [];
  if (dir === "in") {
    const pr = text.match(PRODUCT); if (pr) slots.push({ slot: "san_pham", value: pr[0].trim(), status: "confirmed", src });
    const sp = text.match(SPEC); if (sp) slots.push({ slot: "quy_cach", value: sp[0].trim(), status: "confirmed", src });
    const q = text.match(QTY); if (q) slots.push({ slot: "so_luong", value: q[0].trim(), status: "confirmed", src });
    const w = text.match(WHEN);
    if (w) slots.push({ slot: "thoi_diem_lay_hang", value: w[2].trim(), status: /\d{1,2}\/\d{1,2}/.test(w[2]) ? "confirmed" : "inferred", src });
    const o = text.match(OBSTACLE); if (o) obstacles.push(o[0].trim());
  }
  return { slots, obstacles };
}

export async function analyzeNew(c: PoolClient, convId: string) {
  const cv = (await c.query("select id, lead_id, insights, insights_upto from kmc.sales_conversations where id = $1", [convId])).rows[0];
  if (!cv) return { analyzed: 0 };
  const msgs = (await c.query(
    `select id, direction, author_kind, body, platform_at, created_at from kmc.sales_messages where conversation_id = $1 and status in ('received','sent')
       and ($2::timestamptz is null or created_at > $2) order by created_at limit 200`, [convId, cv.insights_upto])).rows;
  if (!msgs.length) return { analyzed: 0 };
  const ins: Insights = cv.insights ?? {};
  const slots: SlotUpdate[] = [];
  for (const m of msgs) {
    const at = new Date(m.platform_at).toISOString();
    const r = extractFromText(m.body, m.id, m.direction);
    slots.push(...r.slots);
    for (const o of r.obstacles) (ins.vuong_mac ??= []).push({ text: o, src: m.id, at });
    if (m.direction === "out" && m.author_kind === "human") {
      const isPrice = (await c.query("select kmc.sales_text_is_commercial($1) x", [m.body])).rows[0].x as boolean;
      if (isPrice) {
        const ok = cv.lead_id ? (await c.query(
          `select 1 from kmc.quotes q where q.lead_id = $1 and q.status in ('approved','sent','accepted') and q.amount_vnd is not null
             and position(replace(to_char(q.amount_vnd, 'FM999G999G999G999'), ',', '.') in $2) > 0 limit 1`, [cv.lead_id, m.body])).rowCount : 0;
        if (!ok) (ins.canh_bao_gia ??= []).push({ text: "Sales tự gõ giá/chiết khấu không khớp báo giá đã duyệt", src: m.id, at });
      }
    }
  }
  ins.vuong_mac = ins.vuong_mac?.slice(-20);
  ins.canh_bao_gia = ins.canh_bao_gia?.slice(-20);
  if (slots.length) await applySlots(c, convId, slots);
  await c.query("update kmc.sales_conversations set insights = $2, insights_upto = $3 where id = $1",
    [convId, JSON.stringify(ins), msgs[msgs.length - 1].created_at]);
  return { analyzed: msgs.length };
}
