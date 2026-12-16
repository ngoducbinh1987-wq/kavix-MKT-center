/* Ảnh bài Facebook (CEO 16/12/2026): lấy ảnh thật của bài trên kavix.vn → cắt khung 4:5 cho bảng tin, cân sáng/tương phản nhẹ,
   gắn logo KAVIX góc trên phải + hotline ngay dưới (giống video). Chỉnh bằng code (sharp, 0 đ), không dùng AI vẽ lại ảnh.
   Tất định: cùng ảnh gốc + cùng phiên bản bộ dựng = cùng tệp = cùng sha256 → CEO duyệt đúng ảnh nào thì đăng đúng ảnh đó. */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";

export const PHOTO_VERSION = 1;
export const PHOTO_W = 1080;
export const PHOTO_H = 1350;
const SRC_HOSTS = /^https:\/\/(www\.)?kavix\.vn\/wp-content\/uploads\//;
const MAX_SRC_BYTES = 15_000_000;
const MIN_SRC_SIDE = 500;

const ASSET_DIR = () => path.join(process.cwd(), "assets", "social");

/** Phông chữ cho hotline: sharp/Pango cần đường dẫn tệp. */
function fontFile(): string {
  const f = path.join(ASSET_DIR(), "BeVietnamPro-ExtraBold.ttf");
  if (fs.existsSync(f)) return f;
  throw new Error("Thiếu phông chữ assets/social/BeVietnamPro-ExtraBold.ttf");
}
const logoFile = () => path.join(ASSET_DIR(), "kavix-logo.png");

export async function fetchSourceImage(url: string, f: typeof fetch = fetch): Promise<Buffer> {
  if (!SRC_HOSTS.test(url)) throw new Error("Ảnh gốc phải nằm trong thư viện ảnh kavix.vn");
  const r = await f(url, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Không tải được ảnh gốc (${r.status})`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > MAX_SRC_BYTES) throw new Error("Ảnh gốc quá 15 MB");
  return b;
}

const roundRect = (w: number, h: number, r: number, fill: string) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${r}" ry="${r}" fill="${fill}"/></svg>`);

async function brandOverlays(hotline: string) {
  const lw = 210;
  const logo = await sharp(logoFile()).resize({ width: lw }).png().toBuffer({ resolveWithObject: true });
  const padX = 18, padY = 12;
  const logoPanel = await sharp(roundRect(lw + 2 * padX, logo.info.height + 2 * padY, 16, "#ffffff"))
    .composite([{ input: logo.data, left: padX, top: padY }]).png().toBuffer({ resolveWithObject: true });
  const safe = hotline.replace(/[^\d +().-]/g, "").slice(0, 24);
  const text = await sharp({ text: { text: `<span foreground="#ffffff">Hotline ${safe}</span>`, font: "Be Vietnam Pro ExtraBold 34", fontfile: fontFile(), rgba: true, dpi: 72 } })
    .png().toBuffer({ resolveWithObject: true });
  const pillPadX = 18, pillPadY = 10;
  const pill = await sharp(roundRect(text.info.width + 2 * pillPadX, text.info.height + 2 * pillPadY, 14, "#0a7d3b"))
    .composite([{ input: text.data, left: pillPadX, top: pillPadY }]).png().toBuffer({ resolveWithObject: true });
  return { logoPanel, pill };
}

export interface PostPhoto { jpeg: Buffer; sha256: string; meta: { version: number; width: number; height: number; src_width: number; src_height: number; sharpness: number } }

/** Dựng ảnh đăng bài. Ảnh gốc quá nhỏ → lỗi (không phóng to ảnh mờ). */
export async function buildPostPhoto(src: Buffer, o: { hotline: string }): Promise<PostPhoto> {
  const base = sharp(src, { failOn: "error" }).rotate();
  const m = await base.metadata();
  const sw = m.autoOrient?.width ?? m.width ?? 0, sh = m.autoOrient?.height ?? m.height ?? 0;
  if (Math.min(sw, sh) < MIN_SRC_SIDE) throw new Error(`Ảnh gốc nhỏ (${sw}×${sh}), cần cạnh ngắn ≥ ${MIN_SRC_SIDE}px`);
  const sharpness = Math.round(((await sharp(src).rotate().stats()).sharpness ?? 0) * 100) / 100;
  const { logoPanel, pill } = await brandOverlays(o.hotline);
  const right = 36, top = 36;
  const framed = await sharp(src).rotate()
    .resize(PHOTO_W, PHOTO_H, { fit: "cover", position: sharp.strategy.attention })
    .normalise({ lower: 1, upper: 99 })
    .modulate({ saturation: 1.05 })
    .sharpen({ sigma: 0.6 })
    .composite([
      { input: logoPanel.data, left: PHOTO_W - right - logoPanel.info.width, top },
      { input: pill.data, left: PHOTO_W - right - pill.info.width, top: top + logoPanel.info.height + 12 },
    ])
    .jpeg({ quality: 88, mozjpeg: false })
    .toBuffer();
  return { jpeg: framed, sha256: createHash("sha256").update(framed).digest("hex"), meta: { version: PHOTO_VERSION, width: PHOTO_W, height: PHOTO_H, src_width: sw, src_height: sh, sharpness } };
}

/** Ảnh nhỏ để AI kiểm (tiết kiệm token). */
export const previewJpeg = (jpeg: Buffer) => sharp(jpeg).resize({ width: 540 }).jpeg({ quality: 80 }).toBuffer();

/** Dựng lại từ nguồn và đối chiếu mã băm đã duyệt; khác = ảnh gốc trên kavix.vn đã đổi → không đăng. */
export async function rebuildApproved(meta: { src_url: string; sha256: string }, hotline: string, f: typeof fetch = fetch): Promise<Buffer> {
  const p = await buildPostPhoto(await fetchSourceImage(meta.src_url, f), { hotline });
  if (p.sha256 !== meta.sha256) throw new Error("Ảnh dựng lại khác ảnh đã duyệt (ảnh gốc trên kavix.vn hoặc hotline đã đổi) — không đăng");
  return p.jpeg;
}


/** AI kiểm ảnh trước khi trình duyệt: chỉ nhận xét cái nhìn thấy, không sửa ảnh. Lỗi nặng → không tự duyệt, CEO xem. */
export const PhotoCheck = z.object({
  ok: z.boolean().describe("true nếu ảnh dùng được cho bài Facebook của KAVIX"),
  issues: z.array(z.string().max(160)).max(5).default([]),
  description: z.string().max(200),
});
export type PhotoCheckResult = z.infer<typeof PhotoCheck>;
export const PHOTO_CHECK_INSTRUCTIONS = `Kiểm ảnh sẽ đăng kèm bài Facebook của KAVIX (cáp tín hiệu chống cháy, nhà máy BMT). Logo KAVIX và dải "Hotline" ở góc trên phải là do hệ thống gắn, không tính là lỗi.
Đánh ok=false và ghi issues nếu: ảnh mờ/nhòe/quá tối/cháy sáng; nội dung không liên quan cáp điện, nhà máy, công trình, PCCC; có logo hoặc tên thương hiệu khác nổi bật (đối thủ); mặt người cận cảnh nhận diện rõ; logo/hotline che mất chủ thể chính; hình ảnh không an toàn lao động rõ ràng; chữ in sẵn trên ảnh sai chính tả hoặc mâu thuẫn bài.
Chỉ mô tả cái nhìn thấy, không đoán thông số kỹ thuật.`;

/** Đường dẫn ảnh đại diện của bài trên kavix.vn (WordPress REST, chỉ đọc). */
export async function featuredImageUrl(mediaId: number, base = process.env.WP_PRODUCTION_URL || "https://kavix.vn", f: typeof fetch = fetch): Promise<string | null> {
  if (!mediaId) return null;
  const r = await f(`${base.replace(/\/+$/, "")}/wp-json/wp/v2/media/${mediaId}?_fields=source_url`, { signal: AbortSignal.timeout(20_000), headers: { Accept: "application/json" } });
  if (!r.ok) return null;
  const j = (await r.json().catch(() => ({}))) as { source_url?: string };
  return j.source_url && SRC_HOSTS.test(j.source_url) ? j.source_url : null;
}
