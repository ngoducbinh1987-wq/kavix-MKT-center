/* Chấm điểm SEO kavix.vn bằng CODE (0 đ AI): đọc toàn site qua plugin, Search Console, bản đồ từ khóa.
   Điểm là thang KMC tự đặt để theo dõi tiến bộ hằng tuần, KHÔNG phải điểm của Google. Thiếu dữ liệu → ghi "chưa xác định", không thay bằng 0. */
import type { Site, SiteItem } from "./wp_admin";

export type Level = "cao" | "vừa" | "thấp";
export interface Issue { level: Level; code: string; url: string; text: string; fix: string }
export interface KeywordTarget { keyword: string; volume: number | null; intent: "mua" | "san_pham" | "kien_thuc" | "thuong_hieu"; url: string; source?: string }
export interface GscQuery { query: string; clicks: number; impressions: number; position: number }

const W: Record<Level, number> = { cao: 8, "vừa": 3, "thấp": 1 };
// Trang tiện ích: không chấm nội dung mỏng/mô tả (giỏ hàng, tài khoản, chính sách...).
const UTILITY = /^(gio-hang|thanh-toan|tai-khoan|xoa-du-lieu|chinh-sach-quyen-rieng-tu|hoan-tien-tra-hang|tra-cuu-lo-san-xuat|cong-cu-uoc-tinh-va-bao-gia|san-pham|tin-tuc)$/; // tin-tuc = trang danh sách bài (page_for_posts), không có nội dung riêng

export const normKw = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const path = (u: string) => { try { return new URL(u).pathname.replace(/\/?$/, "/").toLowerCase(); } catch { return u.replace(/\/?$/, "/").toLowerCase(); } };
const indexable = (x: SiteItem) => !x.seo.robots.includes("noindex");
const firstKw = (x: SiteItem) => normKw(x.seo.focus_keyword.split(",")[0] ?? "");
/** Chủ đề chính của tiêu đề: phần trước dấu ":" / "?" / " - " (vd "Cáp chống cháy là gì? Phân biệt..." → "cap chong chay la gi"). */
const titleTopic = (t: string) => normKw(t.split(/[:?|–—]| - /)[0] ?? t);

export function auditSite(site: Site, opts: { gsc?: GscQuery[] | null; targets?: KeywordTarget[] | null } = {}) {
  const issues: Issue[] = [];
  const add = (level: Level, code: string, url: string, text: string, fix: string) => issues.push({ level, code, url, text, fix });
  // URL đã chuyển 301 (plugin kmc/v1/redirects) không còn là trang sống: không chấm, không tính trùng (18/12: A01 đề xuất 301 ngược 826→818 vì trang đã 301 vẫn bị chấm).
  const redirectFrom = new Set(site.redirects.map((r) => r.from.toLowerCase()));
  const live = site.items.filter((x) => indexable(x) && !redirectFrom.has(path(x.link)));

  for (const x of live) {
    const util = UTILITY.test(x.slug);
    const shownTitle = x.seo.title || x.title;
    if (!util && x.words < 30) add("cao", "empty", x.link, `Trang gần như trống (${x.words} chữ) nhưng vẫn cho Google lập chỉ mục`, "Viết nội dung, hoặc noindex/chuyển hướng 301 về trang đúng");
    else if (!util && x.type === "post" && x.words < 600) add("vừa", "thin", x.link, `Bài mỏng (${x.words} chữ)`, "Bổ sung nội dung chuyên môn hoặc gộp vào bài cùng chủ đề");
    if (!util && !x.seo.description) add("thấp", "desc_missing", x.link, "Chưa tự viết mô tả SEO (Rank Math tự lấy đoạn đầu)", "Viết mô tả 120–155 ký tự có từ khóa chính");
    if (x.seo.description.length > 160) add("thấp", "desc_long", x.link, `Mô tả dài ${x.seo.description.length} ký tự`, "Rút còn ≤ 155 ký tự");
    if (shownTitle.length > 65 && !/%/.test(shownTitle)) add("thấp", "title_long", x.link, `Tiêu đề dài ${shownTitle.length} ký tự`, "Đặt tiêu đề SEO ≤ 60 ký tự, từ khóa ở đầu");
    if (!util && !x.seo.focus_keyword && !x.is_front) add("vừa", "no_focus_kw", x.link, "Chưa đặt từ khóa chính", "Gán 1 từ khóa chính theo bản đồ từ khóa");
    if (x.type === "post" && x.h1_in_content > 0) add("vừa", "h1_dup", x.link, `Bài có ${x.h1_in_content} thẻ H1 trong nội dung (giao diện đã in tiêu đề là H1)`, "Đổi H1 trong nội dung thành H2");
    if (x.images_no_alt > 0) add("thấp", "alt", x.link, `${x.images_no_alt}/${x.images} ảnh trong nội dung chưa có alt`, "Thêm mô tả ảnh có nghĩa");
  }

  // Trùng lặp: cùng tiêu đề, hoặc cùng từ khóa chính / chủ đề tiêu đề trên ≥ 2 URL đang cho lập chỉ mục → tự tranh hạng.
  const groups = new Map<string, SiteItem[]>();
  const push = (k: string, x: SiteItem) => { if (k.length < 4) return; const g = groups.get(k) ?? []; if (!g.includes(x)) g.push(x); groups.set(k, g); };
  for (const x of live) { if (UTILITY.test(x.slug)) continue; push(`t:${normKw(x.title)}`, x); push(`k:${firstKw(x)}`, x); push(`c:${titleTopic(x.title)}`, x); }
  const reported = new Set<string>();
  for (const [k, g] of groups) {
    if (g.length < 2) continue;
    const key = g.map((x) => x.id).sort().join(",");
    if (reported.has(key)) continue;
    reported.add(key);
    add("cao", "cannibal", g[0].link, `${g.length} URL cùng nhắm "${k.slice(2)}": ${g.map((x) => path(x.link)).join(", ")}`, "Giữ 1 trang mạnh nhất, gộp nội dung, 301 các trang còn lại (cần CEO duyệt)");
  }

  // Bản đồ từ khóa: trang đích phải tồn tại, cho lập chỉ mục, đặt đúng từ khóa chính, và nhận liên kết nội bộ.
  const byPath = new Map(site.items.map((x) => [path(x.link), x]));
  const inbound = new Map<string, number>();
  for (const x of live) for (const l of x.internal_links) inbound.set(l.toLowerCase(), (inbound.get(l.toLowerCase()) ?? 0) + 1);
  const kw: { keyword: string; volume: number | null; url: string; position: number | null; impressions: number | null; inbound: number }[] = [];
  for (const t of opts.targets ?? []) {
    if (!/^https?:\/\//.test(t.url ?? "")) { kw.push({ keyword: t.keyword, volume: t.volume, url: "chưa có trang — cần viết", position: null, impressions: null, inbound: 0 }); continue; }
    const p = path(t.url), page = byPath.get(p);
    const q = opts.gsc?.find((g) => normKw(g.query) === normKw(t.keyword));
    kw.push({ keyword: t.keyword, volume: t.volume, url: t.url, position: q ? q.position : null, impressions: q ? q.impressions : null, inbound: inbound.get(p) ?? 0 });
    if (!page && !redirectFrom.has(p)) { add("cao", "target_missing", t.url, `Trang đích của "${t.keyword}" không tồn tại`, "Tạo trang hoặc đổi trang đích trong bản đồ từ khóa"); continue; }
    if (!page) continue;
    if (!indexable(page)) add("cao", "target_noindex", t.url, `Trang đích của "${t.keyword}" đang noindex`, "Bỏ noindex (cần CEO duyệt nếu là trang quảng cáo)");
    else if (t.intent !== "thuong_hieu" && !normKw(page.seo.focus_keyword).includes(normKw(t.keyword))) add("vừa", "target_kw", t.url, `Trang đích chưa đặt từ khóa "${t.keyword}"`, "Thêm vào từ khóa chính/tiêu đề SEO");
    if (t.intent !== "thuong_hieu" && (inbound.get(p) ?? 0) < 3) add("vừa", "target_links", t.url, `Trang đích "${t.keyword}" chỉ có ${inbound.get(p) ?? 0} liên kết nội bộ trong nội dung`, "Thêm liên kết từ các bài kiến thức liên quan");
  }

  // Điểm = trung bình điểm từng URL (100 − 10 × trọng số lỗi của URL đó, sàn 0). Bản cũ trừ tổng lỗi toàn site nên ~10 lỗi cao đã về 0,
  // sửa bao nhiêu cũng vẫn 0 (A01 báo "0/100" 18/12) → không đo được tiến bộ.
  const perUrl = new Map<string, number>(live.map((x) => [path(x.link), 0]));
  for (const i of issues) perUrl.set(path(i.url), (perUrl.get(path(i.url)) ?? 0) + W[i.level]);
  const pageScores = [...perUrl.values()].map((p) => Math.max(0, 100 - 10 * p));
  const score = pageScores.length ? Math.round(pageScores.reduce((a, b) => a + b, 0) / pageScores.length) : null;
  const count = (l: Level) => issues.filter((i) => i.level === l).length;
  const gscNonBrand = opts.gsc ? opts.gsc.filter((g) => !/kavix|kaviix|kavcl|^\d+$|bmt/i.test(g.query)) : null;
  return {
    score: score ?? "chưa xác định",
    scale_note: "Thang KMC tự đặt: trung bình các URL, mỗi URL 100 − 10 × (8/lỗi cao, 3/lỗi vừa, 1/lỗi thấp), sàn 0. Dùng để so tuần này với tuần trước; không phải điểm của Google.",
    pages_indexable: live.length, pages_total: site.items.length,
    counts: { cao: count("cao"), "vừa": count("vừa"), "thấp": count("thấp") },
    issues: issues.sort((a, b) => W[b.level] - W[a.level]),
    keywords: kw,
    search_console: gscNonBrand
      ? { non_brand_queries: gscNonBrand.length, non_brand_clicks: gscNonBrand.reduce((s, g) => s + g.clicks, 0), top20: gscNonBrand.filter((g) => g.position <= 20).length }
      : "chưa xác định",
  };
}
