/* Tìm kiếm thư viện ảnh bằng câu tiếng Việt tự nhiên (§XI) — tách điều kiện có cấu trúc bằng quy tắc (0 đ, không AI),
   phần còn lại tìm toàn văn không dấu trên media_assets.search_text/title/tags. Không cần vector: thư viện vài trăm–vài nghìn ảnh. */
import type { PoolClient } from "pg";
import { CATEGORIES, CATEGORY_LABEL } from "./types";

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

export interface SearchFilters {
  size?: { cores: number; size: string } | null; sku?: string | null; dark?: boolean | null; unusedDays?: number | null; minScore?: number | null; maxScore?: number | null;
  category?: string | null; status?: string | null; orientation?: "ngang" | "doc" | "vuong" | null; channel?: string | null; byPerformance?: boolean; approvedOnly?: boolean; notApproved?: boolean;
  origin?: string | null; terms: string[];
}

const CAT_WORDS: [RegExp, string][] = [
  [/san pham sang tao|anh quang cao san pham/, "product_creative"], [/anh san pham|san pham goc/, "product"], [/ky thuat|thong so|mat cat|cau tao|infographic/, "technical"],
  [/ung dung|cong trinh|toa nha|du an/, "application"], [/nha may|xuong|day chuyen|san xuat/, "factory"], [/chat luong|thu nghiem|phong thi nghiem|kiem dinh/, "quality"],
  [/thuong hieu|branding/, "branding"], [/giao duc|kien thuc|hoi dap/, "education"], [/ban hang|dai ly|npp|nha phan phoi/, "sales"], [/chien dich|khuyen mai|campaign/, "campaign"],
  [/anh nen|background/, "background"], [/template|mau thiet ke/, "template"],
];
const STOP = new Set(["anh", "hinh", "tim", "cho", "toi", "cac", "nhung", "co", "la", "va", "voi", "cua", "trong", "ngay", "cap", "nen", "chua", "dang", "diem", "gpt", "tren", "duoi", "lon", "hon", "nho", "it", "nhat", "da", "duoc", "theo", "loai", "mien", "kavix", "x", "kho", "khung", "size", "mau", "chon", "nao", "nay"]);

/** Tách điều kiện từ câu. Ví dụ: "ảnh F120 2x1.5 nền tối chưa đăng 30 ngày điểm GPT trên 90", "ảnh nhà máy miền Nam hiệu quả tốt nhất". */
export function parseSearch(q: string): SearchFilters {
  const s = strip(q);
  const f: SearchFilters = { terms: [] };
  const nx = s.match(/(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)/);
  if (nx) f.size = { cores: Number(nx[1]), size: nx[2].replace(/[.,]/, "") };
  const code = q.toUpperCase().match(/[A-Z0-9]{2,6}-KV[A-Z0-9]+/);
  if (code) f.sku = code[0];
  if (/nen (toi|den|dark)/.test(s)) f.dark = true; else if (/nen (sang|trang)/.test(s)) f.dark = false;
  const un = s.match(/chua (dang|dung|su dung)[^\d]*(\d+)\s*ngay/) ?? s.match(/(\d+)\s*ngay (chua|khong) (dang|dung)/);
  if (un) f.unusedDays = Number(un[2] ?? un[1]); else if (/chua (dang|dung|su dung)/.test(s)) f.unusedDays = 36500;
  const sc = s.match(/diem[^\d]*(tren|lon hon|>=|>|tu)\s*(\d{2})/) ?? s.match(/(?:gpt|diem)\s*(\d{2})\s*\+/);
  if (sc) f.minScore = Number(sc[2] ?? sc[1]) + (sc[1] === "tren" || sc[1] === "lon hon" || sc[1] === ">" ? 1 : 0);
  const lo = s.match(/diem[^\d]*(duoi|nho hon|<)\s*(\d{2})/);
  if (lo) f.maxScore = Number(lo[2]) - 1;
  for (const [re, cat] of CAT_WORDS) if (re.test(s)) { f.category = cat; break; }
  if (/chua (duoc )?duyet/.test(s)) f.notApproved = true;
  else if (/da duyet|duoc duyet|approved/.test(s)) f.status = "approved";
  else if (/can sua|revision/.test(s)) f.status = "revision_required";
  else if (/cho gpt|chua kiem/.test(s)) f.status = "pending_gpt_review";
  else if (/can nguoi|human/.test(s)) f.status = "human_review_required";
  else if (/bi loai|tu choi|rejected/.test(s)) f.status = "rejected";
  if (/\bngang\b|1200x628|1920x1080|16:9/.test(s)) f.orientation = "ngang"; else if (/\bdoc\b|story|4:5|9:16|1080x1350|1080x1920/.test(s)) f.orientation = "doc"; else if (/vuong|1:1|1080x1080/.test(s)) f.orientation = "vuong";
  if (/facebook|fanpage/.test(s)) f.channel = "facebook"; else if (/zalo/.test(s)) f.channel = "zalo"; else if (/website/.test(s)) f.channel = "website";
  if (/hieu qua (tot|cao)|nhieu lead|chuyen doi (tot|cao)|tot nhat/.test(s)) f.byPerformance = true;
  if (/\bthat\b(?! bai)|chup that/.test(s)) f.origin = "real_photo"; else if (/\bai\b|mo phong|minh hoa/.test(s)) f.origin = "ai_simulated";
  // Từ còn lại (vd: "mien nam", "bms", "f120") → tìm toàn văn.
  const rest = s.replace(/(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)/g, " ").replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d+$/.test(w));
  const used = new Set(["toi", "sang", "trang", "den", "dang", "dung", "su", "tren", "duoi", "duyet", "ngang", "doc", "vuong", "facebook", "fanpage", "zalo", "website", "hieu", "qua", "tot", "lead", "nhieu", "that", "chup", "ai", "minh", "hoa", "phong", "mo", "sua", "loai", "tu", "choi", "kiem", "nguoi", "story"]);
  const catWords = new Set(CAT_WORDS.flatMap(([re]) => re.source.split(/[|() ]/)).filter(Boolean));
  f.terms = [...new Set(rest.filter((w) => !used.has(w) && !catWords.has(w)))].slice(0, 6);
  if (/\bmien nam\b/.test(s)) f.terms = [...new Set([...f.terms.filter((t) => t !== "nam"), "mien nam"])];
  if (/\bmien bac\b/.test(s)) f.terms = [...new Set([...f.terms.filter((t) => t !== "bac"), "mien bac"])];
  return f;
}

export function describeFilters(f: SearchFilters): string[] {
  const out: string[] = [];
  if (f.sku) out.push(`Mã ${f.sku}`);
  if (f.size) out.push(`${f.size.cores} lõi × ${f.size.size.length > 1 ? f.size.size[0] + "," + f.size.size.slice(1) : f.size.size} mm²`);
  if (f.dark !== undefined && f.dark !== null) out.push(f.dark ? "Nền tối" : "Nền sáng");
  if (f.unusedDays) out.push(f.unusedDays > 10000 ? "Chưa dùng" : `Chưa dùng ≥ ${f.unusedDays} ngày`);
  if (f.minScore) out.push(`Điểm GPT ≥ ${f.minScore}`);
  if (f.maxScore) out.push(`Điểm GPT ≤ ${f.maxScore}`);
  if (f.category) out.push(CATEGORY_LABEL[f.category as (typeof CATEGORIES)[number]] ?? f.category);
  if (f.status) out.push(`Trạng thái ${f.status}`);
  if (f.notApproved) out.push("Chưa duyệt");
  if (f.orientation) out.push(`Khung ${f.orientation}`);
  if (f.channel) out.push(`Kênh ${f.channel}`);
  if (f.origin) out.push(f.origin === "real_photo" ? "Ảnh thật" : "Ảnh AI mô phỏng");
  if (f.byPerformance) out.push("Sắp theo hiệu quả");
  if (f.terms.length) out.push(`Từ khóa: ${f.terms.join(", ")}`);
  return out;
}

export interface LibraryRow { id: string; title: string; kind: string; category: string | null; origin: string | null; review_status: string; gpt_score: number | null; approved: boolean; width: number | null; height: number | null; product_codes: string[]; usage_count: number; last_used_at: string | null; created_at: string; source: string; creative_doc_id: string | null; template_id: string | null; style_id: string | null; performance: Record<string, unknown> }

export async function searchLibrary(c: PoolClient, f: SearchFilters, limit = 60): Promise<LibraryRow[]> {
  const w: string[] = ["kind = 'image'", "status <> 'archived'"], p: unknown[] = [];
  const add = (sql: string, v: unknown) => { p.push(v); w.push(sql.replace("$?", `$${p.length}`)); };
  if (f.sku) add("$? = any(product_codes)", f.sku);
  if (f.size) { add("exists (select 1 from unnest(product_codes) pc where pc like $?)", `%KV${f.size.size}%`); }
  if (f.dark === true) w.push("(search_text like '%nen toi%' or style_id in ('premium-industrial','dark-premium','technical-blueprint'))");
  if (f.dark === false) w.push("(search_text like '%nen sang%' or style_id in ('minimal-corporate','clean-technology','technical-education'))");
  if (f.unusedDays) add("(last_used_at is null or last_used_at < now() - make_interval(days => $?))", Math.min(36500, f.unusedDays));
  if (f.minScore) add("gpt_score >= $?", f.minScore);
  if (f.maxScore) add("gpt_score <= $?", f.maxScore);
  if (f.category) add("category = $?", f.category);
  if (f.status === "approved") w.push("(review_status = 'approved' or (approved and source not in ('creative','ai')))");
  else if (f.status) add("review_status = $?", f.status);
  if (f.approvedOnly) w.push("approved");
  if (f.notApproved) w.push("not approved");
  if (f.origin) add("origin = $?", f.origin);
  if (f.orientation === "ngang") w.push("width >= height * 1.3"); else if (f.orientation === "doc") w.push("height >= width * 1.2"); else if (f.orientation === "vuong") w.push("width between height * 0.85 and height * 1.15");
  if (f.channel) add("exists (select 1 from kmc.creative_asset_links l where l.asset_id = media_assets.id and l.channel = $?)", f.channel);
  for (const t of f.terms) add("(coalesce(search_text,'') || ' ' || lower(title) || ' ' || array_to_string(tags,' ') || ' ' || array_to_string(product_codes,' ')) ilike $?", `%${t}%`);
  p.push(limit);
  const order = f.byPerformance ? "coalesce((performance->>'leads')::numeric,0) desc, coalesce((performance->>'ctr')::numeric,0) desc, gpt_score desc nulls last" : "created_at desc";
  return (await c.query(
    `select id, title, kind, category, origin, review_status, gpt_score, approved, width, height, product_codes, usage_count, last_used_at, created_at, source, creative_doc_id, template_id, style_id, performance
       from kmc.media_assets where ${w.join(" and ")} order by ${order} limit $${p.length}`, p)).rows;
}
