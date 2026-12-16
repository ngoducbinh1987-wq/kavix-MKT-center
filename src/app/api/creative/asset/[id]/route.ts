/* Phục vụ ảnh thư viện Creative Studio sau khi kiểm quyền (RLS theo tổ chức). Kho Supabase/DB là riêng tư: trình duyệt không bao giờ có khóa.
   ?w=480 → ảnh thu nhỏ WebP; ?dl=png|jpg|webp → tải xuống (ghi audit); không tham số → ảnh gốc đã lưu. */
import sharp from "sharp";
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api";
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";
import { getBytes } from "@/creative/storage";
import { exportImage, type ExportFormat } from "@/creative/imaging";

export const maxDuration = 60;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new AppError("BAD_ID", "ID không hợp lệ", 400);
    const q = new URL(req.url).searchParams;
    const w = q.get("w") ? Math.min(1600, Math.max(64, Number(q.get("w")) || 64)) : 0;
    const dl = q.get("dl");
    if (dl && !["png", "jpg", "webp"].includes(dl)) throw new AppError("BAD_FORMAT", "Định dạng tải xuống: png, jpg, webp", 400);
    const u = await requireAction("content.read");
    const r = await db(u, async (c) => {
      const a = (await c.query("select id, kind, title, storage, storage_path, sha256, mime_type, review_status, approved from kmc.media_assets where id = $1 and kind = 'image'", [id])).rows[0];
      if (!a) throw new AppError("NOT_FOUND", "Không tìm thấy ảnh", 404);
      const bytes = await getBytes(c, a);
      if (dl) await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'creative.download','media_asset',$3,$4)",
        [u.orgId, `user:${u.userId}`, id, JSON.stringify({ format: dl, review_status: a.review_status })]);
      return { a, bytes };
    });
    const priv = { "cache-control": "private, max-age=86400, immutable", "x-content-type-options": "nosniff" };
    if (dl) {
      const out = await exportImage(r.bytes, dl as ExportFormat);
      const name = `kavix-${String(r.a.title).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").replace(/[^a-z0-9]+/gi, "-").slice(0, 60).toLowerCase()}.${dl}`;
      return new NextResponse(new Uint8Array(out.bytes), { headers: { ...priv, "content-type": out.mime, "content-disposition": `attachment; filename="${name}"` } });
    }
    if (w) {
      const t = await sharp(r.bytes, { limitInputPixels: 40_000_000 }).resize({ width: w, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
      return new NextResponse(new Uint8Array(t), { headers: { ...priv, "content-type": "image/webp" } });
    }
    return new NextResponse(new Uint8Array(r.bytes), { headers: { ...priv, "content-type": r.a.mime_type ?? "image/png" } });
  } catch (e) {
    return errorResponse(e);
  }
}
