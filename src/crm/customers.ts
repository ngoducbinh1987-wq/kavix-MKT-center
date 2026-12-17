/* CRM — hồ sơ khách thống nhất trên kmc.leads: sửa hồ sơ, chế độ chăm sóc, chuyển Zalo, giao Sales, gộp trùng, lịch sử mọi kênh, tóm tắt 0 đ.
   Mọi hàm nhận Viewer và kiểm quyền phía server (assertLeadAccess / assertManager). */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { normalizePhone } from "@/core/dealer/normalize";
import { assertLeadAccess, assertManager, type Viewer } from "./access";
import { careSegment, careInterval, chooseChannel, SEGMENT_VI, MODE_VI, ZALO_VI, type CareMode, type CareSegment, type ZaloState } from "./care/policy";
import { careSettings } from "./care/engine";
import { STAGE_LABEL } from "@/core/leads";
import { rescoreLeads } from "@/core/engine/engine";
import { stageGroup, stageDetail } from "./screen";

export const POTENTIAL_VI: Record<string, string> = { cao: "Cao", trung_binh: "Trung bình", thap: "Thấp" };
/** Loại khách (leads.segment). 'nha_thau' = phân loại tự động chưa tách PCCC/M&E; Sales chọn lại cho đúng. */
export const CUSTOMER_TYPE_VI: Record<string, string> = {
  nha_thau_pccc: "Nhà thầu PCCC", nha_thau_me: "Nhà thầu M&E", nha_thau: "Nhà thầu (chưa rõ PCCC/M&E)", tu_van: "Tư vấn thiết kế",
  chu_dau_tu: "Chủ đầu tư", dai_ly: "Đại lý", npp: "Nhà phân phối", khac: "Khác",
};
/** Chấm lại điểm 1 khách ngay sau khi Sales sửa (savepoint: lỗi chấm điểm không làm hỏng thao tác chính). */
export async function rescoreOne(c: PoolClient, leadId: string) {
  await c.query("savepoint rescore_one");
  try { await rescoreLeads(c, { onlyId: leadId }); await c.query("release savepoint rescore_one"); }
  catch (e) { await c.query("rollback to savepoint rescore_one"); console.error("[crm] rescore", (e as Error).message); }
}
const ev = (c: PoolClient, v: Viewer, leadId: string, type: string, note: string) =>
  c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,$3,$4,$5)", [v.orgId, leadId, type, `user:${v.userId}`, note.slice(0, 1000)]);

export interface ProfileInput {
  contact_name?: string; contact_title?: string; contact_phone?: string; contact_email?: string; province?: string; need?: string; product_interest?: string;
  project_name?: string; qty_estimate?: string; need_by?: string; potential?: string; expected_value_vnd?: number | null; segment?: string;
}

/** Sửa hồ sơ. Số điện thoại chuẩn hóa; trùng số với hồ sơ khác → cảnh báo (gộp do quản lý quyết, không tự gộp). */
export async function updateProfile(c: PoolClient, v: Viewer, leadId: string, x: ProfileInput) {
  await assertLeadAccess(c, v, leadId, true);
  const cur = (await c.query("select * from kmc.leads where id = $1 for update", [leadId])).rows[0];
  const phone = x.contact_phone === undefined ? cur.contact_phone : x.contact_phone.trim() ? normalizePhone(x.contact_phone) : null;
  if (x.contact_phone && x.contact_phone.trim() && !phone) throw new AppError("BAD_PHONE", "Số điện thoại không hợp lệ", 422);
  if (x.contact_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.contact_email.trim())) throw new AppError("BAD_EMAIL", "Email không hợp lệ", 422);
  if (x.potential && !["cao", "trung_binh", "thap", ""].includes(x.potential)) throw new AppError("BAD", "Mức tiềm năng không hợp lệ", 422);
  if (x.segment && !(x.segment in CUSTOMER_TYPE_VI)) throw new AppError("BAD", "Loại khách không hợp lệ", 422);
  const t = (s: string | undefined, max: number) => (s === undefined ? undefined : s.trim().slice(0, max) || null);
  const fields: Record<string, unknown> = {
    contact_name: t(x.contact_name, 120), contact_title: t(x.contact_title, 120), contact_phone: phone, contact_email: x.contact_email === undefined ? undefined : x.contact_email.trim().toLowerCase().slice(0, 160) || null,
    province: t(x.province, 80), need: t(x.need, 2000), product_interest: t(x.product_interest, 300), project_name: t(x.project_name, 300),
    qty_estimate: t(x.qty_estimate, 200), need_by: t(x.need_by, 100), potential: x.potential === undefined ? undefined : x.potential || null,
    expected_value_vnd: x.expected_value_vnd === undefined ? undefined : x.expected_value_vnd,
    segment: x.segment === undefined ? undefined : x.segment || null,
  };
  const changed = Object.entries(fields).filter(([k, val]) => val !== undefined && String(val ?? "") !== String(cur[k] ?? ""));
  if (!changed.length) return { changed: [], duplicates: [] };
  const sets = changed.map(([k], i) => `${k} = $${i + 2}`).join(", ");
  // Đổi số điện thoại → mốc xác minh/đồng ý Zalo cũ không còn giá trị.
  const resetZalo = changed.some(([k]) => k === "contact_phone") && ["consented", "invite_pending"].includes(cur.zalo_state);
  await c.query(`update kmc.leads set ${sets}${resetZalo ? ", zalo_state = 'unknown', zalo_consent_at = null, phone_verified_at = null, zalo_state_at = now()" : ""}, last_activity_at = now() where id = $1`,
    [leadId, ...changed.map(([, val]) => val)]);
  await ev(c, v, leadId, "note", `Cập nhật hồ sơ: ${changed.map(([k]) => k).join(", ")}`);
  await rescoreOne(c, leadId);
  const duplicates = phone ? (await c.query(
    "select id from kmc.leads where contact_phone = $1 and id <> $2 and merged_into is null and coalesce(merged_into, id) <> $2", [phone, leadId])).rows.map((r) => r.id as string) : [];
  return { changed: changed.map(([k]) => k), duplicates };
}

export async function setCareMode(c: PoolClient, v: Viewer, leadId: string, x: { mode: CareMode; segment?: string | null; intervalDays?: number | null; nextAt?: string | null }) {
  await assertLeadAccess(c, v, leadId, true);
  if (!["auto", "approve", "remind", "paused"].includes(x.mode)) throw new AppError("BAD", "Chế độ không hợp lệ", 422);
  if (x.segment && !Object.keys(SEGMENT_VI).includes(x.segment)) throw new AppError("BAD", "Nhóm khách không hợp lệ", 422);
  if (x.intervalDays != null && (x.intervalDays < 1 || x.intervalDays > 120)) throw new AppError("BAD", "Chu kỳ 1–120 ngày", 422);
  const next = x.nextAt ? new Date(x.nextAt) : null;
  if (next && isNaN(next.getTime())) throw new AppError("BAD", "Ngày chăm sóc không hợp lệ", 422);
  // DB (leads_care_guard) chặn: chỉ CEO bật "AI tự gửi" và chỉ khi công tắc CEO đang bật.
  await c.query(
    `update kmc.leads set care_mode = $2, care_segment = $3, care_interval_days = $4, next_care_at = coalesce($5, case when $2 = 'paused' then null else next_care_at end),
       care_stop_reason = case when $2 = 'paused' then 'Tạm dừng bởi người dùng' else null end, care_touches = case when $2 <> care_mode then 0 else care_touches end where id = $1`,
    [leadId, x.mode, x.segment || null, x.intervalDays ?? null, next]);
  // Đổi sang tạm dừng/nhắc lịch → hủy tin chăm sóc AI đang chờ duyệt (không gửi nữa).
  if (x.mode === "paused") {
    await c.query(`update kmc.care_tasks set status = 'cancelled', result = 'Tạm dừng chăm sóc', done_at = now(), done_by = $2 where lead_id = $1 and status = 'open'`, [leadId, `user:${v.userId}`]);
  }
  await ev(c, v, leadId, "note", `Chăm sóc: ${MODE_VI[x.mode]}${x.segment ? " · nhóm " + SEGMENT_VI[x.segment as CareSegment] : ""}${x.intervalDays ? ` · chu kỳ ${x.intervalDays} ngày` : ""}`);
}

/** Chuyển Zalo (yêu cầu mục 3): xác minh đúng khách + khách đồng ý → mời kết bạn → đã kết nối / không liên hệ được. Chỉ người thật (DB chặn AI). */
export async function setZaloState(c: PoolClient, v: Viewer, leadId: string, to: ZaloState, note = "") {
  await assertLeadAccess(c, v, leadId, true);
  const l = (await c.query("select contact_phone, zalo_state from kmc.leads where id = $1 for update", [leadId])).rows[0];
  if (["consented", "invite_pending", "connected"].includes(to) && !l.contact_phone) throw new AppError("NO_PHONE", "Cần số điện thoại của khách trước", 422);
  const allowed: Record<string, ZaloState[]> = {
    unknown: ["consented", "declined", "unreachable", "connected"], consented: ["invite_pending", "connected", "unreachable", "declined", "unknown"],
    invite_pending: ["connected", "unreachable", "declined", "unknown"], connected: ["unreachable", "unknown"], unreachable: ["unknown", "consented", "connected"], declined: ["unknown", "consented"],
  };
  if (!allowed[l.zalo_state]?.includes(to)) throw new AppError("BAD_TRANSITION", `Không chuyển được từ "${ZALO_VI[l.zalo_state as ZaloState]}" sang "${ZALO_VI[to]}"`, 422);
  await c.query(
    `update kmc.leads set zalo_state = $2, zalo_state_at = now(),
       zalo_consent_at = case when $2 = 'consented' then now() when $2 in ('unknown','declined') then null else zalo_consent_at end,
       phone_verified_at = case when $2 = 'consented' then now() when $2 in ('unknown','declined') then null else phone_verified_at end where id = $1`, [leadId, to]);
  // Trạng thái Zalo đổi → việc chăm sóc đang mở theo kênh cũ không còn đúng: đóng để vòng sau chọn lại kênh.
  await c.query(`update kmc.care_tasks set status = 'cancelled', result = 'Trạng thái Zalo thay đổi — chọn lại kênh', done_at = now(), done_by = $2
                  where lead_id = $1 and status = 'open'`, [leadId, `user:${v.userId}`]);
  await c.query("update kmc.leads set next_care_at = now() where id = $1 and care_mode <> 'paused'", [leadId]);
  await ev(c, v, leadId, to === "connected" || to === "invite_pending" ? "contact" : "note", `Zalo: ${ZALO_VI[to]}${note ? " — " + note : ""}`);
  await rescoreOne(c, leadId);
}

export async function assignOwner(c: PoolClient, v: Viewer, leadId: string, ownerId: string) {
  await assertManager(c, v);
  const u = (await c.query("select id, full_name from kmc.users where id = $1 and status = 'active' and (role = 'sales' or is_sales_lead or role = 'ceo')", [ownerId])).rows[0];
  if (!u) throw new AppError("BAD_OWNER", "Người nhận không phải Sales đang hoạt động", 422);
  await c.query("update kmc.leads set sales_owner = $2, owner_reason = 'Quản lý giao', stage = case when stage = 'new' then 'assigned' else stage end where id = $1", [leadId, ownerId]);
  await c.query("update kmc.care_tasks set assignee = $2 where lead_id = $1 and status in ('open','pending_approval')", [leadId, ownerId]);
  await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'assigned',$3,$4)", [v.orgId, leadId, `user:${v.userId}`, `${ownerId} — Quản lý giao cho ${u.full_name}`]);
}

/** Ghi nhận đã liên hệ khách ngoài KMC (gọi, gặp, Zalo từ điện thoại). */
export async function logContact(c: PoolClient, v: Viewer, leadId: string, channel: string, note: string) {
  await assertLeadAccess(c, v, leadId, true);
  if (!note.trim()) throw new AppError("NOTE_REQUIRED", "Ghi nội dung trao đổi", 422);
  await ev(c, v, leadId, "contact", `${channel}: ${note.trim()}`);
  await c.query("update kmc.leads set last_activity_at = now(), first_contact_at = coalesce(first_contact_at, now()) where id = $1", [leadId]);
}

/** Nhóm hồ sơ có thể trùng (cùng SĐT hoặc email), chỉ hồ sơ chưa gộp. Quản lý quyết gộp. */
export async function duplicateGroups(c: PoolClient) {
  return (await c.query(
    `select k, array_agg(id order by created_at) ids, array_agg(coalesce(contact_name, '(chưa rõ tên)') order by created_at) names, count(*)::int n from (
       select id, created_at, contact_name, 'SĐT ' || contact_phone k from kmc.leads where merged_into is null and contact_phone is not null and not is_test
       union all
       select id, created_at, contact_name, 'Email ' || lower(contact_email) from kmc.leads where merged_into is null and contact_email is not null and not is_test) x
     group by k having count(*) > 1 order by max(created_at) desc limit 50`)).rows;
}

/** Gộp hồ sơ phụ vào hồ sơ chính: KHÔNG xóa gì. Hội thoại chuyển về hồ sơ chính; báo giá/đơn giữ nguyên (mã băm phê duyệt gắn lead cũ),
 *  nhưng hiển thị chung trên hồ sơ chính. Hồ sơ phụ ẩn khỏi danh sách, bỏ gộp được. */
export async function mergeLeads(c: PoolClient, v: Viewer, primaryId: string, secondaryId: string) {
  await assertManager(c, v);
  if (primaryId === secondaryId) throw new AppError("BAD", "Chọn hai hồ sơ khác nhau", 422);
  const [p, s] = await Promise.all([primaryId, secondaryId].map(async (id) => (await c.query("select * from kmc.leads where id = $1 for update", [id])).rows[0]));
  if (!p || !s) throw new AppError("NOT_FOUND", "Không thấy hồ sơ", 404);
  if (p.merged_into || s.merged_into) throw new AppError("ALREADY_MERGED", "Một trong hai hồ sơ đã được gộp", 409);
  await c.query(`update kmc.leads set merged_into = $2, merged_at = now(), merged_by = $3, next_care_at = null where id = $1`, [secondaryId, primaryId, `user:${v.userId}`]);
  // Điền chỗ trống của hồ sơ chính bằng dữ liệu hồ sơ phụ (không đè).
  await c.query(
    `update kmc.leads p set contact_name = coalesce(p.contact_name, s.contact_name), contact_title = coalesce(p.contact_title, s.contact_title),
       contact_phone = coalesce(p.contact_phone, s.contact_phone), contact_email = coalesce(p.contact_email, s.contact_email), company_id = coalesce(p.company_id, s.company_id),
       need = coalesce(p.need, s.need), product_interest = coalesce(p.product_interest, s.product_interest), project_name = coalesce(p.project_name, s.project_name),
       qty_estimate = coalesce(p.qty_estimate, s.qty_estimate), sales_owner = coalesce(p.sales_owner, s.sales_owner)
       from kmc.leads s where p.id = $1 and s.id = $2`, [primaryId, secondaryId]);
  await c.query("update kmc.sales_conversations set lead_id = $1 where lead_id = $2", [primaryId, secondaryId]);
  await c.query("update kmc.care_tasks set status = 'cancelled', result = 'Hồ sơ đã gộp', done_at = now(), done_by = $2 where lead_id = $1 and status = 'open'", [secondaryId, `user:${v.userId}`]);
  await ev(c, v, primaryId, "note", `Gộp hồ sơ trùng ${secondaryId} vào hồ sơ này`);
  await ev(c, v, secondaryId, "note", `Đã gộp vào hồ sơ ${primaryId}`);
}

export async function unmergeLead(c: PoolClient, v: Viewer, secondaryId: string) {
  await assertManager(c, v);
  const s = (await c.query("select merged_into from kmc.leads where id = $1 for update", [secondaryId])).rows[0];
  if (!s?.merged_into) throw new AppError("NOT_MERGED", "Hồ sơ chưa gộp", 409);
  await c.query("update kmc.leads set merged_into = null, merged_at = null, merged_by = null where id = $1", [secondaryId]);
  await ev(c, v, s.merged_into, "note", `Bỏ gộp hồ sơ ${secondaryId} (hội thoại đã chuyển giữ ở hồ sơ này, Sales gắn lại nếu cần)`);
}

export interface TimelineItem { at: Date; kind: "message" | "event" | "quote" | "order" | "care"; channel?: string; dir?: "in" | "out"; title: string; body?: string | null; status?: string | null; statusVi?: string | null; who?: string | null }

/* Nhãn lịch sử dễ hiểu cho Sales (CRM V2, 17/12/2026): không hiện mã sự kiện tiếng Anh, mã ID nội bộ hay mã tác nhân hệ thống.
   Dữ liệu gốc trong lead_events/audit giữ nguyên; chỉ đổi cách hiển thị (thuần, 0 đ, không gọi AI). */
export const EVENT_VI: Record<string, string> = {
  created: "Tạo hồ sơ khách", assigned: "Đã phân công Sales", note: "Ghi chú", rfq: "Khách yêu cầu báo giá", contact: "Liên hệ ngoài hệ thống",
  order_confirmed: "Xác nhận đơn hàng", opt_out: "Khách từ chối liên hệ", stage_change: "Đổi giai đoạn",
};
export const QUOTE_ST_VI: Record<string, string> = {
  draft: "Bản nháp", pending_approval: "Chờ duyệt", approved: "Đã duyệt", sent: "Đã gửi khách", accepted: "Khách đồng ý", rejected: "Khách từ chối", expired: "Hết hiệu lực", superseded: "Đã thay bằng báo giá mới",
};
export const ORDER_ST_VI: Record<string, string> = { pending: "Chờ xác nhận", confirmed: "Đã xác nhận", cancelled: "Đã hủy" };
export const CARE_ST_VI: Record<string, string> = { open: "Đang chờ Sales", pending_approval: "Tin chờ duyệt", queued: "Đang gửi", sent: "Đã gửi", done: "Đã chăm sóc", skipped: "Bỏ qua", blocked: "Không gửi được", cancelled: "Đã hủy" };
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** Người/tác nhân dễ hiểu: "user:<id>" → tên nhân viên; "system:sla" → "Hệ thống nhắc hạn"… */
export function actorVi(actor: string | null | undefined, names: Map<string, string>): string | null {
  if (!actor) return null;
  const [kind, rest = ""] = String(actor).split(":", 2);
  if (kind === "user") return names.get(rest.toLowerCase()) ?? "Nhân viên";
  if (kind === "webhook") return rest === "meta" || rest.startsWith("meta") ? "Facebook" : rest.includes("zalo") ? "Zalo" : "Form website";
  if (kind === "agent") return "AI Marketing";
  if (kind === "system") return ({ sla: "Hệ thống nhắc hạn", routing: "Hệ thống phân công", outbox: "Hệ thống gửi tin", care: "Hệ thống chăm sóc" } as Record<string, string>)[rest] ?? "Hệ thống";
  return actor === "unknown" ? null : "Hệ thống";
}
/** Thay mã ID trong ghi chú bằng tên (nhân viên/khách); mã không tra được → "(hồ sơ nội bộ)". "<id> — lý do" → "<tên> — lý do". */
export function humanizeNote(note: string | null | undefined, names: Map<string, string>): string | null {
  if (!note) return note ?? null;
  return note.replace(UUID_RE, (id) => names.get(id.toLowerCase()) ?? "(hồ sơ nội bộ)");
}
/** Tiêu đề một sự kiện CRM theo loại + ngữ cảnh (nhắc hạn SLA, giai đoạn mới). */
export function eventTitle(e: { event_type: string; to_stage?: string | null; actor?: string | null }): string {
  if (e.event_type === "stage_change" || (e.event_type === "assigned" && e.to_stage && e.to_stage !== "assigned"))
    return e.to_stage ? `Giai đoạn → ${STAGE_LABEL[e.to_stage] ?? "khác"}` : EVENT_VI.stage_change;
  if (e.event_type === "note" && e.actor === "system:sla") return "Nhắc chăm sóc quá hạn";
  if (e.event_type === "note" && e.actor === "system:routing") return "Lý do phân công";
  return EVENT_VI[e.event_type] ?? "Cập nhật hồ sơ";
}
async function nameMap(c: PoolClient, texts: (string | null | undefined)[]) {
  const ids = [...new Set(texts.flatMap((t) => (t ? t.match(UUID_RE) ?? [] : [])).map((x) => x.toLowerCase()))];
  const names = new Map<string, string>();
  if (!ids.length) return names;
  const rows = (await c.query(
    `select id::text, full_name n from kmc.users where id = any($1::uuid[])
     union all select id::text, coalesce(contact_name, 'hồ sơ khách') from kmc.leads where id = any($1::uuid[])`, [ids])).rows;
  for (const r of rows) names.set(r.id, r.n);
  return names;
}

/** Lịch sử thống nhất: tin Messenger/Zalo (theo quyền xem Zalo), sự kiện CRM, báo giá, đơn, việc chăm sóc — của hồ sơ và các hồ sơ gộp vào. */
export async function timeline(c: PoolClient, leadId: string, zaloAll: boolean, userId: string, limit = 150): Promise<TimelineItem[]> {
  const ids = (await c.query("select id from kmc.leads where id = $1 or merged_into = $1", [leadId])).rows.map((r) => r.id);
  const msgs = (await c.query(
    `select m.platform_at at, c.channel, m.direction, m.author_kind, m.body, m.status, u.full_name owner
       from kmc.sales_messages m join kmc.sales_conversations c on c.id = m.conversation_id left join kmc.users u on u.id = c.owner_user_id
      where c.lead_id = any($1) and ($2 or c.channel <> 'zalo' or c.owner_user_id = $3::uuid) and coalesce(c.work_scope, 'work') = 'work'
        and (m.direction = 'in' or m.status in ('sent','approved','queued','pending_approval'))
      order by m.platform_at desc limit $4`, [ids, zaloAll, userId, limit])).rows;
  const evs = (await c.query(
    `select e.created_at at, e.event_type, e.to_stage, e.note, e.actor from kmc.lead_events e where e.lead_id = any($1) order by e.created_at desc limit $2`, [ids, limit])).rows;
  const quotes = (await c.query("select coalesce(sent_at, created_at) at, quote_ref, status, amount_vnd from kmc.quotes where lead_id = any($1)", [ids])).rows;
  const orders = (await c.query("select coalesce(confirmed_at, created_at) at, order_ref, status, actual_revenue from kmc.orders where lead_id = any($1)", [ids])).rows;
  const care = (await c.query("select coalesce(done_at, created_at) at, title, status, channel, result, body from kmc.care_tasks where lead_id = any($1) order by created_at desc limit 50", [ids])).rows;
  const fmt = (n: unknown) => (n == null ? "chưa xác định" : `${Number(n).toLocaleString("vi-VN")} đ`);
  const names = await nameMap(c, [...evs.map((e) => e.note), ...evs.map((e) => (String(e.actor).startsWith("user:") ? String(e.actor).slice(5) : null))]);
  const out: TimelineItem[] = [
    ...msgs.map((m) => ({ at: m.at, kind: "message" as const, channel: m.channel, dir: m.direction, status: m.status, body: m.body,
      title: m.direction === "in" ? `Khách nhắn (${m.channel === "zalo" ? "Zalo" : "Messenger"})` : `${m.author_kind === "sales_ai" ? "Sales AI" : m.channel === "zalo" ? `Sales ${m.owner ?? ""}`.trim() : "Kavix"} nhắn (${m.channel === "zalo" ? "Zalo" : "Messenger"})`,
      who: m.owner })),
    ...evs.map((e) => ({ at: e.at, kind: "event" as const, title: eventTitle(e), body: humanizeNote(e.note, names), who: actorVi(e.actor, names) })),
    ...quotes.map((q) => ({ at: q.at, kind: "quote" as const, title: `Báo giá ${q.quote_ref}`, status: q.status, statusVi: QUOTE_ST_VI[q.status] ?? null, body: fmt(q.amount_vnd) })),
    ...orders.map((o) => ({ at: o.at, kind: "order" as const, title: `Đơn hàng ${o.order_ref}`, status: o.status, statusVi: ORDER_ST_VI[o.status] ?? null, body: fmt(o.actual_revenue) })),
    ...care.map((t) => ({ at: t.at, kind: "care" as const, channel: t.channel, title: t.title, status: t.status, statusVi: CARE_ST_VI[t.status] ?? null, body: t.result ?? t.body })),
  ];
  return out.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, limit);
}

/** Tóm tắt + đề xuất hành động bằng code (0 đ AI) — luôn có, kể cả khi AI tắt. */
export async function codeInsight(c: PoolClient, leadId: string, now = new Date()) {
  const l = (await c.query(
    `select l.*, (select count(*) from kmc.orders o where o.lead_id = l.id and o.status = 'confirmed')::int orders_n,
            (select max(o.confirmed_at) from kmc.orders o where o.lead_id = l.id and o.status = 'confirmed') last_order_at,
            (select count(*) from kmc.quotes q where q.lead_id = l.id)::int quotes_n from kmc.leads l where l.id = $1`, [leadId])).rows[0];
  const convs = (await c.query("select channel, mode, last_inbound_at, opted_out, work_scope from kmc.sales_conversations where lead_id in (select id from kmc.leads where id = $1 or merged_into = $1)", [leadId])).rows;
  const st = await careSettings(c);
  const msgr = convs.find((x) => x.channel === "messenger");
  const chs = (await c.query("select value from kmc.org_settings where key = 'sales_channels'")).rows[0]?.value ?? {};
  const seg = careSegment({ stage: l.stage, care_segment: l.care_segment, orders_confirmed: l.orders_n, last_order_at: l.last_order_at }, now);
  const action = chooseChannel({
    optedOut: l.stage === "opted_out" || l.consent_state === "withdrawn" || convs.some((x) => x.opted_out), phone: l.contact_phone, zaloState: l.zalo_state,
    zaloStateAt: l.zalo_state_at, hasZaloConv: convs.some((x) => x.channel === "zalo" && x.work_scope === "work"), ownerZaloLinked: false,
    messenger: msgr ? { inWindow: !!msgr.last_inbound_at && now.getTime() - new Date(msgr.last_inbound_at).getTime() < 23.5 * 3600_000, convMode: msgr.mode, sendEnabled: !!chs?.messenger?.send_enabled } : null,
  }, now);
  const iv = careInterval({ segment: seg, override: l.care_interval_days, touchesWithoutReply: l.care_touches ?? 0, customerRepliedSinceLast: false, cycles: st.cycles });
  const facts = [
    l.contact_title && l.contact_name ? `${l.contact_name} (${l.contact_title})` : l.contact_name,
    l.product_interest && `quan tâm ${l.product_interest}`, l.project_name && `dự án ${l.project_name}`, l.qty_estimate && `số lượng ${l.qty_estimate}`,
    `giai đoạn ${stageGroup(l.stage).label}${stageDetail(l.stage) ? ` (${stageDetail(l.stage)})` : l.stage === "assigned" ? " (đã giao Sales)" : ""}`, l.quotes_n ? `${l.quotes_n} báo giá` : null, l.orders_n ? `${l.orders_n} đơn đã xác nhận` : null,
    l.last_customer_reply_at ? `khách nhắn gần nhất ${new Date(l.last_customer_reply_at).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}` : "chưa thấy khách nhắn",
  ].filter(Boolean).join(" · ");
  const missing = [!l.contact_phone && "SĐT", !l.product_interest && "sản phẩm", !l.qty_estimate && "số lượng", !l.project_name && "dự án"].filter(Boolean);
  return { seg, segLabel: SEGMENT_VI[seg], action, cycle: iv, facts, missing: missing as string[] };
}

/** Bảng quản lý (mục 6). Quản lý thấy mọi Sales; Sales chỉ thấy số của mình. Không có dữ liệu → null ("chưa xác định"). */
interface BoardRow { fb_total: number; fb_to_zalo: number; touches: number; ai_sent: number; ai_drafts: number; replied_72h: number; leads_touched: number;
  touched_ordered: number; open_tasks: number; overdue_tasks: number; ai_cost_30d: number; customers: number; orders_30d: number }
export interface SalesRow { id: string | null; name: string; total: number; tiem_nang: number; bao_gia: number; dam_phan: number; da_chot: number; qua_han: number; cho_minh_tra_loi: number; cho_khach_phan_hoi: number }
export async function careBoard(c: PoolClient, v: Viewer, mgr: boolean) {
  const only = mgr ? null : v.userId;
  const perSales: SalesRow[] = (await c.query(
    `with l as (select * from kmc.leads where merged_into is null and not is_test and ($1::uuid is null or sales_owner = $1))
     select u.id, coalesce(u.full_name, 'Chưa giao') name, count(l.id)::int total,
       count(*) filter (where l.potential = 'cao' or l.priority = 'hot')::int tiem_nang,
       count(*) filter (where l.stage in ('rfq','quoted','sample'))::int bao_gia,
       count(*) filter (where l.stage = 'negotiating')::int dam_phan,
       count(*) filter (where l.stage = 'won')::int da_chot,
       count(*) filter (where l.care_mode <> 'paused' and l.next_care_at < now() - interval '1 day' and l.stage not in ('opted_out'))::int qua_han,
       count(*) filter (where l.last_customer_reply_at is not null and (l.last_contact_at is null or l.last_contact_at < l.last_customer_reply_at))::int cho_minh_tra_loi,
       count(*) filter (where l.last_contact_at is not null and (l.last_customer_reply_at is null or l.last_customer_reply_at < l.last_contact_at)
                         and l.last_contact_at < now() - interval '2 days')::int cho_khach_phan_hoi
     from l left join kmc.users u on u.id = l.sales_owner group by u.id, u.full_name order by total desc`, [only])).rows;
  const r: BoardRow = (await c.query(
    `with l as (select * from kmc.leads where merged_into is null and not is_test and ($1::uuid is null or sales_owner = $1)),
     fb as (select distinct coalesce(ld.merged_into, ld.id) id from kmc.sales_conversations cv join kmc.leads ld on ld.id = cv.lead_id where cv.channel = 'messenger'),
     t as (select t.* from kmc.care_tasks t join l on l.id = t.lead_id where t.created_at > now() - interval '30 days'),
     touched as (select t.lead_id, min(coalesce(t.done_at, t.created_at)) first_at from t where t.status in ('sent','done') group by t.lead_id),
     cost_msg as (select coalesce(sum((m.ai_meta->>'cost_vnd')::numeric), 0) v from kmc.sales_messages m join kmc.sales_conversations cv on cv.id = m.conversation_id
                    join l on l.id = cv.lead_id where m.author_kind = 'sales_ai' and m.created_at > now() - interval '30 days'),
     cost_care as (select coalesce(sum((ai_meta->>'cost_vnd')::numeric), 0) v from t),
     won as (select count(distinct o.lead_id)::int n from kmc.orders o join l on l.id = o.lead_id where o.status = 'confirmed' and o.confirmed_at > now() - interval '30 days')
     select
       (select count(*) from fb join l on l.id = fb.id)::int fb_total,
       (select count(*) from fb join l on l.id = fb.id where l.zalo_state = 'connected')::int fb_to_zalo,
       (select count(*) from t where t.status in ('sent','done'))::int touches,
       (select count(*) from t where t.status = 'sent')::int ai_sent,
       (select count(*) from t where t.ai_meta->>'source' = 'ai')::int ai_drafts,
       (select count(*) from t join l on l.id = t.lead_id where t.status in ('sent','done')
          and l.last_customer_reply_at between coalesce(t.done_at, t.created_at) and coalesce(t.done_at, t.created_at) + interval '72 hours')::int replied_72h,
       (select count(*) from touched)::int leads_touched,
       (select count(*) from touched tc join kmc.orders o on o.lead_id = tc.lead_id and o.status = 'confirmed' and o.confirmed_at > tc.first_at)::int touched_ordered,
       (select count(*) from t where t.status in ('open','pending_approval'))::int open_tasks,
       (select count(*) from t where t.status in ('open','pending_approval') and t.due_at < now() - interval '1 day')::int overdue_tasks,
       ((select v from cost_msg) + (select v from cost_care))::float ai_cost_30d,
       (select count(*) from l)::int customers, (select n from won) orders_30d`, [only])).rows[0];
  const pct = (a: number, b: number) => (b > 0 ? Math.round((1000 * a) / b) / 10 : null);
  return {
    perSales, ...r,
    fb_zalo_rate: pct(r.fb_to_zalo, r.fb_total), reply_rate: pct(r.replied_72h, r.touches), care_conversion: pct(r.touched_ordered, r.leads_touched),
    cost_per_customer: r.customers > 0 ? Math.round(r.ai_cost_30d / r.customers) : null, cost_per_order: r.orders_30d > 0 ? Math.round(r.ai_cost_30d / r.orders_30d) : null,
  };
}
