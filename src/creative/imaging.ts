/* Xử lý ảnh bằng sharp/libvips (đã có trong KMC, chạy được trên Vercel) — skill creative-image-processing.
   Kế thừa quy tắc an toàn của ImageMagick skill (Apache-2.0, MarkusBitterman/claude-imagemagick-plugin@6aff72d0):
   kiểm tra trước khi biến đổi, KHÔNG ghi đè ảnh gốc (mọi kết quả là tệp mới), xóa EXIF/GPS khi xuất, làm phẳng alpha trước JPEG,
   phân biệt "vừa khung" (contain) và "lấp đầy" (cover). Không cài ImageMagick, không chạy script ngoài. */
import sharp, { type Metadata } from "sharp";
import { createHash } from "node:crypto";
import { AppError } from "@/lib/util";

sharp.cache(false);
export const MAX_UPLOAD_BYTES = 12_000_000;
export const MAX_PIXELS = 40_000_000;
export const MAX_STORE_EDGE = 3000;
const ALLOWED = new Set(["png", "jpeg", "webp"]);

export const sha256Hex = (b: Buffer) => createHash("sha256").update(b).digest("hex");

export interface Inspect { width: number; height: number; format: "png" | "jpeg" | "webp"; hasAlpha: boolean; bytes: number }

/** Kiểm tra tệp tải lên: đúng định dạng ảnh thật (giải mã được), kích thước, số điểm ảnh. Chống tệp độc hại/giả đuôi. */
export async function inspectImage(buf: Buffer): Promise<Inspect> {
  if (!buf.length) throw new AppError("IMAGE_EMPTY", "Tệp rỗng");
  if (buf.length > MAX_UPLOAD_BYTES) throw new AppError("IMAGE_TOO_BIG", `Ảnh quá ${Math.round(MAX_UPLOAD_BYTES / 1e6)} MB`);
  let m: Metadata;
  try { m = await sharp(buf, { failOn: "error", limitInputPixels: MAX_PIXELS }).metadata(); } catch { throw new AppError("IMAGE_INVALID", "Tệp không phải ảnh hợp lệ (PNG/JPEG/WebP)"); }
  if (!m.format || !ALLOWED.has(m.format)) throw new AppError("IMAGE_FORMAT", `Định dạng ${m.format ?? "?"} không được hỗ trợ — dùng PNG/JPEG/WebP`);
  const w = m.autoOrient?.width ?? m.width ?? 0, h = m.autoOrient?.height ?? m.height ?? 0;
  if (w < 64 || h < 64) throw new AppError("IMAGE_SMALL", "Ảnh quá nhỏ (< 64 px)");
  // Giải mã toàn bộ một lần để chắc tệp không hỏng ở giữa.
  try { await sharp(buf, { failOn: "error", limitInputPixels: MAX_PIXELS }).stats(); } catch { throw new AppError("IMAGE_CORRUPT", "Ảnh bị hỏng (không giải mã hết được)"); }
  return { width: w, height: h, format: m.format as Inspect["format"], hasAlpha: !!m.hasAlpha, bytes: buf.length };
}

/** Bản lưu của ảnh gốc: xoay đúng chiều EXIF, xóa metadata (EXIF/GPS), giới hạn cạnh dài, PNG không mất dữ liệu (ảnh có alpha) hoặc WebP chất lượng cao. */
export async function normalizeOriginal(buf: Buffer): Promise<{ bytes: Buffer; mime: "image/png" | "image/webp"; width: number; height: number }> {
  const info = await inspectImage(buf);
  let p = sharp(buf, { limitInputPixels: MAX_PIXELS }).rotate();
  if (Math.max(info.width, info.height) > MAX_STORE_EDGE) p = p.resize({ width: MAX_STORE_EDGE, height: MAX_STORE_EDGE, fit: "inside", withoutEnlargement: true });
  let out = info.hasAlpha ? await p.png({ compressionLevel: 6 }).toBuffer({ resolveWithObject: true }) : await p.webp({ quality: 95, effort: 4 }).toBuffer({ resolveWithObject: true });
  if (out.data.length > MAX_UPLOAD_BYTES) out = await sharp(out.data).webp({ quality: 88 }).toBuffer({ resolveWithObject: true });
  return { bytes: out.data, mime: out.info.format === "png" ? "image/png" : "image/webp", width: out.info.width, height: out.info.height };
}

/** Perceptual hash (dHash 64 bit): phát hiện ảnh gần giống (đổi cỡ, nén lại vẫn trùng). */
export async function dhash(buf: Buffer): Promise<string> {
  const { data } = await sharp(buf).rotate().flatten({ background: "#ffffff" }).greyscale().resize(9, 8, { fit: "fill", kernel: "cubic" }).raw().toBuffer({ resolveWithObject: true });
  let bits = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (data[y * 9 + x] > data[y * 9 + x + 1] ? 1n : 0n);
  return bits.toString(16).padStart(16, "0");
}
export function hamming(a: string, b: string): number {
  let x = BigInt("0x" + a) ^ BigInt("0x" + b), n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

export type ExportFormat = "png" | "webp" | "jpg";
export async function exportImage(png: Buffer, fmt: ExportFormat, o: { width?: number; height?: number } = {}): Promise<{ bytes: Buffer; mime: string }> {
  let p = sharp(png);
  if (o.width && o.height) p = p.resize(o.width, o.height, { fit: "cover" });
  if (fmt === "png") return { bytes: await p.png({ compressionLevel: 8 }).toBuffer(), mime: "image/png" };
  if (fmt === "webp") return { bytes: await p.webp({ quality: 90 }).toBuffer(), mime: "image/webp" };
  return { bytes: await p.flatten({ background: "#ffffff" }).jpeg({ quality: 90, mozjpeg: true }).toBuffer(), mime: "image/jpeg" };
}

/** Mặt nạ sản phẩm tự động cho ảnh chụp trên NỀN TRƠN (studio). Nền không đồng nhất → trả null (cần mặt nạ tải lên / PNG có alpha → người xem).
 *  Trả mặt nạ PNG (trắng = sản phẩm), khung bao và độ tin cậy. */
export async function autoMask(buf: Buffer): Promise<{ mask: Buffer; bbox: { x: number; y: number; w: number; h: number }; confidence: number; method: "alpha" | "auto_uniform_bg" } | null> {
  const img = sharp(buf).rotate();
  const meta = await img.metadata();
  const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, N = W * H;
  const alpha = new Uint8Array(N);
  let method: "alpha" | "auto_uniform_bg" = "auto_uniform_bg";
  // 1) Ảnh PNG có nền trong suốt: dùng alpha có sẵn.
  if (meta.hasAlpha) {
    let transparent = 0;
    for (let i = 0; i < N; i++) { alpha[i] = data[i * 4 + 3]; if (alpha[i] < 16) transparent++; }
    if (transparent > N * 0.05) method = "alpha";
  }
  if (method === "auto_uniform_bg") {
    // 2) Nền trơn: lấy mẫu dải viền 2% bốn cạnh; độ lệch chuẩn lớn → nền không đồng nhất → không tự tách.
    const b = Math.max(2, Math.round(Math.min(W, H) * 0.02));
    let n = 0, sr = 0, sg = 0, sb = 0;
    const border: number[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x >= b && x < W - b && y >= b && y < H - b) continue;
      const i = (y * W + x) * 4; sr += data[i]; sg += data[i + 1]; sb += data[i + 2]; n++; border.push(i);
    }
    const mr = sr / n, mg = sg / n, mb = sb / n;
    let v = 0;
    for (const i of border) v += (data[i] - mr) ** 2 + (data[i + 1] - mg) ** 2 + (data[i + 2] - mb) ** 2;
    const sd = Math.sqrt(v / n / 3);
    if (sd > 14) return null;
    const thr = Math.max(28, sd * 4);
    for (let i = 0; i < N; i++) {
      const d = Math.sqrt((data[i * 4] - mr) ** 2 + (data[i * 4 + 1] - mg) ** 2 + (data[i * 4 + 2] - mb) ** 2);
      alpha[i] = d > thr ? 255 : 0;
    }
  }
  let x0 = W, y0 = H, x1 = -1, y1 = -1, on = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (alpha[y * W + x] > 127) { on++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (on < N * 0.01 || x1 < 0) return null;
  // Đóng lỗ nhỏ + làm mềm mép 1 px (giữ chi tiết sợi đồng/drain: không co mặt nạ).
  const mask = await sharp(Buffer.from(alpha), { raw: { width: W, height: H, channels: 1 } }).blur(0.6).toColourspace("b-w").png().toBuffer();
  const fill = on / ((x1 - x0 + 1) * (y1 - y0 + 1));
  const confidence = method === "alpha" ? 0.95 : Math.max(0.3, Math.min(0.9, 0.5 + fill * 0.4));
  return { mask, bbox: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, confidence, method };
}

/** Độ sáng tương đối (WCAG) của màu hex. */
export function luminanceHex(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export const contrastRatio = (l1: number, l2: number) => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);

/** Độ sáng trung bình (WCAG) của một vùng trên ảnh RGBA thô. */
export function regionLuminance(raw: { data: Buffer; width: number; height: number; channels: number }, box: { x: number; y: number; w: number; h: number }): { mean: number; min: number; max: number; p10: number; p90: number } {
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(raw.width, Math.ceil(box.x + box.w)), y1 = Math.min(raw.height, Math.ceil(box.y + box.h));
  const lin = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const vals: number[] = [];
  let sum = 0;
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 4000)));
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
    const i = (y * raw.width + x) * raw.channels;
    const L = 0.2126 * lin(raw.data[i]) + 0.7152 * lin(raw.data[i + 1]) + 0.0722 * lin(raw.data[i + 2]);
    sum += L; vals.push(L);
  }
  if (!vals.length) return { mean: 0, min: 0, max: 0, p10: 0, p90: 0 };
  vals.sort((a, b) => a - b);
  const q = (p: number) => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))];
  return { mean: sum / vals.length, min: vals[0], max: vals[vals.length - 1], p10: q(0.1), p90: q(0.9) };
}
