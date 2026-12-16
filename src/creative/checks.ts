/* Kiểm tra bằng CODE trước khi gửi GPT Art Director (§X). Không thay thế GPT — chỉ chặn sớm lỗi đo được và
   cung cấp số đo khách quan cho người duyệt. Mỗi mục: pass | warn | fail | na (không áp dụng / chưa có công cụ). */
import sharp, { type Metadata } from "sharp";
import type { DesignDoc } from "./types";
import { LOGO_RATIO, intersects } from "./types";
import type { RenderReport } from "./render";
import type { FidelityResult } from "./fidelity";
import { overallFidelity } from "./fidelity";
import { dhash, sha256Hex } from "./imaging";
import { numbersNotInFacts } from "@/agents/technical";

export type CheckStatus = "pass" | "warn" | "fail" | "na";
export interface CheckItem { id: string; label: string; status: CheckStatus; detail: string }
export interface CheckResult { sha256: string; phash: string; width: number; height: number; bytes: number; items: CheckItem[]; blocking: boolean; human_review: boolean; summary: { pass: number; warn: number; fail: number; na: number } }

/** Cụm từ quảng cáo tuyệt đối/cam kết không được tự đưa vào ảnh khi chưa có văn bản duyệt. */
const FORBIDDEN_CLAIMS = [/tốt nhất/i, /số\s*1\b/i, /duy nhất/i, /rẻ nhất/i, /\b100\s*%/i, /cam kết/i, /trọn đời/i, /hàng đầu/i, /an toàn tuyệt đối/i];
/** Từ khóa chứng nhận/tiêu chuẩn: chỉ được xuất hiện khi có trong dữ kiện đã duyệt (MES/claim). */
const CERT_WORDS = /\b(IEC|TCVN|QCVN|UL|BS|EN|ISO|CE|RoHS|chứng nhận|kiểm định|đạt chuẩn|quatest)\b/gi;
/** Tiêu chuẩn/chứng nhận nêu trong chữ nhưng không có trong dữ kiện duyệt (dùng chung cho kiểm tra ảnh và làm sạch chữ của Designer). */
export function certsNotInFacts(text: string, facts: string): string[] {
  return [...new Set((text.match(CERT_WORDS) ?? []).map((x) => x.toLowerCase()))].filter((w) => !facts.toLowerCase().includes(w));
}

export interface CheckInput {
  png: Buffer; doc: DesignDoc; report: RenderReport; fidelity: FidelityResult[];
  facts: string | null;                    // dữ kiện MES + claim đã duyệt (null = mẫu không nêu sản phẩm cụ thể)
  allowedNumbers?: string[];               // hotline, kích thước kênh… (không phải thông số)
  expectedFormat?: { w: number; h: number } | null;
  logo: { min_width_px: number; clear_space_ratio: number };
  brandOfficial: boolean;
}

export async function runCodeChecks(i: CheckInput): Promise<CheckResult> {
  const items: CheckItem[] = [];
  const add = (id: string, label: string, status: CheckStatus, detail: string) => items.push({ id, label, status, detail });
  // 1. Toàn vẹn tệp
  let meta: Metadata | null = null;
  try { meta = await sharp(i.png).metadata(); await sharp(i.png).stats(); add("integrity", "Toàn vẹn tệp", "pass", `${meta.format} ${meta.width}×${meta.height}, ${Math.round(i.png.length / 1024)} KB`); }
  catch (e) { add("integrity", "Toàn vẹn tệp", "fail", `Không giải mã được ảnh: ${(e as Error).message}`); }
  const W = meta?.width ?? 0, H = meta?.height ?? 0;
  const sha = sha256Hex(i.png);
  const ph = meta ? await dhash(i.png) : "0000000000000000";
  add("sha256", "Mã băm SHA-256 + pHash", "pass", `${sha.slice(0, 16)}… / ${ph}`);
  // 2. Độ phân giải + tỉ lệ
  if (W !== i.doc.width || H !== i.doc.height) add("resolution", "Độ phân giải", "fail", `Ảnh ${W}×${H} khác tài liệu ${i.doc.width}×${i.doc.height}`);
  else add("resolution", "Độ phân giải", Math.min(W, H) >= 600 ? "pass" : "warn", `${W}×${H}${Math.min(W, H) < 600 ? " — cạnh ngắn < 600 px" : ""}`);
  if (i.expectedFormat) {
    const ok = Math.abs(W / H - i.expectedFormat.w / i.expectedFormat.h) < 0.01;
    add("aspect", "Tỉ lệ khung theo kênh", ok ? "pass" : "fail", ok ? `${(W / H).toFixed(3)} đúng kênh` : `${(W / H).toFixed(3)} ≠ ${(i.expectedFormat.w / i.expectedFormat.h).toFixed(3)}`);
  } else add("aspect", "Tỉ lệ khung theo kênh", "na", "Chưa chọn kênh");
  // 3. OCR: chữ trên ảnh dựng từ lớp nên đã biết nội dung; chữ lẫn trong NỀN AI do GPT kiểm (chưa có công cụ OCR trên máy chủ).
  const aiBg = i.doc.layers.some((l) => l.type === "background" && l.origin === "ai_simulated");
  add("ocr", "Đọc chữ trên ảnh (OCR)", "na", aiBg ? "Chưa cài OCR — nền AI có thể chứa chữ giả: GPT Art Director bắt buộc kiểm" : "Chữ dựng từ lớp văn bản (biết chính xác nội dung) — không cần OCR");
  // 4. Logo
  const logos = i.report.logo;
  if (!logos.length) add("logo", "Logo", "fail", "Ảnh không có logo KAVIX");
  else {
    const L = logos[0], lw = i.doc.layers.find((l) => l.id === L.id && l.type === "logo") as { w: number; x: number; y: number } | undefined;
    const w = lw?.w ?? L.box.w;
    const issues: string[] = [];
    if (w < i.logo.min_width_px) issues.push(`rộng ${Math.round(w)} px < tối thiểu ${i.logo.min_width_px}`);
    const lh = w * LOGO_RATIO, cs = lh * i.logo.clear_space_ratio;
    const zone = { x: (lw?.x ?? L.box.x) - cs, y: (lw?.y ?? L.box.y) - cs, w: w + 2 * cs, h: lh + 2 * cs };
    const hits = i.report.boxes.filter((b) => b.id !== L.id && b.type !== "background" && b.type !== "shape" && intersects(b.box, zone)).map((b) => b.type);
    if (hits.length) issues.push(`vùng an toàn logo bị lấn bởi: ${[...new Set(hits)].join(", ")}`);
    add("logo", "Logo (kích thước, vùng an toàn)", issues.length ? "fail" : "pass", issues.length ? issues.join("; ") : `rộng ${Math.round(w)} px, ${L.panel ? "đặt trên ô trắng" : "trên nền sáng"}, khoảng trống ${Math.round(cs)} px`);
  }
  // 5. Tràn chữ
  const of = i.report.texts.filter((t) => t.overflow);
  add("overflow", "Tràn chữ", of.length ? "fail" : "pass", of.length ? of.map((t) => `${t.role} (cỡ ${t.final_size})`).join(", ") : `${i.report.texts.length} khối chữ vừa khung`);
  // 6. Tương phản
  const low = i.report.texts.filter((t) => t.contrast !== null && t.contrast < t.need);
  const adj = i.report.texts.filter((t) => t.adjusted);
  add("contrast", "Tương phản chữ (WCAG)", low.length ? "fail" : adj.length ? "warn" : "pass", low.length ? low.map((t) => `${t.role} ${t.contrast}:1 < ${t.need}:1`).join(", ") : adj.length ? `Đạt sau khi tự thêm nền mờ: ${adj.map((t) => t.role).join(", ")}` : "Tất cả khối chữ đạt");
  // 7. Vùng an toàn (safe area)
  const sa = Math.round(Math.min(W, H) * Math.min(0.06, i.doc.safe_area) * 0.5);
  const outSafe = i.report.texts.filter((t) => t.drawn.x < sa || t.drawn.y < sa || t.drawn.x + t.drawn.w > W - sa || t.drawn.y + t.drawn.h > H - sa);
  add("safe_area", "Vùng an toàn mép ảnh", outSafe.length ? "warn" : "pass", outSafe.length ? `Chữ sát mép: ${outSafe.map((t) => t.role).join(", ")}` : `Chữ cách mép ≥ ${sa} px`);
  // 8. Đọc được trên điện thoại (ảnh hiển thị ~360 px)
  const tiny = i.report.texts.filter((t) => (t.role === "headline" && t.mobile_px < 14) || (t.role !== "caption" && t.role !== "table" && t.mobile_px < 9));
  add("mobile", "Đọc được trên điện thoại", tiny.length ? "fail" : "pass", tiny.length ? tiny.map((t) => `${t.role} ≈${t.mobile_px}px`).join(", ") : "Cỡ chữ hiển thị ≥ 9 px (tiêu đề ≥ 14 px) khi ảnh rộng 360 px");
  // 9. Sản phẩm: chồng lấn + tỉ lệ diện tích + đối chiếu điểm ảnh
  const prods = i.report.products;
  if (!prods.length) add("product", "Sản phẩm (Product Lock)", "na", "Ảnh không có lớp sản phẩm");
  else {
    const fo = overallFidelity(i.fidelity);
    add("product", "Sản phẩm (Product Lock)", fo === "FAIL" ? "fail" : fo === "HUMAN_REVIEW_REQUIRED" ? "warn" : "pass",
      i.fidelity.map((f) => `${f.sku ?? "?"}: ${f.status}${f.mean_diff !== null ? ` (lệch ${f.mean_diff}/255, che ${f.covered_pct}%)` : ""}${f.reasons.length ? " — " + f.reasons.join("; ") : ""}`).join(" | "));
    const over = prods.flatMap((p) => i.report.boxes.filter((b) => (b.type === "text" || b.type === "logo" || b.type === "table") && intersects(b.box, p.drawn)).map((b) => b.type));
    const share = prods.reduce((s, p) => s + p.drawn.w * p.drawn.h, 0) / Math.max(1, W * H);
    add("product_ratio", "Tỉ lệ & chồng lấn sản phẩm", over.length ? "warn" : share < 0.03 ? "warn" : "pass", `${Math.round(share * 1000) / 10}% diện tích${over.length ? `; chồng lên: ${[...new Set(over)].join(", ")}` : ""}${share < 0.03 ? " — sản phẩm quá nhỏ" : ""}`);
  }
  // 10. Màu thương hiệu
  add("brand_color", "Màu thương hiệu", i.brandOfficial ? "pass" : "na", i.brandOfficial ? "Dùng bảng màu chính thức đã duyệt" : "Chưa có bảng màu chính thức — đang dùng màu lấy mẫu từ tệp logo (tạm)");
  // 11. Dữ kiện trong chữ: số + chứng nhận + cam kết tuyệt đối
  const allText = i.doc.layers.flatMap((l) => (l.type === "text" ? [l.text] : l.type === "table" ? l.rows.map(([a, b]) => `${a} ${b}`) : [])).join("\n");
  if (i.facts !== null) {
    const facts = `${i.facts}\n${(i.allowedNumbers ?? []).join(" ")}`;
    const bad = numbersNotInFacts(allText, facts);
    add("facts_numbers", "Số liệu khớp MES/dữ kiện duyệt", bad.length ? "fail" : "pass", bad.length ? `Số không có nguồn: ${bad.join(", ")}` : "Mọi số trên ảnh có trong MES/claim đã duyệt");
    const certs = certsNotInFacts(allText, facts);
    add("facts_certs", "Tiêu chuẩn/chứng nhận có nguồn", certs.length ? "fail" : "pass", certs.length ? `Nêu tiêu chuẩn/chứng nhận không có trong dữ kiện duyệt: ${certs.join(", ")}` : "Không có chứng nhận tự đặt");
  } else {
    const nums = (allText.match(/\d+(?:[.,]\d+)+|\b\d{2,}\b/g) ?? []).filter((n) => !(i.allowedNumbers ?? []).join(" ").includes(n));
    add("facts_numbers", "Số liệu khớp MES/dữ kiện duyệt", nums.length ? "warn" : "na", nums.length ? `Ảnh có số nhưng không gắn SKU để đối chiếu: ${nums.join(", ")}` : "Không có số liệu kỹ thuật");
    add("facts_certs", "Tiêu chuẩn/chứng nhận có nguồn", CERT_WORDS.test(allText) ? "fail" : "na", CERT_WORDS.test(allText) ? "Nêu tiêu chuẩn/chứng nhận nhưng không gắn SKU/dữ kiện" : "Không nêu chứng nhận");
    CERT_WORDS.lastIndex = 0;
  }
  const claims = FORBIDDEN_CLAIMS.filter((r) => r.test(allText)).map((r) => r.source);
  add("claims", "Cam kết/so sánh tuyệt đối", claims.length ? "fail" : "pass", claims.length ? `Cụm từ cần văn bản duyệt: ${claims.join(", ")}` : "Không có");
  // 12. Nền AI: phải gắn nhãn minh họa, không giả ảnh thật
  if (aiBg) {
    const labelled = i.doc.layers.some((l) => l.type === "text" && /minh họa|minh hoạ/i.test(l.text));
    add("ai_label", "Nhãn ảnh minh họa (nền AI)", labelled ? "pass" : "warn", labelled ? "Có nhãn 'Ảnh minh họa'" : "Nền do AI tạo chưa có nhãn 'Ảnh minh họa' — không được trình bày như ảnh nhà máy/công trình thật");
  }
  // 13. Cảnh báo của bộ dựng
  if (i.report.warnings.length) add("render_warnings", "Cảnh báo khi dựng", "warn", [...new Set(i.report.warnings)].join(" | "));
  const summary = { pass: 0, warn: 0, fail: 0, na: 0 };
  for (const it of items) summary[it.status]++;
  const fo = overallFidelity(i.fidelity);
  return { sha256: sha, phash: ph, width: W, height: H, bytes: i.png.length, items, blocking: summary.fail > 0, human_review: fo === "HUMAN_REVIEW_REQUIRED", summary };
}
