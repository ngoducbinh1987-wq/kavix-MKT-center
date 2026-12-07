import { stripAccents } from "@/lib/util";
import { normalizeProvince } from "./provinces";

export const CATEGORIES = {
  dai_ly_vat_tu_dien: "Đại lý vật tư điện",
  dai_ly_pccc: "Đại lý thiết bị PCCC",
  npp_tinh: "Nhà phân phối tỉnh",
  nha_thau_pccc: "Nhà thầu PCCC",
  nha_thau_me: "Nhà thầu M&E",
  nha_thau_bms: "Nhà thầu BMS / ELV",
  nha_thau_dien: "Nhà thầu điện",
  doi_thi_cong: "Đội thi công",
  tu_van_thiet_ke: "Tư vấn thiết kế",
  khac: "Khác",
} as const;
export type Category = keyof typeof CATEGORIES;

const LEGAL_WORDS = [
  "cong ty", "co phan", "trach nhiem huu han", "tnhh", "mot thanh vien", "mtv", "cp", "jsc", "co., ltd", "co ltd", "ltd",
  "thuong mai", "dich vu", "tm", "dv", "tmdv", "xuat nhap khau", "xnk", "san xuat", "sx", "dau tu", "ky thuat", "doanh nghiep tu nhan", "dntn", "chi nhanh",
];

/** Name used for fuzzy duplicate detection: no accents, no legal form words, single spaces. */
export function normalizeName(name: string): string {
  let s = " " + stripAccents(name).replace(/[^a-z0-9& ]/g, " ") + " ";
  for (const w of LEGAL_WORDS.sort((a, b) => b.length - a.length)) s = s.split(" " + w + " ").join(" ");
  return s.replace(/\s+/g, " ").trim();
}

/** Vietnamese tax code: 10 digits, or 10 digits + '-' + 3 digits (branch). Returns null if invalid. */
export function normalizeTaxCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.replace(/\s/g, "");
  const m = s.match(/^(\d{10})(?:-?(\d{3}))?$/);
  if (!m) return null;
  return m[2] ? `${m[1]}-${m[2]}` : m[1];
}

/** Business phone: VN numbers to 0xxxxxxxxx form. Landline (02x) 11 digits, mobile 10 digits. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/[^\d+]/g, "");
  if (d.startsWith("+84")) d = "0" + d.slice(3);
  else if (d.startsWith("84") && d.length >= 11) d = "0" + d.slice(2);
  d = d.replace(/\D/g, "");
  if (!/^0\d{9,10}$/.test(d)) return null;
  return d;
}

const FREE_MAIL = new Set(["gmail.com", "yahoo.com", "yahoo.com.vn", "hotmail.com", "outlook.com", "icloud.com", "live.com", "zing.vn", "facebook.com", "zalo.me"]);

/** Company domain from website or business email. Free-mail / social domains are not company domains. */
export function normalizeDomain(website?: string | null, email?: string | null): string | null {
  const pick = (h: string | null) => {
    if (!h) return null;
    const host = h.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || FREE_MAIL.has(host)) return null;
    return host;
  };
  if (website) {
    try {
      const u = new URL(/^https?:\/\//i.test(website) ? website : "http://" + website);
      const d = pick(u.hostname);
      if (d) return d;
    } catch {
      /* ignore */
    }
  }
  if (email && email.includes("@")) return pick(email.split("@")[1]);
  return null;
}

const CAT_RULES: [Category, RegExp][] = [
  ["npp_tinh", /nha phan phoi|npp\b|tong dai ly/],
  ["dai_ly_pccc", /dai ly.*(pccc|phong chay|bao chay)|thiet bi pccc|thiet bi phong chay/],
  ["nha_thau_pccc", /(thi cong|nha thau|lap dat).*(pccc|phong chay|bao chay)|pccc/],
  ["nha_thau_bms", /\bbms\b|quan ly toa nha|toa nha thong minh|\belv\b|smart building/],
  ["nha_thau_me", /\bm&e\b|\bme\b|co dien|co khi dien|mep\b/],
  ["nha_thau_dien", /nha thau dien|xay lap dien|thi cong dien|lap dat he thong dien/],
  ["dai_ly_vat_tu_dien", /vat tu dien|thiet bi dien|day cap dien|day va cap|cap dien|dien dan dung|dien cong nghiep/],
  ["tu_van_thiet_ke", /tu van thiet ke|thiet ke/],
  ["doi_thi_cong", /thi cong|doi tho|lap dat dien/],
];

export function guessCategory(text: string): Category | null {
  const s = stripAccents(text);
  for (const [c, re] of CAT_RULES) if (re.test(s)) return c;
  return null;
}

export function parseCategory(raw: string | null | undefined): Category | null {
  if (!raw) return null;
  const k = stripAccents(raw).replace(/[^a-z_&]/g, "_");
  if (k in CATEGORIES) return k as Category;
  return guessCategory(raw);
}

export interface RawCompany {
  legal_name: string;
  tax_code?: string | null;
  website?: string | null;
  email?: string | null;
  business_phone?: string | null;
  address?: string | null;
  province?: string | null;
  category?: string | null;
  description?: string | null;
  source_url: string;
  source_name?: string | null;
  captured_at?: string | null;
}

export interface NormalizedCompany {
  legal_name: string;
  normalized_name: string;
  tax_code: string | null;
  domain: string | null;
  business_phone: string | null;
  address: string | null;
  province: string | null;
  category: Category | null;
  description: string | null;
  source_url: string;
  source_name: string | null;
  captured_at: string;
  problems: string[];
}

export function isValidSourceUrl(u: string): boolean {
  try {
    const x = new URL(u);
    return (x.protocol === "https:" || x.protocol === "http:") && x.hostname.includes(".");
  } catch {
    return false;
  }
}

export function normalizeCompany(r: RawCompany): NormalizedCompany {
  const problems: string[] = [];
  const legal = (r.legal_name ?? "").replace(/\s+/g, " ").trim();
  if (legal.length < 3) problems.push("Thiếu tên doanh nghiệp");
  if (!isValidSourceUrl(r.source_url ?? "")) problems.push("Thiếu URL nguồn hợp lệ");
  const tax = normalizeTaxCode(r.tax_code);
  if (r.tax_code && !tax) problems.push("Mã số DN sai định dạng");
  const phone = normalizePhone(r.business_phone);
  if (r.business_phone && !phone) problems.push("Điện thoại DN sai định dạng");
  const province = normalizeProvince(r.province) ?? normalizeProvince(r.address);
  const category = parseCategory(r.category) ?? guessCategory(`${legal} ${r.description ?? ""}`);
  return {
    legal_name: legal,
    normalized_name: normalizeName(legal),
    tax_code: tax,
    domain: normalizeDomain(r.website, r.email),
    business_phone: phone,
    address: r.address?.trim() || null,
    province,
    category,
    description: r.description?.trim() || null,
    source_url: (r.source_url ?? "").trim(),
    source_name: r.source_name?.trim() || null,
    captured_at: r.captured_at && !isNaN(Date.parse(r.captured_at)) ? new Date(r.captured_at).toISOString() : new Date().toISOString(),
    problems,
  };
}

/** Dice coefficient on character bigrams of normalized names (0..1). */
export function nameSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const grams = (s: string) => {
    const m = new Map<string, number>();
    const t = s.replace(/\s/g, "");
    for (let i = 0; i < t.length - 1; i++) m.set(t.slice(i, i + 2), (m.get(t.slice(i, i + 2)) ?? 0) + 1);
    return m;
  };
  const ga = grams(a);
  const gb = grams(b);
  let inter = 0;
  let total = 0;
  for (const [k, v] of ga) {
    inter += Math.min(v, gb.get(k) ?? 0);
    total += v;
  }
  for (const v of gb.values()) total += v;
  return total ? (2 * inter) / total : 0;
}
