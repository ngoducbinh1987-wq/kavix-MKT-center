/* KMC V4 — sự kiện SOP (docs/v4/SOP_NGHIEM_THU.md đợt 4). Code phát hiện (0 đ AI), ghi kmc.v4_events (chống trùng theo khóa),
   n8n N08 lấy 15 phút/lần và gửi tới webhook routine Paperclip "R-SU-KIEN" → A01 thức dậy xử lý theo SOP.
   Chỉ phát sự kiện khi cần người/A01 làm gì đó; ngưỡng ở đây, không ở prompt. */
import type { PoolClient } from "pg";
import { PAPERCLIP_EVENTS } from "./sop_registry";
import { needsWeeklyPlan } from "@/creative/plan";

export interface NewEvent { event: keyof typeof PAPERCLIP_EVENTS; key: string; summary: string; payload: Record<string, unknown> }
const fmt = (n: number) => Math.round(n).toLocaleString("vi-VN");

/** Phát hiện sự kiện (thuần SQL, chỉ đọc). */
export async function detectSopEvents(c: PoolClient): Promise<NewEvent[]> {
  const out: NewEvent[] = [];
  // Ngân sách quảng cáo chạm 80% trần ngày hoặc tháng.
  for (const b of (await c.query("select platform, ngay::text ngay, cap_day, cap_month, spent_today, spent_month from kmc.v4_ads_budget_status")).rows) {
    const day = Number(b.cap_day) > 0 && Number(b.spent_today) >= 0.8 * Number(b.cap_day);
    const month = Number(b.cap_month) > 0 && Number(b.spent_month) >= 0.8 * Number(b.cap_month);
    const ten = b.platform === "meta" ? "Facebook" : "Google";
    if (day) out.push({ event: "E-NGAN-SACH-80", key: `E-NGAN-SACH-80:${b.platform}:day:${b.ngay}`, summary: `${ten} hôm nay chi ${fmt(b.spent_today)} đ / trần ngày ${fmt(b.cap_day)} đ`, payload: b });
    if (month) out.push({ event: "E-NGAN-SACH-80", key: `E-NGAN-SACH-80:${b.platform}:month:${String(b.ngay).slice(0, 7)}`, summary: `${ten} tháng này chi ${fmt(b.spent_month)} đ / trần tháng ${fmt(b.cap_month)} đ`, payload: b });
  }
  // Lead quá hạn liên hệ (gộp một sự kiện / ngày, kèm danh sách).
  const overdue = (await c.query(
    `select id, coalesce(contact_name, 'Không tên') ten, priority, source, sla_due_at from kmc.leads
      where not is_test and first_contact_at is null and sla_due_at < now() and stage in ('new','qualifying','qualified','assigned') order by sla_due_at limit 20`)).rows;
  if (overdue.length) {
    const day = (await c.query("select ((now() at time zone 'Asia/Ho_Chi_Minh')::date)::text d")).rows[0].d;
    out.push({ event: "E-LEAD-QUA-SLA", key: `E-LEAD-QUA-SLA:${day}:${overdue.map((l) => l.id).sort().join(",").slice(0, 200)}`, summary: `${overdue.length} lead quá hạn liên hệ`, payload: { leads: overdue } });
  }
  // Quảng cáo bất thường: chiến dịch đang chạy chi ≥ 50.000 đ / 7 ngày mà 0 lead nền tảng, 0 hội thoại, 0 chuyển đổi.
  for (const r of (await c.query(
    `select a.platform, a.external_id, max(e.name) ten, sum(a.spend_vnd) chi, sum(a.conversions) cd, sum(a.platform_leads) ld
       from kmc.ad_daily a join kmc.ad_entities e on e.platform = a.platform and e.level = 'campaign' and e.external_id = a.external_id and e.status in ('ENABLED','ACTIVE')
      where a.level = 'campaign' and a.date > (now() at time zone 'Asia/Ho_Chi_Minh')::date - 7
      group by a.platform, a.external_id having sum(a.spend_vnd) >= 50000 and sum(a.conversions) = 0 and sum(a.platform_leads) = 0`)).rows) {
    const wk = (await c.query("select to_char(now() at time zone 'Asia/Ho_Chi_Minh', 'IYYY-IW') w")).rows[0].w;
    out.push({ event: "E-QC-BAT-THUONG", key: `E-QC-BAT-THUONG:${r.platform}:${r.external_id}:${wk}`, summary: `${r.ten}: chi ${fmt(r.chi)} đ / 7 ngày, chưa có lead hay hội thoại`, payload: r });
  }
  // Tín hiệu thị trường mới (24 giờ), độ tin cậy ≥ 0,5: một sự kiện / ngày.
  const sig = (await c.query(
    `select count(*) n, string_agg(left(title, 80), ' | ' order by confidence desc) t from (select title, confidence from kmc.market_signals
      where status = 'new' and confidence >= 0.5 and created_at > now() - interval '24 hours' order by confidence desc limit 5) x`)).rows[0];
  if (Number(sig.n) > 0) {
    const day = (await c.query("select ((now() at time zone 'Asia/Ho_Chi_Minh')::date)::text d")).rows[0].d;
    out.push({ event: "E-TIN-HIEU-MOI", key: `E-TIN-HIEU-MOI:${day}`, summary: `${sig.n} tín hiệu thị trường mới: ${sig.t}`.slice(0, 1000), payload: { n: Number(sig.n) } });
  }
  // Workflow n8n lỗi (N00 → automation_runs).
  for (const r of (await c.query("select workflow_key, execution_id, left(error, 300) error from kmc.automation_runs where status = 'error' and created_at > now() - interval '1 day' order by created_at desc limit 5")).rows)
    out.push({ event: "E-LOI-WORKFLOW", key: `E-LOI-WORKFLOW:${r.workflow_key}:${r.execution_id}`, summary: `Workflow ${r.workflow_key} lỗi: ${r.error ?? "không rõ"}`, payload: r });
  // V4.3 P14 (CEO 18/12): thứ Hai, chưa có kế hoạch sáng tạo tuần → đánh thức A01 lập (công cụ ke_hoach_sang_tao), CEO duyệt.
  const wk = await needsWeeklyPlan(c);
  if (wk) out.push({ event: "E-KE-HOACH-SANG-TAO", key: `E-KE-HOACH-SANG-TAO:${wk}`, summary: `Lập kế hoạch sáng tạo tuần ${wk}: 2–3 chủ đề (bài + ảnh + video) theo 3 trụ, gọi ke_hoach_sang_tao để xem dữ liệu rồi đề xuất`, payload: { week: wk } });
  return out;
}

/** Ghi sự kiện mới (bỏ trùng) và trả các sự kiện chưa giao (tối đa 10, thử tối đa 5 lần). */
export async function pendingSopEvents(c: PoolClient, orgId: string) {
  for (const e of await detectSopEvents(c)) await c.query(
    `insert into kmc.v4_events (org_id, event, dedupe_key, sop, summary, payload) values ($1,$2,$3,$4,$5,$6) on conflict (org_id, dedupe_key) do nothing`,
    [orgId, e.event, e.key.slice(0, 300), PAPERCLIP_EVENTS[e.event].sop, e.summary.slice(0, 1000), JSON.stringify(e.payload)]);
  const rows = (await c.query(
    `select id, event, sop, summary from kmc.v4_events where delivered_at is null and attempts < 5 and created_at > now() - interval '3 days' order by created_at limit 10`)).rows;
  // Dữ liệu gửi Paperclip: biến routine (su_kien, sop, noi_dung, ma). Không kèm dữ liệu khách (chỉ tóm tắt); A01 đọc chi tiết qua công cụ KMC.
  return { events: rows.map((r) => ({ id: r.id, su_kien: r.event, sop: (r.sop as string[]).join(", "), noi_dung: r.summary, ma: r.id, tieu_de: PAPERCLIP_EVENTS[r.event as keyof typeof PAPERCLIP_EVENTS]?.tieu_de ?? r.event })) };
}

export async function ackSopEvents(c: PoolClient, ids: string[], ok: boolean, error?: string | null) {
  if (!ids.length) return { updated: 0 };
  const r = await c.query(
    ok ? "update kmc.v4_events set delivered_at = now(), attempts = attempts + 1, last_error = null where id = any($1::uuid[]) and delivered_at is null"
       : "update kmc.v4_events set attempts = attempts + 1, last_error = $2 where id = any($1::uuid[]) and delivered_at is null",
    ok ? [ids] : [ids, (error ?? "lỗi gửi Paperclip").slice(0, 300)]);
  return { updated: r.rowCount };
}
