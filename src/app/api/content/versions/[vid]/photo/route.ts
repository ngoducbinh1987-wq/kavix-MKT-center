import { NextResponse } from "next/server";
import { requireAction, db } from "@/lib/session";
import { errorResponse } from "@/lib/api";
import { rebuildApproved } from "@/social/photo";
import { creativePhotoJpeg } from "@/creative/social";

/** Xem ảnh đã chỉnh của bài Facebook (CEO 16/12/2026): dựng lại từ ảnh gốc kavix.vn, đối chiếu mã băm trong phiên bản. */
export async function GET(_req: Request, ctx: { params: Promise<{ vid: string }> }) {
  try {
    const { vid } = await ctx.params;
    const u = await requireAction("content.read");
    const r = await db(u, async (c) => ({
      v: (await c.query("select meta->'photo' photo from kmc.content_versions where id = $1", [vid])).rows[0] as { photo?: { src_url?: string; sha256: string; kind?: string; asset_id?: string } } | undefined,
      hotline: (await c.query("select value->>'hotline' h from kmc.org_settings where key = 'video_studio'")).rows[0]?.h as string | undefined,
    }));
    const p = r.v?.photo;
    if (!p) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    let jpeg: Buffer;
    if (p.kind === "creative" && p.asset_id) jpeg = await db(u, (c) => creativePhotoJpeg(c, { asset_id: p.asset_id!, sha256: p.sha256 }));
    else if (p.src_url && r.hotline) jpeg = await rebuildApproved({ src_url: p.src_url, sha256: p.sha256 }, r.hotline);
    else return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    return new NextResponse(new Uint8Array(jpeg), { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" } });
  } catch (e) {
    return errorResponse(e);
  }
}
