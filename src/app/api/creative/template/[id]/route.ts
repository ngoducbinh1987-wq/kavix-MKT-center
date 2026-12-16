/* Ảnh xem trước template (tab Template): dựng bằng code với nội dung MẪU (chữ ghi rõ là mẫu) + dữ liệu thật đang có (ảnh sản phẩm gốc, ảnh nhà máy, MES). 0 đ, không lưu. */
import sharp from "sharp";
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api";
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";
import { TEMPLATE_BY_ID, buildDoc } from "@/creative/templates";
import { STYLE_BY_ID } from "@/creative/styles";
import { renderDoc } from "@/creative/render";
import { loaderFor } from "@/creative/store";
import { loadDesignContext } from "@/creative/designer";
import { creativeSettings } from "@/creative/settings";
import { brandColors, loadBrandKit } from "@/creative/brand";
import { parseFormat } from "@/creative/flow";

export const maxDuration = 60;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const t = TEMPLATE_BY_ID[id];
    if (!t) throw new AppError("NOT_FOUND", "Không có template", 404);
    const q = new URL(req.url).searchParams;
    const size = parseFormat(q.get("f") ?? "1080x1080");
    const style = q.get("s") && STYLE_BY_ID[q.get("s")!] ? q.get("s")! : t.default_style;
    const u = await requireAction("content.read");
    const png = await db(u, async (c) => {
      const s = await creativeSettings(c);
      const sku = (await c.query("select sku from kmc.product_references where status = 'approved' order by approved_at desc limit 1")).rows[0]?.sku
        ?? (await c.query("select code from kmc.mes_products where spec_status = 'RELEASED' order by code limit 1")).rows[0]?.code ?? null;
      const lc = await loadDesignContext(c, { request: "Xem trước template", mode: "ad_design", sku, settings: s });
      const x = lc.ok ? lc.ctx : null;
      const kit = await loadBrandKit(c); const col = brandColors(kit, sku);
      const doc = buildDoc(t.id, size.w, size.h, {
        headline: `Tiêu đề mẫu: ${t.name}`, subheadline: `Dòng phụ mẫu — ${t.use}`, features: ["Ý chính mẫu thứ nhất", "Ý chính mẫu thứ hai", "Ý chính mẫu thứ ba"],
        cta: "Liên hệ báo giá", hotline: x?.hotline ?? null, badge: t.id === "dealer-recruit" ? "Tuyển đại lý" : null,
        product: x?.photo ? { asset_id: x.photo.asset_id, mask_asset_id: x.photo.mask_asset_id ?? undefined, ref_id: x.photo.ref_id ?? undefined, sku: x.photo.sku, aspect: x.photo.aspect } : null,
        background_asset_id: x?.background?.id ?? null, spec_rows: x?.spec_rows ?? [], spec_source: x?.spec_source ?? null, diagram: x?.diagram ?? null,
        steps: ["Bước mẫu một", "Bước mẫu hai", "Bước mẫu ba"],
      }, { styleId: style, brand: { dark: col.dark, accent: col.accent } });
      return (await renderDoc(doc, loaderFor(c))).png;
    });
    const out = await sharp(png).resize({ width: 520, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
    return new NextResponse(new Uint8Array(out), { headers: { "content-type": "image/webp", "cache-control": "private, max-age=3600" } });
  } catch (e) {
    return errorResponse(e);
  }
}
