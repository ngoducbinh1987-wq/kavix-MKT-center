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
  kind: "creative"; asset_id: string; doc_id: string; sha256: string; width: number; height: number; sku: string | null;
  ai: { ok: boolean; issues: string[]; description: string } | null;
}

/** channel facebook: bắt buộc có ảnh gốc SKU (bài đã có ảnh kavix.vn làm dự phòng). website: ảnh đại diện 1200×628, không bắt buộc SKU
    (bài chung → thiết kế từ ảnh nền thật đã kiểm + thương hiệu, không vẽ sản phẩm). */
export async function creativePhotoForArticle(orgId: string, art: { title: string; text: string }, o: { actor?: string; channel?: "facebook" | "website"; mock?: (checks: CheckResult) => GptReviewT } = {}):
  Promise<{ meta: CreativePhotoMeta | null; note?: string; cost_vnd: number }> {
  const channel = o.channel ?? "facebook";
  const needProduct = channel === "facebook";
  const actor = o.actor ?? (channel === "facebook" ? "agent:A06" : "agent:A01");
  const ctx = { orgId, actor, role: "kmc_worker" as const };
  const pre = await withOrg(ctx, async (c) => {
    const s = await creativeSettings(c);
    if (!s.enabled || !s.social_posts) return { skip: "off" as const };
    const r = await loadDesignContext(c, { request: art.title, mode: "from_article", article: art.text, channel, settings: s });
    if (!r.ok) return needProduct ? { skip: `Bài nhắc nhiều mã sản phẩm (${r.needs_input.options.length}) — không đoán SKU` } : { sku: null };
    if (!needProduct) return { sku: r.ctx.photo?.approved ? r.ctx.sku : null };
    if (!r.ctx.sku) return { skip: "Bài không gắn mã sản phẩm cụ thể" };
    if (!r.ctx.photo?.approved) return { skip: `Chưa có ảnh gốc đã duyệt cho ${r.ctx.sku}` };
    return { sku: r.ctx.sku };
  });
  if ("skip" in pre) return { meta: null, note: pre.skip === "off" ? undefined : `Ảnh Studio: ${pre.skip} — dùng ảnh của bài`, cost_vnd: 0 };
  const sku = pre.sku ?? null;
  let cost = 0;
  try {
    const d = await startDesign(ctx, { request: `${channel === "facebook" ? "Ảnh bài Facebook" : "Ảnh đại diện bài website"}: ${art.title}`.slice(0, 400), mode: "from_article", sku, channel, article: art.text.slice(0, 6000), noProduct: !sku, format: channel === "facebook" ? "1080x1350" : "1200x628" });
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

/** Ảnh đại diện bài website (CEO 16/12/2026 23:47). Ưu tiên ảnh Studio người đã gắn cho bài (kênh website); chưa có → A13 dựng 1200×628, A14 duyệt.
    Cờ creative_studio.social_posts tắt → không làm gì (rollback). Lỗi → trả lý do, KHÔNG chặn đăng bài. */
export async function websiteFeaturedImage(orgId: string, item: { id: string; title: string; text: string }, o: { mock?: (checks: CheckResult) => GptReviewT } = {}):
  Promise<{ img: { jpeg: Buffer; sha256: string; alt: string; asset_id: string; generated: boolean } | null; note?: string; cost_vnd: number }> {
  const ctx = { orgId, actor: "agent:A01", role: "kmc_worker" as const };
  const linked = await withOrg(ctx, async (c) => {
    const s = await creativeSettings(c);
    if (!s.enabled || !s.social_posts) return "off" as const;
    return (await c.query(
      `select m.id, m.sha256, m.title from kmc.creative_asset_links l join kmc.media_assets m on m.id = l.asset_id
        where l.content_item_id = $1 and l.channel = 'website' and m.approved and m.review_status = 'approved' and m.status <> 'archived'
        order by l.linked_at desc limit 1`, [item.id])).rows[0] as { id: string; sha256: string; title: string | null } | undefined ?? null;
  });
  if (linked === "off") return { img: null, cost_vnd: 0 };
  let cost = 0;
  let pick = linked ? { asset_id: linked.id, sha256: linked.sha256, generated: false } : null;
  if (!pick) {
    const r = await creativePhotoForArticle(orgId, { title: item.title, text: item.text }, { channel: "website", mock: o.mock });
    cost += r.cost_vnd;
    if (!r.meta) return { img: null, note: r.note ?? "Ảnh Studio: không dựng được", cost_vnd: cost };
    const meta = r.meta;
    const err = await withOrg(ctx, (c) => linkCreativePhoto(c, orgId, meta, item.id, "website"));
    if (err) return { img: null, note: `Ảnh Studio: không gắn được vào bài (${err})`, cost_vnd: cost };
    pick = { asset_id: meta.asset_id, sha256: meta.sha256, generated: true };
  }
  try {
    const jpeg = await withOrg(ctx, (c) => creativePhotoJpeg(c, pick!));
    return { img: { ...pick, jpeg, alt: item.title.slice(0, 200) }, cost_vnd: cost };
  } catch (e) {
    return { img: null, note: (e as Error).message.slice(0, 200), cost_vnd: cost };
  }
}
