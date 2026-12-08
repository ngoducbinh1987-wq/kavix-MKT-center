import { stripAccents } from "@/lib/util";

/** 34 provincial-level units in effect from 01/07/2025 (Nghị quyết 202/2025/QH15: 28 tỉnh + 6 thành phố).
 *  OLD_TO_NEW maps pre-merger names (still common in addresses / directories) to the current unit. */
export const PROVINCES = [
  "Hà Nội", "Huế", "Hải Phòng", "Đà Nẵng", "TP Hồ Chí Minh", "Cần Thơ",
  "Lai Châu", "Điện Biên", "Sơn La", "Lạng Sơn", "Quảng Ninh", "Thanh Hóa", "Nghệ An", "Hà Tĩnh", "Cao Bằng",
  "Tuyên Quang", "Lào Cai", "Thái Nguyên", "Phú Thọ", "Bắc Ninh", "Hưng Yên", "Ninh Bình", "Quảng Trị", "Quảng Ngãi",
  "Gia Lai", "Khánh Hòa", "Lâm Đồng", "Đắk Lắk", "Đồng Nai", "Tây Ninh", "Vĩnh Long", "Đồng Tháp", "Cà Mau", "An Giang",
] as const;

const OLD_TO_NEW: Record<string, string> = {
  "Hà Giang": "Tuyên Quang", "Yên Bái": "Lào Cai", "Bắc Kạn": "Thái Nguyên", "Vĩnh Phúc": "Phú Thọ", "Hòa Bình": "Phú Thọ",
  "Bắc Giang": "Bắc Ninh", "Thái Bình": "Hưng Yên", "Hải Dương": "Hải Phòng", "Hà Nam": "Ninh Bình", "Nam Định": "Ninh Bình",
  "Quảng Bình": "Quảng Trị", "Quảng Nam": "Đà Nẵng", "Kon Tum": "Quảng Ngãi", "Bình Định": "Gia Lai", "Ninh Thuận": "Khánh Hòa",
  "Đắk Nông": "Lâm Đồng", "Bình Thuận": "Lâm Đồng", "Phú Yên": "Đắk Lắk", "Bình Dương": "TP Hồ Chí Minh", "Bà Rịa - Vũng Tàu": "TP Hồ Chí Minh",
  "Bà Rịa Vũng Tàu": "TP Hồ Chí Minh", "Vũng Tàu": "TP Hồ Chí Minh", "Bình Phước": "Đồng Nai", "Long An": "Tây Ninh", "Sóc Trăng": "Cần Thơ",
  "Hậu Giang": "Cần Thơ", "Bến Tre": "Vĩnh Long", "Trà Vinh": "Vĩnh Long", "Tiền Giang": "Đồng Tháp", "Bạc Liêu": "Cà Mau",
  "Kiên Giang": "An Giang", "Thừa Thiên Huế": "Huế", "Thừa Thiên - Huế": "Huế", "Hồ Chí Minh": "TP Hồ Chí Minh", "TP.HCM": "TP Hồ Chí Minh",
  "TPHCM": "TP Hồ Chí Minh", "Sài Gòn": "TP Hồ Chí Minh", "HCM": "TP Hồ Chí Minh", "Thành phố Hồ Chí Minh": "TP Hồ Chí Minh",
};

const key = (s: string) => stripAccents(s).replace(/^(tinh|thanh pho|tp\.?)\s+/, "").replace(/[^a-z0-9]/g, "");
const INDEX = new Map<string, string>();
for (const p of PROVINCES) INDEX.set(key(p), p);
for (const [o, n] of Object.entries(OLD_TO_NEW)) INDEX.set(key(o), n);

/** Các tỉnh (tên hiện hành) được nêu trong một đoạn chữ, kể cả tên cũ trước sáp nhập; host kiểu baobacninh.vn cũng tính. */
export function provincesIn(text: string, host = ""): string[] {
  const t = ` ${stripAccents(text).toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const h = host.toLowerCase().replace(/[^a-z0-9]/g, "");
  const out = new Set<string>();
  for (const [name, now] of [...PROVINCES.map((p) => [p, p] as const), ...Object.entries(OLD_TO_NEW)]) {
    const n = stripAccents(name).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (t.includes(` ${n} `) || (n.length >= 6 && h.includes(n.replace(/ /g, "")))) out.add(now);
  }
  return [...out];
}

/** Returns the current province name or null when it cannot be recognised (never guessed). */
export function normalizeProvince(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const k = key(raw.trim());
  if (INDEX.has(k)) return INDEX.get(k)!;
  // address string: look for any known name inside (longest first to avoid partial matches)
  const flat = stripAccents(raw).replace(/[^a-z0-9]/g, "");
  const hits = [...INDEX.keys()].filter((x) => x.length >= 5 && flat.includes(x)).sort((a, b) => b.length - a.length);
  return hits.length ? INDEX.get(hits[0])! : null;
}
