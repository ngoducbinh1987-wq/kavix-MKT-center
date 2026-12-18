/* Zalo cá nhân — phân quyền (CEO 17/12, D41-18): CEO và Quản trị (admin, CEO duyệt 17/12) xem được chat Zalo của mọi nhân viên.
   Trưởng phòng (users.is_sales_lead), Sales: chỉ xem cuộc chat của nick mình phụ trách.
   isSalesManager vẫn dùng cho CRM (giao lead, gộp trùng…) — không dùng để mở nội dung chat Zalo.
   Tệp chỉ tải được khi xem được hội thoại chứa tệp. */
import type { PoolClient } from "pg";
import { AppError, sha256 } from "@/lib/util";
import type { Role } from "@/lib/rbac";

export interface Viewer { userId: string; role: Role; orgId: string }

export async function isSalesManager(c: PoolClient, v: Viewer) {
  if (v.role === "ceo" || v.role === "admin") return true;
  return !!(await c.query("select 1 from kmc.users where id = $1 and is_sales_lead and status = 'active'", [v.userId])).rowCount;
}

/** Người xem được nội dung chat Zalo của mọi nhân viên: CEO, Quản trị. */
export const canViewAllZalo = (v: Pick<Viewer, "role">) => v.role === "ceo" || v.role === "admin";

/** Điều kiện SQL lọc hội thoại cho người xem ($n = userId). Kênh khác Zalo giữ hành vi 4.1 hiện có. */
export const zaloVisibleSql = (alias: string, param: string) =>
  `(${alias}.channel <> 'zalo' or ${alias}.owner_user_id = ${param}::uuid)`;

export async function assertConvAccess(c: PoolClient, v: Viewer, convId: string, write = false) {
  const cv = (await c.query("select id, channel, owner_user_id, lead_id from kmc.sales_conversations where id = $1", [convId])).rows[0];
  if (!cv) throw new AppError("NOT_FOUND", "Không thấy hội thoại", 404);
  if (cv.channel !== "zalo") return cv;
  if (canViewAllZalo(v)) return cv;
  if (cv.owner_user_id !== v.userId) throw new AppError("FORBIDDEN", write ? "Chỉ Sales phụ trách hoặc CEO được sửa" : "Không có quyền xem hội thoại này", 403);
  return cv;
}

/** Sales đánh dấu cuộc chat không phải công việc → ngừng lưu tin mới (tin cũ giữ, chỉ CEO xem). */
export async function setWorkScope(c: PoolClient, v: Viewer, convId: string, scope: "work" | "excluded") {
  await assertConvAccess(c, v, convId, true);
  await c.query("update kmc.sales_conversations set work_scope = $2 where id = $1 and channel = 'zalo'", [convId, scope]);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'zalo.scope','sales_conversation',$3,$4)",
    [v.orgId, `user:${v.userId}`, convId, JSON.stringify({ scope })]);
}

/** Gắn cuộc chat với đúng cơ hội (lead) — khách nhiều công trình: Sales chọn. Tin cũ giữ cơ hội cũ (sales_messages.lead_id). */
export async function setConversationLead(c: PoolClient, v: Viewer, convId: string, leadId: string) {
  await assertConvAccess(c, v, convId, true);
  const l = (await c.query("select id from kmc.leads where id = $1", [leadId])).rows[0];
  if (!l) throw new AppError("NOT_FOUND", "Không thấy cơ hội", 404);
  await c.query("update kmc.sales_conversations set lead_id = $2 where id = $1", [convId, leadId]);
  await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'note',$3,'Gắn hội thoại Zalo vào cơ hội này')", [v.orgId, leadId, `user:${v.userId}`]);
}

/** Đăng ký PDF đúng phiên bản báo giá đã duyệt (dấu vân tay SHA-256) để đối chiếu tệp Sales gửi từ điện thoại. DB chỉ nhận với báo giá đã duyệt. */
export async function registerQuotePdf(c: PoolClient, v: Viewer, quoteId: string, fileName: string, bytes: Buffer) {
  if (!["ceo", "sales", "admin"].includes(v.role)) throw new AppError("FORBIDDEN", "Không có quyền", 403);
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) throw new AppError("BAD_FILE", "PDF rỗng hoặc lớn hơn 4 MB", 422);
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new AppError("BAD_FILE", "Tệp không phải PDF", 422);
  const h = sha256(bytes);
  const blob = (await c.query(`insert into kmc.sales_file_blobs (org_id, sha256, size_bytes, bytes) values ($1,$2,$3,$4)
     on conflict (org_id, sha256) do update set sha256 = excluded.sha256 returning id`, [v.orgId, h, bytes.length, bytes])).rows[0].id;
  await c.query(`insert into kmc.quote_files (org_id, quote_id, file_name, sha256, size_bytes, blob_id) values ($1,$2,$3,$4,$5,$6)
     on conflict (quote_id, sha256) do nothing`, [v.orgId, quoteId, fileName.slice(0, 255), h, bytes.length, blob]);
  return h;
}

/** Cuộc chat Zalo chưa gắn cơ hội: Sales tạo cơ hội CRM mới (không tự gộp theo tên hiển thị) hoặc gắn cơ hội có sẵn trùng số điện thoại. */
export async function createLeadFromConv(c: PoolClient, v: Viewer, convId: string, need: string) {
  const cv = await assertConvAccess(c, v, convId, true);
  if (cv.lead_id) throw new AppError("HAS_LEAD", "Cuộc chat đã gắn cơ hội", 409);
  const x = (await c.query("select display_name, profile, owner_user_id from kmc.sales_conversations where id = $1", [convId])).rows[0];
  const phone = x.profile?.so_dien_thoai?.s === "confirmed" ? x.profile.so_dien_thoai.v : null;
  const id = (await c.query(
    `insert into kmc.leads (org_id, contact_name, contact_phone, need, source, lead_type, stage, sales_owner, owner_reason)
     values ($1,$2,$3,$4,'zalo','contact','qualifying',$5,'Sales phụ trách nick Zalo') returning id`,
    [v.orgId, x.display_name ?? "Khách Zalo", phone, need.trim().slice(0, 300) || null, x.owner_user_id])).rows[0].id as string;
  await c.query("update kmc.sales_conversations set lead_id = $2 where id = $1", [convId, id]);
  await c.query("update kmc.sales_messages set lead_id = $2 where conversation_id = $1 and lead_id is null", [convId, id]);
  await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'created',$3,'Tạo từ hội thoại Zalo')", [v.orgId, id, `user:${v.userId}`]);
  return id;
}

/** Cơ hội trùng số điện thoại khách đã xác nhận trong cuộc chat (gợi ý để Sales tự chọn, không tự gộp). */
export async function leadsByConvPhone(c: PoolClient, convId: string) {
  return (await c.query(
    `select l.id, coalesce(l.need, l.product_interest, l.contact_name, 'Cơ hội') label, l.stage from kmc.sales_conversations cv
       join kmc.leads l on l.contact_phone = cv.profile->'so_dien_thoai'->>'v' and cv.profile->'so_dien_thoai'->>'s' = 'confirmed'
      where cv.id = $1 and l.stage not in ('lost','opted_out') order by l.created_at desc limit 10`, [convId])).rows;
}
