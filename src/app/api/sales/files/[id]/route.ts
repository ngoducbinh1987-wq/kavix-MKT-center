import { NextResponse } from "next/server";
import { requireAction, db } from "@/lib/session";
import { errorResponse } from "@/lib/api";
import { AppError } from "@/lib/util";
import { assertConvAccess } from "@/v41/zalo/access";

/** GET /api/sales/files/:id — tệp đính kèm hội thoại Sales. Chỉ người xem được hội thoại mới tải được; mỗi lượt tải ghi nhật ký. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new AppError("BAD_ID", "ID không hợp lệ", 400);
    const u = await requireAction("crm.read");
    const f = await db(u, async (c) => {
      const r = (await c.query(
        `select f.file_name, f.mime_type, f.kind, b.bytes, m.conversation_id from kmc.sales_message_files f join kmc.sales_messages m on m.id = f.message_id
           left join kmc.sales_file_blobs b on b.id = f.blob_id where f.id = $1`, [id])).rows[0];
      if (!r) throw new AppError("NOT_FOUND", "Không thấy tệp", 404);
      await assertConvAccess(c, { userId: u.userId, role: u.role, orgId: u.orgId }, r.conversation_id);
      if (!r.bytes) throw new AppError("NOT_STORED", "Tệp chưa tải về được từ nhà cung cấp", 404);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,'sales_file.download','sales_message_file',$3)", [u.orgId, `user:${u.userId}`, id]);
      return r;
    });
    const safeName = String(f.file_name ?? `tep-${id.slice(0, 8)}`).replace(/[^\p{L}\p{N}._ -]/gu, "_");
    const type = f.kind === "pdf" ? "application/pdf" : f.kind === "image" && /^image\/(png|jpeg|gif|webp)$/.test(f.mime_type ?? "") ? f.mime_type : "application/octet-stream";
    return new NextResponse(new Uint8Array(f.bytes), { headers: {
      "content-type": type, "content-disposition": `${type === "application/octet-stream" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      "x-content-type-options": "nosniff", "cache-control": "private, no-store", "content-security-policy": "sandbox" } });
  } catch (e) {
    return errorResponse(e);
  }
}
