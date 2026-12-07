import { stripAccents } from "@/lib/util";
import type { Category, NormalizedCompany } from "./normalize";

/** Prospect fit v1 (spec "Chấm điểm đại lý và lead"): 0–100 = category 0–30 + region 0–25 + business evidence 0–25 + verifiability 0–20.
 *  Fit score, not purchase probability. Missing data => 0 for that part + needs_verification (never guessed). */
export const SCORING_RULE_VERSION = "fit-v1.1-2026-12-07";

const CATEGORY_POINTS: Record<Category, number> = {
  dai_ly_pccc: 30, npp_tinh: 30, dai_ly_vat_tu_dien: 27, nha_thau_pccc: 24, nha_thau_me: 20, nha_thau_bms: 22, nha_thau_dien: 18, tu_van_thiet_ke: 12, doi_thi_cong: 12, khac: 0,
};

const EVIDENCE_GROUPS: [string, RegExp][] = [
  ["PCCC / báo cháy", /pccc|phong chay|chua chay|bao chay|chong chay/],
  ["Dây cáp điện", /day cap|cap dien|day dien|cap tin hieu|cap dieu khien/],
  ["Vật tư / thiết bị điện", /vat tu dien|thiet bi dien|dien cong nghiep|dien dan dung|tu dien|chong set/],
  ["BMS / cáp điều khiển / tự động hóa", /\bbms\b|quan ly toa nha|dieu khien|tu dong hoa|dien nhe|\belv\b/],
  ["M&E / cơ điện", /\bm&e\b|co dien|\bmep\b|he thong dien/],
  ["Phân phối / bán sỉ", /phan phoi|dai ly|ban si|kho hang/],
];

export interface ScoreTargets {
  primary: string[];   // target provinces => 25
  secondary: string[]; // => 15
}

export interface ScorePart {
  part: string;
  points: number;
  max: number;
  reason: string;
}

export interface FitScore {
  score: number;
  tier: "A" | "B" | "C";
  parts: ScorePart[];
  needs_verification: boolean;
  missing: string[];
  rule_version: string;
}

export function scoreCompany(c: Pick<NormalizedCompany, "category" | "province" | "description" | "legal_name" | "tax_code" | "domain" | "business_phone" | "address">, evidenceFacts: string[], targets: ScoreTargets): FitScore {
  const parts: ScorePart[] = [];
  const missing: string[] = [];

  if (c.category) parts.push({ part: "Ngành hàng", points: CATEGORY_POINTS[c.category], max: 30, reason: `Nhóm: ${c.category}` });
  else { parts.push({ part: "Ngành hàng", points: 0, max: 30, reason: "Chưa xác định nhóm khách" }); missing.push("Nhóm khách"); }

  if (!c.province) { parts.push({ part: "Khu vực", points: 0, max: 25, reason: "Chưa xác định tỉnh/thành" }); missing.push("Tỉnh/thành"); }
  else if (targets.primary.includes(c.province)) parts.push({ part: "Khu vực", points: 25, max: 25, reason: `${c.province}: khu vực mục tiêu chính` });
  else if (targets.secondary.includes(c.province)) parts.push({ part: "Khu vực", points: 15, max: 25, reason: `${c.province}: khu vực mục tiêu phụ` });
  else parts.push({ part: "Khu vực", points: 5, max: 25, reason: `${c.province}: ngoài khu vực mục tiêu` });

  const text = stripAccents([c.legal_name, c.description ?? "", ...evidenceFacts].join(" "));
  const hits = EVIDENCE_GROUPS.filter(([, re]) => re.test(text)).map(([g]) => g);
  if (!evidenceFacts.length) { parts.push({ part: "Bằng chứng kinh doanh", points: 0, max: 25, reason: "Chưa có dữ kiện từ nguồn" }); missing.push("Dữ kiện kinh doanh từ nguồn"); }
  else parts.push({ part: "Bằng chứng kinh doanh", points: hits.length ? Math.min(25, 10 + 5 * (hits.length - 1)) : 0, max: 25, reason: hits.length ? `Có dấu hiệu: ${hits.join(", ")}` : "Nguồn không cho thấy kinh doanh vật tư/PCCC/M&E" });

  let v = 0;
  const vr: string[] = [];
  if (c.tax_code) { v += 8; vr.push("mã số DN"); } else missing.push("Mã số DN");
  if (c.domain) { v += 5; vr.push("tên miền DN"); }
  if (c.business_phone) { v += 4; vr.push("điện thoại DN"); }
  if (c.address) { v += 3; vr.push("địa chỉ"); }
  parts.push({ part: "Khả năng xác minh", points: v, max: 20, reason: vr.length ? `Có: ${vr.join(", ")}` : "Không có thông tin xác minh" });

  const score = parts.reduce((s, p) => s + p.points, 0);
  return {
    score,
    tier: score >= 75 ? "A" : score >= 50 ? "B" : "C",
    parts,
    needs_verification: missing.length > 0,
    missing,
    rule_version: SCORING_RULE_VERSION,
  };
}
