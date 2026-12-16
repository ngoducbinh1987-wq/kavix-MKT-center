/* Skill nội bộ "Kavix Product Fidelity" — PRODUCT LOCK (ưu tiên cao nhất).
   Quy trình: ảnh gốc đã duyệt → mặt nạ → khóa vùng sản phẩm → AI (nếu có) chỉ tạo NỀN → ghép lại ĐIỂM ẢNH GỐC bằng code (render.ts)
   → ĐỐI CHIẾU SAU DỰNG (tệp này): so ảnh cuối với "tấm sản phẩm" trong vùng mặt nạ → sai lệch vượt ngưỡng = FAIL;
   không kiểm chứng được (không có mặt nạ / độ tin cậy thấp / chưa có ảnh tham chiếu duyệt / phóng to quá / quá nhỏ) = HUMAN_REVIEW_REQUIRED. */
import sharp from "sharp";
import type { ProductReport } from "./render";

export type FidelityStatus = "PASS" | "FAIL" | "HUMAN_REVIEW_REQUIRED";
export interface FidelityResult {
  layer_id: string; sku: string | null; status: FidelityStatus; reasons: string[];
  mask: ProductReport["mask"]; mask_confidence: number; reference_approved: boolean;
  mean_diff: number | null; covered_pct: number | null; pixels_checked: number; scale: number; drawn: ProductReport["drawn"];
}
export interface FidelityPolicy { max_mean_diff: number; max_covered_pct: number; min_mask_confidence: number; max_upscale: number; min_product_px: number }
export const FIDELITY_DEFAULTS: FidelityPolicy = { max_mean_diff: 2.5, max_covered_pct: 0.5, min_mask_confidence: 0.6, max_upscale: 1.5, min_product_px: 60 };

/** So ảnh cuối (PNG) với tấm sản phẩm của renderer. refApproved: ảnh gốc là ảnh tham chiếu đã duyệt (kmc.product_references approved). */
export async function verifyProducts(finalPng: Buffer, products: ProductReport[], refApproved: (p: ProductReport) => boolean, policy: Partial<FidelityPolicy> = {}): Promise<FidelityResult[]> {
  const pol = { ...FIDELITY_DEFAULTS, ...policy };
  if (!products.length) return [];
  const { data, info } = await sharp(finalPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const out: FidelityResult[] = [];
  for (const p of products) {
    const reasons: string[] = [];
    let status: FidelityStatus = "PASS";
    const approved = refApproved(p);
    // Chỉ xét điểm ảnh lõi (alpha ≥ 250) và bỏ 2 px mép (mép mặt nạ được làm mềm, bóng đổ có thể chạm mép).
    let n = 0, sum = 0, covered = 0;
    if (p.plate.length === W * H * 4) {
      for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
        const i = y * W + x;
        if (p.alpha[i] < 250 || p.alpha[i - 2] < 250 || p.alpha[i + 2] < 250 || p.alpha[i - 2 * W] < 250 || p.alpha[i + 2 * W] < 250) continue;
        const j = i * 4;
        const d = (Math.abs(data[j] - p.plate[j]) + Math.abs(data[j + 1] - p.plate[j + 1]) + Math.abs(data[j + 2] - p.plate[j + 2])) / 3;
        sum += d; n++;
        if (d > 40) covered++;
      }
    } else reasons.push("Kích thước tấm đối chiếu không khớp ảnh cuối");
    const mean = n ? Math.round((sum / n) * 100) / 100 : null;
    const cov = n ? Math.round((covered / n) * 10000) / 100 : null;
    if (n === 0) { status = "HUMAN_REVIEW_REQUIRED"; reasons.push("Không có điểm ảnh sản phẩm để đối chiếu (sản phẩm nằm ngoài khung hoặc quá nhỏ)"); }
    if (mean !== null && mean > pol.max_mean_diff) { status = "FAIL"; reasons.push(`Điểm ảnh sản phẩm lệch ${mean}/255 > ngưỡng ${pol.max_mean_diff} — sản phẩm đã bị thay đổi sau khi ghép`); }
    if (cov !== null && cov > pol.max_covered_pct) { status = "FAIL"; reasons.push(`${cov}% diện tích sản phẩm bị lớp khác che hoặc thay đổi (ngưỡng ${pol.max_covered_pct}%)`); }
    if (status !== "FAIL") {
      if (p.mask === "none") { status = "HUMAN_REVIEW_REQUIRED"; reasons.push("Không tách được nền sản phẩm (chưa có mặt nạ) — sản phẩm giữ nguyên khung ảnh gốc, cần người kiểm"); }
      else if (p.mask_confidence < pol.min_mask_confidence) { status = "HUMAN_REVIEW_REQUIRED"; reasons.push(`Mặt nạ tự động độ tin cậy thấp (${Math.round(p.mask_confidence * 100)}%) — có thể mất chi tiết sợi/dây thoát nhiễu`); }
      if (!approved) { status = "HUMAN_REVIEW_REQUIRED"; reasons.push("Ảnh sản phẩm chưa phải ảnh tham chiếu đã duyệt cho SKU này"); }
      if (p.scale > pol.max_upscale) { status = "HUMAN_REVIEW_REQUIRED"; reasons.push(`Sản phẩm phóng to ${Math.round(p.scale * 100)}% so với ảnh gốc — chi tiết có thể mờ, cần ảnh gốc độ phân giải cao hơn`); }
      if (Math.min(p.drawn.w, p.drawn.h) < pol.min_product_px) { status = "HUMAN_REVIEW_REQUIRED"; reasons.push(`Sản phẩm hiển thị quá nhỏ (${Math.min(p.drawn.w, p.drawn.h)} px) để kiểm chứng kết cấu`); }
      if (!p.sku) { status = "HUMAN_REVIEW_REQUIRED"; reasons.push("Lớp sản phẩm chưa gắn mã SKU — không đối chiếu được thông số"); }
    }
    out.push({ layer_id: p.id, sku: p.sku, status, reasons, mask: p.mask, mask_confidence: Math.round(p.mask_confidence * 100) / 100, reference_approved: approved, mean_diff: mean, covered_pct: cov, pixels_checked: n, scale: p.scale, drawn: p.drawn });
  }
  return out;
}

/** Tổng hợp nhiều lớp sản phẩm: FAIL nếu có lớp FAIL; HUMAN_REVIEW nếu có lớp cần người kiểm; PASS nếu tất cả đạt; null nếu không có sản phẩm. */
export function overallFidelity(r: FidelityResult[]): FidelityStatus | null {
  if (!r.length) return null;
  if (r.some((x) => x.status === "FAIL")) return "FAIL";
  if (r.some((x) => x.status === "HUMAN_REVIEW_REQUIRED")) return "HUMAN_REVIEW_REQUIRED";
  return "PASS";
}
