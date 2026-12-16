/* Nối Creative Studio vào luồng đăng bài (CEO 16/12/2026 23:38): bài Facebook có ảnh dựng từ ẢNH GỐC SKU đã duyệt (Product Lock),
   A13 thiết kế theo bài, A14 (GPT) chấm ≥ 90 mới dùng. Không đạt / thiếu ảnh gốc / cờ tắt → giữ luồng ảnh cũ (ảnh thật của bài kavix.vn).
   Tái dùng nguyên luồng Studio (startDesign → submitForReview → useForContent); không thêm kênh, không thêm agent. */
import sharp from "sharp";
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { creativeSettings } from "./settings";
import { loadDesignContext } from "./designer";
import { startDesign } from "./flow";
import { submitForReview, useForContent } from "./store";
import { getBytes } from "./storage";
import type { GptReviewT } from "./review";
import type { CheckResult } from "./checks";

/** Ảnh Studio gắn vào phiên bản bài (content_versions.meta.photo). sha256 là của tệp render đã được A14 duyệt. */
export interface CreativePhotoMeta {
  kind: "creative"; asset_id: string; doc_id: string; sha256: string; width: number; height: number; sku: string;
  ai: { ok: boolean; issues: string[]; description: string } | null;
}

export async function creativePhotoForArticle(orgId: string, art: { title: string; text: string }, o: { actor?: string; mock?: (checks: CheckResult) => GptReviewT } = {}):
  Promise<{ meta: CreativePhotoMeta | null; note?: string; cost_vnd: number }> {
  const actor = o.actor ?? "agent:A06";
  const ctx = { orgId, actor, role: "kmc_worker" as const };
  const pre = await withOrg(ctx, async (c) => {
    const s = await creativeSettings(c);
    if (!s.enabled || !s.social_posts) return { skip: "off" as const };
    const r = await loadDesignContext(c, { request: art.title, mode: "from_article", article: art.text, channel: "facebook", settings: s });
    if (!r.ok) return { skip: `Bài nhắc nhiều mã sản phẩm (${r.needs_input.options.length}) — không đoán SKU` };
    if (!r.ctx.sku) return { skip: "Bài không gắn mã sản phẩm cụ thể" };
    if (!r.ctx.photo?.approved) return { skip: `Chưa có ảnh gốc đã duyệt cho ${r.ctx.sku}` };
    return { sku: r.ctx.sku };
  });
  if ("skip" in pre) return { meta: null, note: pre.skip === "off" ? undefined : `Ảnh Studio: ${pre.skip} — dùng ảnh của bài`, cost_vnd: 0 };
  const sku = pre.sku!;
  let cost = 0;
  try {
    const d = await startDesign(ctx, { request: `Ảnh bài Facebook: ${art.title}`.slice(0, 400), mode: "from_article", sku, channel: "facebook", article: art.text.slice(0, 6000), format: "1080x1350" });
    cost += d.cost_vnd;
    const first = d.designs[0];
    if (d.status !== "created" || !first) return { meta: null, note: "Ảnh Studio: chưa dựng được — dùng ảnh của bài", cost_vnd: cost };
    if (first.blocking) return { meta: null, note: "Ảnh Studio: kiểm tra tự động chưa đạt — dùng ảnh của bài", cost_vnd: cost };
    const rv = await submitForReview(orgId, actor, first.doc_id, { mock: o.mock });
    cost += rv.cost_vnd;
    if (rv.decision !== "APPROVED") return { meta: null, note: `Ảnh Studio: A14 ${rv.decision}${rv.total !== null ? ` (${rv.total}/100)` : ""} — dùng ảnh của bài`, cost_vnd: cost };
    const a = await withOrg(ctx, async (c) => (await c.query(
      "select m.id, m.sha256, m.width, m.height from kmc.creative_docs d join kmc.creative_versions v on v.doc_id = d.id and v.version = d.current_version join kmc.media_assets m on m.id = v.render_asset_id where d.id = $1 and m.approved and m.review_status = 'approved'",
      [first.doc_id])).rows[0]);
    if (!a) return { meta: null, note: "Ảnh Studio: không tìm thấy bản đã duyệt — dùng ảnh của bài", cost_vnd: cost };
    return { meta: { kind: "creative", asset_id: a.id, doc_id: first.doc_id, sha256: a.sha256, width: a.width, height: a.height, sku, ai: { ok: true, issues: [], description: `A14 duyệt ${rv.total ?? "?"}/100` } }, cost_vnd: cost };
  } catch (e) {
    return { meta: null, note: `Ảnh Studio lỗi (${(e as Error).message.slice(0, 140)}) — dùng ảnh của bài`, cost_vnd: cost };
  }
}

/** Ghi liên kết ảnh ↔ bài (đếm lượt dùng, chống lặp 30 ngày). Lỗi ghi liên kết không chặn bài. */
export async function linkCreativePhoto(c: PoolClient, orgId: string, meta: CreativePhotoMeta, contentItemId: string, channel: string): Promise<string | null> {
  try { await c.query("savepoint link_photo"); await useForContent(c, orgId, meta.asset_id, contentItemId, channel); await c.query("release savepoint link_photo"); return null; }
  catch (e) { await c.query("rollback to savepoint link_photo"); return (e as Error).message.slice(0, 200); }
}

/** Byte JPEG để đăng: đọc đúng tệp đã duyệt (kiểm sha256 + vẫn đang được duyệt), đổi sang JPEG (tất định). */
export async function creativePhotoJpeg(c: PoolClient, meta: { asset_id: string; sha256: string }): Promise<Buffer> {
  const a = (await c.query("select id, storage, storage_path, sha256, mime_type, approved, review_status, status from kmc.media_assets where id = $1", [meta.asset_id])).rows[0];
  if (!a || a.sha256 !== meta.sha256) throw new Error("Ảnh Studio đã duyệt không còn khớp tệp — không đăng");
  if (!a.approved || a.review_status !== "approved" || a.status === "archived") throw new Error("Ảnh Studio không còn ở trạng thái đã duyệt — không đăng");
  const b = await getBytes(c, a);
  return sharp(b).flatten({ background: "#ffffff" }).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer();
}
