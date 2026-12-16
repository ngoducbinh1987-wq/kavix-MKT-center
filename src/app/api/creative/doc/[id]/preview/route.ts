/* Xem trước bản sửa (không lưu, không tạo phiên bản, 0 đ): dựng lại bằng code, trả WebP (data URL) + thao tác đã áp / bị từ chối (PRODUCT LOCK) + lớp mới. */
import { z } from "zod";
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api";
import { requireAction, db, assertSameOrigin } from "@/lib/session";
import { AppError } from "@/lib/util";
import { previewEdit } from "@/creative/store";
import { EditOp } from "@/creative/edit";

export const maxDuration = 60;
const Body = z.object({ ops: z.array(EditOp).max(60).optional(), command: z.string().max(600).optional(), selection: z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() }).nullable().optional() });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await assertSameOrigin();
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new AppError("BAD_ID", "ID không hợp lệ", 400);
    const u = await requireAction("content.edit");
    const b = Body.parse(await req.json());
    const r = await db(u, (c) => previewEdit(c, id, { ops: b.ops, command: b.command, selection: b.selection ?? null }));
    return NextResponse.json({ ok: r.ok, reason: r.reason ?? null, applied: r.applied, refused: r.refused, warnings: r.warnings.slice(0, 10),
      image: r.image ? `data:image/webp;base64,${r.image.toString("base64")}` : null, layers: r.doc?.layers ?? null }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
