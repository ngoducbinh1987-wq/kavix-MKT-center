import { NextResponse } from "next/server";
import { requireAction, db } from "@/lib/session";
import { errorResponse, auditDenied } from "@/lib/api";
import { AppError } from "@/lib/util";
import { assertIntel } from "@/pricing/store";

/** GET /api/pricing/files/:id — chứng từ gốc của đối thủ. Chỉ tài khoản có quyền 'intel' theo ID (kiểm máy chủ + RLS); mỗi lượt tải ghi nhật ký. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let u: Awaited<ReturnType<typeof requireAction>>;
  try { u = await requireAction(); } catch (e) { return errorResponse(e); }
  try {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new AppError("BAD_ID", "ID không hợp lệ", 400);
    const f = await db(u, async (c) => {
      await assertIntel(c, { userId: u.userId, orgId: u.orgId, role: u.role });
      const r = (await c.query("select file_name, mime_type, bytes from kmc.competitor_doc_files where id = $1", [id])).rows[0];
      if (!r) throw new AppError("NOT_FOUND", "Không thấy tệp", 404);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,'competitor_file.download','competitor_doc_file',$3)", [u.orgId, `user:${u.userId}`, id]);
      return r;
    });
    const safeName = String(f.file_name).replace(/[^\p{L}\p{N}._ -]/gu, "_");
    const type = /^(application\/pdf|image\/(png|jpeg|webp))$/.test(f.mime_type ?? "") ? f.mime_type : "application/octet-stream";
    return new NextResponse(new Uint8Array(f.bytes), { headers: {
      "content-type": type, "content-disposition": `${type === "application/octet-stream" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      "x-content-type-options": "nosniff", "cache-control": "private, no-store", "content-security-policy": "sandbox" } });
  } catch (e) {
    await auditDenied(u, e);
    return errorResponse(e);
  }
}
