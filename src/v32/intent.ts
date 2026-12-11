/* KMC V3.2 — nhận diện mảng việc trong yêu cầu CEO (bằng luật, không gọi AI).
   Không dùng để chọn workflow nữa (việc đó do A01 lập kế hoạch bằng AI). Dùng để:
   1) kiểm tra kế hoạch có khớp mục tiêu không (lỗi 11/12: duyệt Google Ads → mở bài SEO);
   2) lập kế hoạch dự phòng khi AI không gọi được. */
import { stripAccents } from "@/lib/util";
import type { Domain } from "./registry";

const RULES: [Domain, RegExp][] = [
  ["google_ads", /(google ads|quang cao google|ads google|adwords|chien dich google|tu khoa (quang cao|tra phi)|quang cao tim kiem|search ads|ppc)/],
  ["meta_ads", /(facebook ads|quang cao facebook|quang cao fb|fb ads|meta ads|quang cao meta|lead ads|chay quang cao (tren )?(fb|facebook)|quang cao tin nhan)/],
  ["seo_content", /(\bseo\b|bai viet|viet bai|bai seo|noi dung web|landing|tin tuc|tin noi bo|bai ky thuat|search console|thu hang|luu luong (web|truy cap)|truy cap website)/],
  ["social", /(dang bai (facebook|fb|fanpage)|bai (facebook|fb)|fanpage|zalo oa|tiktok|youtube|mang xa hoi|video ngan)/],
  ["dealer", /(dai ly|nha phan phoi|\bnpp\b|nha thau|he thong phan phoi|kenh phan phoi)/],
  ["market", /(thi truong|doi thu|goi thau|du an moi|nghien cuu|giam gia|canh tranh)/],
  ["technical", /(ky thuat|thong so|datasheet|ho so (ky thuat|nang luc|trinh duyet|nghiem thu)|tieu chuan|chung nhan|phieu thu|\bco\/?cq\b|sut ap|tiet dien)/],
  ["sales", /(\bsales\b|ban hang|chot don|bao gia|lead|khach hang|\bcrm\b|co hoi|doanh thu|7\.?499|ho so khach)/],
  ["reporting", /(bao cao (ngay|tuan|thang|ket qua|so lieu|hieu qua)|\bkpi\b|thong ke|so lieu|lam duoc gi|da lam gi)/],
  ["strategy", /(chien luoc|ke hoach (marketing|tang truong|90 ngay|thang|quy|tuan)|lo trinh|dinh huong|90 ngay|phuong an marketing|ngan sach (marketing|bi cat|giam))/],
  ["design", /(catalog|catalogue|to gap|brochure|slide|banner|poster|thiet ke|video quang cao|ho so nang luc)/],
  ["ops", /(ket qa|bi ket|bi chan|loi|chay lai|go (bai|viec)|sua (bai|loi)|khong chay|tre han|qua han)/],
];

/** "chạy quảng cáo" không nói kênh → cả hai kênh quảng cáo. */
const ADS_GENERIC = /(quang cao|\bads\b|chien dich|ngan sach quang cao)/;

export function detectDomains(text: string): Domain[] {
  const s = stripAccents(text);
  const out = new Set<Domain>();
  for (const [d, re] of RULES) if (re.test(s)) out.add(d);
  if (ADS_GENERIC.test(s) && !out.has("google_ads") && !out.has("meta_ads")) { out.add("google_ads"); out.add("meta_ads"); }
  // "Google" đi với quảng cáo/ngân sách/chiến dịch là quảng cáo, không phải SEO.
  if (out.has("google_ads") && out.has("seo_content") && !/(\bseo\b|bai viet|viet bai|bai seo)/.test(s)) out.delete("seo_content");
  return [...out];
}

/** Mảng hỗ trợ được phép đi kèm mảng chính (đọc số, giao Sales, ghi nhớ, gỡ việc kẹt, giao người). */
const SUPPORT: Domain[] = ["reporting", "memory", "ops", "sales"];

/** Một bước có hợp mục tiêu không. Không nhận diện được mảng nào (yêu cầu mở) → mọi năng lực đều hợp. */
export function stepAligned(requestDomains: Domain[], stepDomains: Domain[]): boolean {
  if (!requestDomains.length) return true;
  if (stepDomains.some((d) => requestDomains.includes(d) || SUPPORT.includes(d))) return true;
  // Yêu cầu chiến lược / thị trường cho phép mọi kênh thực thi.
  if (requestDomains.includes("strategy")) return true;
  if (requestDomains.includes("market") && stepDomains.some((d) => ["dealer", "market"].includes(d))) return true;
  return false;
}

/** Câu hỏi thuần (hỏi tình hình, xin ý kiến) — trả lời bằng số liệu, không nhất thiết lập việc. */
export function isQuestion(text: string): boolean {
  const s = stripAccents(text).trim();
  return /\?$/.test(s) || /^(tai sao|vi sao|the nao|nhu the nao|bao nhieu|co nen|nen|lam sao|da\b|chua\b)/.test(s) || /(khong\?|chua\?|the nao\??$|ra sao\??$)/.test(s);
}

/** Độ phức tạp để chọn model: 0 đơn giản → 3 chiến lược/quyết định lớn. */
export function complexity(text: string, domains: Domain[]): 0 | 1 | 2 | 3 {
  const s = stripAccents(text);
  if (/(chien luoc|90 ngay|ke hoach (phat trien|tang truong|thi truong)|cat giam|ngan sach (marketing|bi)|doi thu giam gia|quyet dinh|phan bien|tai co cau|danh gia (lai )?(nang luc|hieu qua))/.test(s)) return 3;
  if (domains.length >= 3 || /(phuong an|toi uu|vi sao|tai sao|khong (ra|co) (khach|don|lead)|tieu tien|hieu qua)/.test(s) || s.length > 400) return 2;
  if (domains.length >= 1) return 1;
  return 0;
}
