/* CRM 2.0 — rule engine, không gọi AI.
   - productFit: sản phẩm KAVIX phù hợp theo nhóm khách + nhu cầu.
   - scoreLead: điểm 0–100 có giải thích từng phần (lead-v1).
   - nextActionFor / companyNextAction: hành động tiếp theo cho NGƯỜI (Sales). Hệ thống không tự liên hệ khách. */
import { stripAccents, sha256 } from "@/lib/util";

export const LEAD_RULE_VERSION = "lead-v1-2026-12-07";

export const PRODUCT_LINES = {
  F120: "Cáp tín hiệu chống cháy KAVIX F120",
  CTRL: "Cáp điều khiển KAVIX CTRL",
  HOMESAFE: "Dây điện dân dụng KAVIX HOMESAFE",
} as const;
export type ProductLine = keyof typeof PRODUCT_LINES;

const FIT_BY_CATEGORY: Record<string, ProductLine[]> = {
  dai_ly_pccc: ["F120"],
  nha_thau_pccc: ["F120"],
  nha_thau_bms: ["CTRL", "F120"],
  nha_thau_me: ["CTRL", "F120", "HOMESAFE"],
  nha_thau_dien: ["HOMESAFE", "CTRL"],
  dai_ly_vat_tu_dien: ["HOMESAFE", "CTRL", "F120"],
  npp_tinh: ["F120", "CTRL", "HOMESAFE"],
  tu_van_thiet_ke: ["F120", "CTRL"],
  doi_thi_cong: ["HOMESAFE"],
  khac: [],
};
const FIT_BY_TEXT: [ProductLine, RegExp][] = [
  ["F120", /pccc|bao chay|chong chay|phong chay|f120|chua chay|60331/],
  ["CTRL", /\bbms\b|dieu khien|tin hieu|chong nhieu|tu dong hoa|ctrl|plc|\belv\b/],
  ["HOMESAFE", /dan dung|nha o|can ho|nha pho|homesafe|day dien/],
];

export function productFit(category: string | null | undefined, text: string | null | undefined): ProductLine[] {
  const out = new Set<ProductLine>(FIT_BY_CATEGORY[category ?? ""] ?? []);
  const s = stripAccents(text ?? "");
  for (const [p, re] of FIT_BY_TEXT) if (re.test(s)) out.add(p);
  return (Object.keys(PRODUCT_LINES) as ProductLine[]).filter((p) => out.has(p));
}

export interface LeadInput {
  lead_type: string;
  stage: string;
  province: string | null;
  need: string | null;
  product_interest: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  company_name?: string | null;
  company_fit?: number | null;      // companies.fit_score 0–100
  company_category?: string | null;
  last_activity_at?: Date | string | null;
}
export interface ScorePart { part: string; points: number; max: number; reason: string }
export interface LeadScore { score: number; band: "nóng" | "ấm" | "lạnh"; parts: ScorePart[]; product_fit: ProductLine[]; input_hash: string; rule_version: string }

const INTENT: Record<string, number> = { rfq: 30, project: 25, dealer_application: 25, manual: 15, contact: 10 };
const STAGE_BONUS: Record<string, number> = { rfq: 8, quoted: 10, sample: 15, negotiating: 20 };

export function scoreLead(l: LeadInput, targets: string[], now = new Date()): LeadScore {
  const parts: ScorePart[] = [];
  const intent = Math.min(40, (INTENT[l.lead_type] ?? 10) + (STAGE_BONUS[l.stage] ?? 0));
  parts.push({ part: "Ý định mua", points: intent, max: 40, reason: `Loại ${l.lead_type}${STAGE_BONUS[l.stage] ? `, đang ở bước ${l.stage}` : ""}` });

  const text = [l.need, l.product_interest].filter(Boolean).join(" ");
  const fitProducts = productFit(l.company_category, text);
  let fit: number;
  let fitReason: string;
  if (l.company_fit != null) { fit = Math.round(l.company_fit * 0.25); fitReason = `Điểm doanh nghiệp ${l.company_fit}/100`; }
  else {
    fit = (l.province && targets.includes(l.province) ? 15 : l.province ? 5 : 0) + (fitProducts.length ? 10 : 0);
    fitReason = `${l.province ? (targets.includes(l.province) ? "Tỉnh mục tiêu" : "Ngoài tỉnh mục tiêu") : "Chưa rõ tỉnh"}${fitProducts.length ? ", nhu cầu khớp sản phẩm" : ""}`;
  }
  parts.push({ part: "Phù hợp", points: Math.min(25, fit), max: 25, reason: fitReason });

  const comp = (l.contact_phone ? 8 : 0) + (l.contact_email ? 4 : 0) + (l.company_name ? 4 : 0) + ((l.need ?? "").trim().length >= 15 ? 4 : 0);
  parts.push({ part: "Đủ thông tin liên hệ", points: comp, max: 20, reason: [l.contact_phone && "SĐT", l.contact_email && "email", l.company_name && "tên công ty", (l.need ?? "").trim().length >= 15 && "nhu cầu rõ"].filter(Boolean).join(", ") || "Thiếu thông tin" });

  const last = l.last_activity_at ? new Date(l.last_activity_at).getTime() : null;
  const days = last === null ? null : (now.getTime() - last) / 86_400_000;
  const rec = days === null ? 0 : days <= 3 ? 15 : days <= 14 ? 8 : days <= 30 ? 3 : 0;
  parts.push({ part: "Mới tương tác", points: rec, max: 15, reason: days === null ? "Chưa có tương tác" : `${Math.floor(days)} ngày trước` });

  const score = Math.max(0, Math.min(100, parts.reduce((s, p) => s + p.points, 0)));
  const input_hash = sha256(JSON.stringify([l.lead_type, l.stage, l.province, l.need, l.product_interest, !!l.contact_phone, !!l.contact_email, l.company_name, l.company_fit, l.company_category, rec, LEAD_RULE_VERSION])).slice(0, 16);
  return { score, band: score >= 70 ? "nóng" : score >= 45 ? "ấm" : "lạnh", parts, product_fit: fitProducts, input_hash, rule_version: LEAD_RULE_VERSION };
}

export interface NextAction { action: string; dueHours: number }

/** Bước tiếp theo theo giai đoạn. null = không còn việc (won/lost/opted_out). Mọi liên hệ là do người làm. */
export function nextActionFor(stage: string, products: ProductLine[], hasPhone: boolean): NextAction | null {
  const p = products.length ? products.join(", ") : "sản phẩm phù hợp";
  switch (stage) {
    case "new": return { action: hasPhone ? `Gọi xác minh nhu cầu (${p})` : "Bổ sung số điện thoại / email để liên hệ", dueHours: 4 };
    case "qualifying": return { action: `Chốt nhu cầu, số lượng, công trình (${p})`, dueHours: 24 };
    case "qualified": case "assigned": return { action: `Lập và gửi báo giá ${p}`, dueHours: 48 };
    case "rfq": return { action: `Lập báo giá ${p} theo yêu cầu khách (giá theo bảng đã duyệt)`, dueHours: 24 };
    case "quoted": return { action: "Gọi theo dõi báo giá, hỏi phản hồi về giá", dueHours: 72 };
    case "sample": return { action: "Hỏi phản hồi mẫu (chất lượng, đóng gói, giá)", dueHours: 168 };
    case "negotiating": return { action: "Chốt điều kiện và đơn hàng", dueHours: 120 };
    default: return null;
  }
}

/** Doanh nghiệp tiềm năng (chưa là lead): hành động cho Sales. */
export function companyNextAction(c: { tier: string | null; needs_verification: boolean; outreach_approved: boolean; has_lead: boolean }, products: ProductLine[]): NextAction | null {
  if (c.has_lead) return null;
  if (c.needs_verification) return { action: "Xác minh thông tin doanh nghiệp (mã số thuế, địa chỉ, SĐT công ty)", dueHours: 72 };
  if (c.tier === "C") return { action: "Theo dõi; chưa ưu tiên liên hệ", dueHours: 24 * 30 };
  const p = products.length ? products.join(", ") : "dòng KAVIX phù hợp";
  if (!c.outreach_approved) return { action: `Duyệt cho phép liên hệ giới thiệu ${p}`, dueHours: c.tier === "A" ? 48 : 120 };
  return { action: `Gọi giới thiệu ${p}, hỏi nhu cầu và đối thủ đang dùng`, dueHours: c.tier === "A" ? 48 : 120 };
}
