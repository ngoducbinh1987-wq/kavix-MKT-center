/* Ảnh cho bài website lấy từ THƯ VIỆN ẢNH THẬT của kavix.vn (CEO 18/12/2026: mọi bài đăng phải có ảnh đại diện + ảnh minh họa).
   Chọn bằng CODE (0 đ AI): khớp từ của mô tả ảnh (alt) với tiêu đề/đầu bài. Chỉ dùng ảnh đã có mô tả, đủ lớn, không phải icon/logo/banner,
   không thuộc riêng một bài khác (ảnh minh họa làm cho bài khác có thể chứa nội dung của bài đó). Không tạo ảnh, không tự viết chú thích:
   chú thích = mô tả ảnh có sẵn, nên không phát sinh claim mới. */
import { normKw } from "./audit";

export interface LibImage { id: number; url: string; width: number; height: number; alt: string; parent: number; date?: string }

const SKIP_FILE = /icon|logo|banner|^bg|background|placeholder|artboard|anh-man-hinh|screenshot/i;
// Từ quá chung, không giúp phân biệt chủ đề ảnh.
const STOP = new Set(["cap", "kavix", "va", "cua", "cho", "la", "tai", "the", "nao", "trong", "theo", "mot", "cac", "nhung", "voi", "khi", "de", "duoc", "co", "khong", "bmt", "nha", "may"]);
const words = (s: string) => new Set(normKw(s).split(" ").filter((w) => w.length > 1 && !STOP.has(w)));

/** Ảnh dùng được: có mô tả ≥ 15 ký tự, rộng ≥ 700 px, không phải icon/logo/banner, không gắn với một BÀI khác. */
export function usableImages(lib: LibImage[], postIds: Set<number>, selfId?: number): LibImage[] {
  return lib.filter((m) => m.alt.trim().length >= 15 && m.width >= 700 && !SKIP_FILE.test(m.url.split("/").pop() ?? "")
    && !(m.parent && m.parent !== selfId && postIds.has(m.parent)));
}

/** n ảnh hợp chủ đề nhất. Không ảnh nào khớp chủ đề → ảnh nhà máy/sản phẩm KAVIX mới nhất (vẫn là ảnh thật của Kavix). */
export function pickImages(cands: LibImage[], topic: { title: string; text?: string }, n = 2): LibImage[] {
  const t = words(`${topic.title} ${(topic.text ?? "").slice(0, 600)}`);
  const scored = cands.map((m) => ({ m, s: [...words(m.alt)].filter((w) => t.has(w)).length }))
    .sort((a, b) => b.s - a.s || (b.m.date ?? "").localeCompare(a.m.date ?? "") || b.m.id - a.m.id);
  const hit = scored.filter((x) => x.s > 0).map((x) => x.m);
  const brand = scored.filter((x) => x.s === 0 && /kavix/i.test(x.m.alt)).map((x) => x.m);
  return [...hit, ...brand].slice(0, n);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const figureHtml = (m: LibImage) =>
  `<figure class="wp-block-image size-large"><img src="${esc(m.url)}" alt="${esc(m.alt)}" width="${m.width}" height="${m.height}" class="wp-image-${m.id}" loading="lazy" /><figcaption>${esc(m.alt)}</figcaption></figure>\n`;

/** Chèn ảnh trước các tiêu đề H2 trải đều trong bài (bỏ H2 đầu tiên). Bài đã có ảnh → giữ nguyên. Ít H2 → chèn sau đoạn đầu. */
export function insertFigures(html: string, figs: LibImage[]): string {
  if (!figs.length || /<img\b/i.test(html)) return html;
  const h2 = [...html.matchAll(/<h2\b/gi)].map((m) => m.index!);
  let at: number[];
  if (h2.length >= 3) at = figs.map((_, i) => h2[Math.max(1, Math.round(((i + 1) * h2.length) / (figs.length + 1)))]);
  else {
    const p = html.search(/<\/p>/i);
    at = [p >= 0 ? p + 4 : html.length];
    figs = figs.slice(0, 1);
  }
  let out = html;
  for (let i = figs.length - 1; i >= 0; i--) out = out.slice(0, at[i]) + figureHtml(figs[i]) + out.slice(at[i]);
  return out;
}
