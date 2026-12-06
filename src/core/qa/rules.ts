import { stripAccents } from "@/lib/util";

/** A10 rule engine (deterministic). AI review may add findings but can never turn a rule FAIL into PASS. */
export const QA_RULE_VERSION = "qa-rules-v1-2026-12-06";

export interface ApprovedClaim {
  id: string;
  code: string;
  claim_type: string;
  statement: string;
  standard_ref: string | null;
  status: string;
  valid_until: string | null;
  product_sku: string | null;
}

export interface QaInput {
  title: string;
  body: string;
  meta: { meta_title?: string; meta_description?: string; cta?: string; sku?: string | null; target_url?: string | null };
  claim_ids: string[];
  claims: ApprovedClaim[];           // all claims referenced + all approved claims of the org (lookup)
  knownUrls: string[];               // verified URLs (kavix.vn inventory + evidence)
  allowedHosts: string[];            // e.g. ["kavix.vn"]
  otherBodies: { ref: string; body: string }[];
}

export interface Finding {
  rule: string;
  severity: "fail" | "warn";
  message: string;
  excerpt?: string;
}

const STANDARD_RE = /\b(IEC|EN|BS|TCVN|QCVN|ISO|UL|IEEE|NFPA|DIN|JIS|ASTM)\s?\d[\d.-]*(?::\d{4})?|\bPH\s?(30|60|90|120)\b|\bFE\s?180\b|\bF(30|60|90|120)\b/gi;
const CERT_WORDS = /(chứng nhận|chứng chỉ|hợp quy|hợp chuẩn|quatest|kiểm định|thử nghiệm đạt|đạt chuẩn|certified|certificate)/gi;
const ABSOLUTE = /(tốt nhất|hàng đầu|số\s?1\b|duy nhất|rẻ nhất|tuyệt đối|100% chống cháy|không bao giờ cháy|không thể cháy|\bbest\b|\bleading\b|fireproof|number one)/gi;
const COMMIT = /(giá chỉ|giá rẻ nhất|chiết khấu\s*\d+\s*%|giảm\s*\d+\s*%|cam kết giao|giao hàng trong\s*\d+|bảo hành\s*\d+\s*(năm|tháng)|đổi trả\s*\d+)/gi;
const COMPETITORS = /(cadivi|trần phú|tran phu|lioa|cadisun|daphaco|goldcup|thịnh phát|thinh phat)/gi;
const COMPARE = /(hơn|vượt|thua|so với|tốt hơn|rẻ hơn|bền hơn)/i;
const PLACEHOLDER = /(lorem ipsum|\[điền|\[dien|\bTODO\b|\bTBD\b|xxx+|\{\{.*?\}\})/gi;
const CTA_RE = /(báo giá|yêu cầu báo giá|đăng ký (làm )?đại lý|liên hệ|tư vấn kỹ thuật|tải catalogue|tải e-catalogue)/i;

const normStd = (s: string) => s.toUpperCase().replace(/\s+/g, "").replace(/[\u2010-\u2015]/g, "-");

function claimCovers(claim: ApprovedClaim, token: string): boolean {
  const t = normStd(token);
  return normStd(claim.standard_ref ?? "").includes(t) || normStd(claim.statement).includes(t);
}

export function isClaimUsable(c: ApprovedClaim, sku?: string | null, today = new Date()): boolean {
  if (c.status !== "approved") return false;
  if (c.valid_until && new Date(c.valid_until) < today) return false;
  if (sku && c.product_sku && c.product_sku !== sku) return false;
  return true;
}

export function extractUrls(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) out.add(m[1]);
  for (const m of text.matchAll(/(?<![("])\bhttps?:\/\/[^\s)<>"']+/g)) out.add(m[0].replace(/[.,;]+$/, ""));
  return [...out];
}

function shingles(s: string, n = 5): Set<string> {
  const w = stripAccents(s).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
}
export function jaccard(a: string, b: string): number {
  const A = shingles(a);
  const B = shingles(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export function runQaRules(i: QaInput): { verdict: "pass" | "fail"; findings: Finding[]; rule_version: string } {
  const f: Finding[] = [];
  const text = `${i.title}\n${i.body}\n${i.meta.meta_title ?? ""}\n${i.meta.meta_description ?? ""}`;
  const byId = new Map(i.claims.map((c) => [c.id, c]));
  const referenced = i.claim_ids.map((id) => byId.get(id));

  // R2 every referenced claim must exist, be approved, valid and match the SKU
  i.claim_ids.forEach((id, k) => {
    const c = referenced[k];
    if (!c) f.push({ rule: "R2_CLAIM_UNKNOWN", severity: "fail", message: `claim_id ${id} không tồn tại trong claim registry` });
    else if (!isClaimUsable(c, i.meta.sku)) f.push({ rule: "R2_CLAIM_NOT_APPROVED", severity: "fail", message: `Claim ${c.code} chưa được duyệt, hết hạn hoặc sai SKU (trạng thái: ${c.status})` });
  });
  const usable = referenced.filter((c): c is ApprovedClaim => !!c && isClaimUsable(c, i.meta.sku));

  // R1 every standard / test class mentioned must be covered by an approved referenced claim
  const stds = new Set([...text.matchAll(STANDARD_RE)].map((m) => m[0].trim()));
  for (const s of stds) {
    if (!usable.some((c) => claimCovers(c, s))) {
      f.push({ rule: "R1_STANDARD_NO_CLAIM", severity: "fail", message: `Nêu "${s}" nhưng không có claim đã duyệt cho đúng tiêu chuẩn/SKU`, excerpt: s });
    }
  }
  const certHits = [...new Set([...text.matchAll(CERT_WORDS)].map((m) => m[0].toLowerCase()))];
  if (certHits.length && !usable.some((c) => ["certificate", "test_result", "standard"].includes(c.claim_type))) {
    f.push({ rule: "R1_CERT_NO_CLAIM", severity: "fail", message: `Nêu chứng nhận/thử nghiệm (${certHits.join(", ")}) nhưng không có claim chứng nhận/kết quả thử nghiệm đã duyệt` });
  }

  // R3 absolute words
  for (const m of new Set([...text.matchAll(ABSOLUTE)].map((x) => x[0]))) {
    f.push({ rule: "R3_ABSOLUTE", severity: "fail", message: `Từ tuyệt đối không được phép: "${m}"`, excerpt: m });
  }
  // R4 price / delivery / warranty commitments need an approved policy claim
  const commits = [...new Set([...text.matchAll(COMMIT)].map((x) => x[0]))];
  if (commits.length && !usable.some((c) => c.claim_type === "policy")) {
    f.push({ rule: "R4_COMMITMENT", severity: "fail", message: `Cam kết giá/giao hàng/bảo hành chưa có chính sách duyệt: ${commits.join("; ")}` });
  }
  // R5 URLs must be verified
  const known = new Set(i.knownUrls.map((u) => u.replace(/\/+$/, "")));
  for (const u of extractUrls(text)) {
    let host = "";
    try { host = new URL(u).hostname.replace(/^www\./, ""); } catch { /* invalid */ }
    if (!known.has(u.replace(/\/+$/, ""))) {
      f.push({ rule: "R5_URL_UNVERIFIED", severity: "fail", message: i.allowedHosts.includes(host) ? `URL nội bộ không có trong danh mục trang đã xác minh: ${u}` : `URL ngoài chưa xác minh: ${u}`, excerpt: u });
    }
  }
  if (i.meta.target_url && !known.has(i.meta.target_url.replace(/\/+$/, ""))) {
    f.push({ rule: "R5_TARGET_URL", severity: "warn", message: `URL đích ${i.meta.target_url} chưa có trong danh mục trang` });
  }
  // R6 CTA
  if (!(i.meta.cta && i.meta.cta.trim()) && !CTA_RE.test(i.body)) {
    f.push({ rule: "R6_CTA_MISSING", severity: "fail", message: "Thiếu CTA (yêu cầu báo giá / đăng ký đại lý / liên hệ)" });
  }
  // R7 near-duplicate
  for (const o of i.otherBodies) {
    const j = jaccard(i.body, o.body);
    if (j >= 0.6) f.push({ rule: "R7_DUPLICATE", severity: "fail", message: `Nội dung trùng ${Math.round(j * 100)}% với ${o.ref}` });
  }
  // R8 metadata length (warning)
  const mt = i.meta.meta_title ?? i.title;
  if (mt.length < 20 || mt.length > 70) f.push({ rule: "R8_META_TITLE", severity: "warn", message: `Meta title dài ${mt.length} ký tự (nên 20–70)` });
  const md = i.meta.meta_description ?? "";
  if (md.length < 70 || md.length > 160) f.push({ rule: "R8_META_DESC", severity: "warn", message: `Meta description dài ${md.length} ký tự (nên 70–160)` });
  // R9 competitor comparison
  for (const line of i.body.split(/\n|(?<=[.!?])\s/)) {
    const comp = line.match(COMPETITORS);
    if (comp && COMPARE.test(line)) f.push({ rule: "R9_COMPETITOR_COMPARE", severity: "fail", message: `So sánh với đối thủ (${comp[0]}) cần nguồn công khai và duyệt riêng`, excerpt: line.slice(0, 160) });
  }
  // R10 placeholders
  for (const m of new Set([...text.matchAll(PLACEHOLDER)].map((x) => x[0]))) {
    f.push({ rule: "R10_PLACEHOLDER", severity: "fail", message: `Còn nội dung giữ chỗ: "${m}"` });
  }
  if (i.body.trim().length < 300) f.push({ rule: "R11_TOO_SHORT", severity: "fail", message: "Bài quá ngắn (< 300 ký tự)" });

  return { verdict: f.some((x) => x.severity === "fail") ? "fail" : "pass", findings: f, rule_version: QA_RULE_VERSION };
}
