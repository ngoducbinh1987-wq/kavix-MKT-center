/* CRM 2.0 — rule engine, không gọi AI.
   - productFit: sản phẩm KAVIX phù hợp theo nhóm khách + nhu cầu.
   - scoreLead: điểm 0–100 có giải thích từng phần (lead-v1).
   - nextActionFor / companyNextAction: hành động tiếp theo cho NGƯỜI (Sales). Hệ thống không tự liên hệ khách. */
import { stripAccents, sha256 } from "@/lib/util";

export const LEAD_RULE_VERSION = "lead-v2-2026-12-15";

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
  // CRM 15/12/2026 (lead-v2): dữ liệu hồ sơ + tương tác thật. Thiếu = không cộng điểm, ghi vào "missing" (không đoán).
  segment?: string | null;
  potential?: string | null;          // đánh giá của Sales: cao | trung_binh | thap
  contact_title?: string | null;
  project_name?: string | null;
  qty_estimate?: string | null;
  need_by?: string | null;
  expected_value_vnd?: number | string | null;
  last_customer_at?: Date | string | null;   // lần gần nhất KHÁCH nhắn/gửi yêu cầu (mọi kênh)
  inbound_count?: number | null;              // số tin khách nhắn (Messenger + Zalo)
  zalo_connected?: boolean | null;
  care_touches?: number | null;               // số lần chăm sóc liên tiếp khách chưa phản hồi
  orders?: number | null;                     // số đơn đã xác nhận
  opted_out?: boolean | null;
}
export interface ScorePart { part: string; points: number; max: number; reason: string }
export type Grade = "A" | "B" | "C";
export interface LeadScore { score: number; band: "nóng" | "ấm" | "lạnh"; grade: Grade; parts: ScorePart[]; missing: string[]; product_fit: ProductLine[]; input_hash: string; rule_version: string }

/** Xếp hạng theo điểm: A ≥ 70 ưu tiên, B 45–69 tiềm năng, C < 45 theo dõi. */
export const GRADE_VI: Record<Grade, string> = { A: "A · Ưu tiên", B: "B · Tiềm năng", C: "C · Theo dõi" };
export const gradeOf = (score: number | null | undefined): Grade | null => (score == null ? null : score >= 70 ? "A" : score >= 45 ? "B" : "C");

const INTENT: Record<string, number> = { rfq: 28, sample_request: 28, project: 24, dealer_application: 22, manual: 14, contact: 8 };
const STAGE_BONUS: Record<string, number> = { rfq: 2, quoted: 6, sample: 8, negotiating: 10, won: 10 };
/** Loại khách: nhóm mua cáp tín hiệu chống cháy trực tiếp cho công trình được ưu tiên. */
const SEGMENT_PTS: Record<string, number> = { nha_thau_pccc: 7, tu_van: 6, chu_dau_tu: 6, nha_thau_me: 5, nha_thau: 5, npp: 5, dai_ly: 5, khac: 1 };
const TYPE_VI: Record<string, string> = { rfq: "yêu cầu báo giá", sample_request: "xin mẫu", project: "dự án", dealer_application: "đăng ký đại lý", manual: "Sales nhập", contact: "liên hệ / nhắn tin" };
const STAGE_VI: Record<string, string> = { rfq: "yêu cầu báo giá", quoted: "đã báo giá", sample: "đã gửi mẫu", negotiating: "đàm phán", won: "đã chốt" };
const SEG_VI: Record<string, string> = { nha_thau_pccc: "nhà thầu PCCC", nha_thau_me: "nhà thầu M&E", nha_thau: "nhà thầu", tu_van: "tư vấn thiết kế", chu_dau_tu: "chủ đầu tư", dai_ly: "đại lý", npp: "nhà phân phối", khac: "khác" };
const QTY_IN_TEXT = /\d[\d.,]*\s*(m|met|mét|km|cuon|cuộn)\b/i;
const days = (v: Date | string | null | undefined, now: Date) => (v ? (now.getTime() - new Date(v).getTime()) / 86_400_000 : null);

/** Điểm khách 0–100, giải thích từng phần (lead-v2). Không gọi AI. 5 nhóm: nhu cầu mua 35 · phù hợp 25 · tương tác 25 ·
 *  thông tin liên hệ 15 · đánh giá Sales (±8). Giới hạn: khách từ chối liên hệ ≤ 10, đã thua ≤ 15, im lặng sau nhiều lần chăm sóc −10. */
export function scoreLead(l: LeadInput, targets: string[], now = new Date()): LeadScore {
  const parts: ScorePart[] = [];
  const missing: string[] = [];
  const text = [l.need, l.product_interest].filter(Boolean).join(" ");

  // 1. Nhu cầu mua (35)
  const det: string[] = [];
  let need = (INTENT[l.lead_type] ?? 8) + (STAGE_BONUS[l.stage] ?? 0);
  if (l.project_name) { need += 3; det.push("có dự án"); } else missing.push("dự án");
  if (l.qty_estimate || QTY_IN_TEXT.test(text)) { need += 3; det.push("có số lượng"); } else missing.push("số lượng");
  if (l.need_by) { need += 2; det.push("có thời điểm cần hàng"); }
  if (Number(l.expected_value_vnd ?? 0) > 0) { need += 3; det.push("có giá trị dự kiến"); } else missing.push("giá trị dự kiến");
  if ((l.orders ?? 0) > 0) { need += 5; det.push(`${l.orders} đơn đã xác nhận`); }
  parts.push({ part: "Nhu cầu mua", points: Math.min(35, need), max: 35,
    reason: [`Nguồn: ${TYPE_VI[l.lead_type] ?? l.lead_type}`, STAGE_BONUS[l.stage] ? `giai đoạn ${STAGE_VI[l.stage]}` : "", ...det].filter(Boolean).join(", ") });

  // 2. Phù hợp (25): sản phẩm + tỉnh + loại khách
  const fitProducts = productFit(l.company_category, text);
  const pProd = fitProducts.includes("F120") ? 10 : fitProducts.length ? 6 : 0;
  const pProv = l.province ? (targets.includes(l.province) ? 8 : 3) : 0;
  const pSeg = l.segment ? (SEGMENT_PTS[l.segment] ?? 1) : 0;
  if (!fitProducts.length) missing.push("sản phẩm quan tâm");
  if (!l.province) missing.push("tỉnh");
  if (!l.segment || l.segment === "khac") missing.push("loại khách");
  let fit = pProd + pProv + pSeg;
  let fitReason = [fitProducts.length ? `nhu cầu khớp ${fitProducts.join(", ")}` : "chưa rõ sản phẩm", l.province ? (targets.includes(l.province) ? "tỉnh mục tiêu" : "ngoài tỉnh mục tiêu") : "chưa rõ tỉnh", l.segment ? `loại khách ${SEG_VI[l.segment] ?? l.segment}` : "chưa phân loại"].join(", ");
  if (l.company_fit != null && Math.round(l.company_fit * 0.25) > fit) { fit = Math.round(l.company_fit * 0.25); fitReason = `Điểm doanh nghiệp ${l.company_fit}/100`; }
  parts.push({ part: "Phù hợp", points: Math.min(25, fit), max: 25, reason: fitReason });

  // 3. Tương tác (25): khách chủ động gần đây, số tin khách nhắn, đã kết nối Zalo
  const lastCustomer = [l.last_customer_at, l.last_activity_at].filter(Boolean).map((v) => new Date(v as string).getTime());
  const d = lastCustomer.length ? days(new Date(Math.max(...lastCustomer)), now) : null;
  const rec = d === null ? 0 : d <= 3 ? 15 : d <= 7 ? 11 : d <= 14 ? 7 : d <= 30 ? 3 : 0;
  const n = l.inbound_count ?? 0;
  const vol = n >= 8 ? 6 : n >= 3 ? 4 : n >= 1 ? 2 : 0;
  const zl = l.zalo_connected ? 4 : 0;
  parts.push({ part: "Tương tác", points: Math.min(25, rec + vol + zl), max: 25,
    reason: [d === null ? "chưa có tương tác" : d < 1 ? "khách liên hệ hôm nay" : `khách liên hệ ${Math.floor(d)} ngày trước`, n ? `${n} tin khách nhắn` : "", l.zalo_connected ? "đã kết nối Zalo" : ""].filter(Boolean).join(", ") });

  // 4. Thông tin liên hệ (15)
  const comp = (l.contact_phone ? 7 : 0) + (l.contact_email ? 3 : 0) + (l.company_name ? 2 : 0) + (l.contact_title ? 1 : 0) + ((l.need ?? "").trim().length >= 15 ? 2 : 0);
  if (!l.contact_phone) missing.push("số điện thoại");
  parts.push({ part: "Thông tin liên hệ", points: Math.min(15, comp), max: 15,
    reason: [l.contact_phone && "SĐT", l.contact_email && "email", l.company_name && "công ty", l.contact_title && "chức vụ", (l.need ?? "").trim().length >= 15 && "nhu cầu rõ"].filter(Boolean).join(", ") || "Thiếu thông tin" });

  // 5. Đánh giá của Sales (±8)
  const adj = l.potential === "cao" ? 8 : l.potential === "thap" ? -8 : 0;
  if (!l.potential) missing.push("đánh giá tiềm năng của Sales");
  parts.push({ part: "Đánh giá của Sales", points: adj, max: 8, reason: l.potential ? `Tiềm năng ${l.potential === "trung_binh" ? "trung bình" : l.potential}` : "Sales chưa đánh giá" });

  let score = parts.reduce((s, p) => s + p.points, 0);
  if ((l.care_touches ?? 0) >= 4) { score -= 10; parts.push({ part: "Khách im lặng", points: -10, max: 0, reason: `${l.care_touches} lần chăm sóc chưa phản hồi` }); }
  if (l.stage === "lost") { score = Math.min(score, 15); parts.push({ part: "Giới hạn", points: 0, max: 0, reason: "Đã thua: tối đa 15 điểm" }); }
  if (l.opted_out || l.stage === "opted_out") { score = Math.min(score, 10); parts.push({ part: "Giới hạn", points: 0, max: 0, reason: "Khách từ chối liên hệ: tối đa 10 điểm" }); }
  score = Math.max(0, Math.min(100, score));
  const grade = gradeOf(score) as Grade;
  const input_hash = sha256(JSON.stringify([l.lead_type, l.stage, l.province, l.need, l.product_interest, !!l.contact_phone, !!l.contact_email, l.company_name, l.company_fit, l.company_category,
    l.segment, l.potential, !!l.contact_title, !!l.project_name, !!l.qty_estimate, !!l.need_by, Number(l.expected_value_vnd ?? 0) > 0, rec, vol, zl, l.care_touches ?? 0, l.orders ?? 0, !!l.opted_out, LEAD_RULE_VERSION])).slice(0, 16);
  return { score, band: grade === "A" ? "nóng" : grade === "B" ? "ấm" : "lạnh", grade, parts, missing, product_fit: fitProducts, input_hash, rule_version: LEAD_RULE_VERSION };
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
