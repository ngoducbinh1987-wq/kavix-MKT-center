/* 6 template video KAVIX. Template = công thức dữ liệu (thứ tự cảnh, loại cảnh, thời lượng, loại cảnh quay cần tìm),
   không phải mã: đổi sản phẩm, chữ, hình, giọng đọc… chỉ là đổi dữ liệu storyboard. Đổi template → tăng version. */
import type { SceneKind } from "./storyboard";

export type TemplateId = "product" | "factory" | "testing" | "knowledge" | "sales_ad" | "brand";

export interface Slot {
  /** Vai trò trong kịch bản; planner viết chữ cho vai trò này */
  role: string;
  scene: SceneKind;
  /** Biến của cảnh mà kịch bản phải điền (ngoài dur) */
  fields: string[];
  /** Thẻ cảnh quay cần tìm trong Media Library (khớp bất kỳ); rỗng = không cần hình (cảnh đồ họa nền thương hiệu) */
  shot_tags: string[];
  dur: [number, number];
  /** Lặp slot này theo số ý của kịch bản (bước quy trình, lợi ích…) */
  repeat?: number;
  optional?: boolean;
  sfx?: "whoosh" | "whoosh-short" | "impact-bass-1" | "pop" | "chime" | "riser" | "click-soft";
  /** Cảnh này bắt buộc dựa trên claim đã duyệt (thông số/kết quả thử nghiệm) */
  needs_claims?: boolean;
}

export interface VideoTemplate {
  id: TemplateId;
  version: number;
  name: string;
  purpose: string;
  aspects: ("16:9" | "9:16" | "1:1")[];
  target_sec: [number, number];
  slots: Slot[];
  /** Tối thiểu số cảnh quay thật phải có trước khi được render (không có thì không làm, không dùng ảnh AI) */
  min_real_shots: number;
}

const CTA: Slot = { role: "cta", scene: "cta", fields: ["headline", "cta", "contact"], shot_tags: [], dur: [3, 4], sfx: "chime" };
/** v2 (CEO 18/12/2026 "video chưa thu hút"): mọi template mở bằng hook 2–3 giây (câu hỏi/nỗi lo + chữ nhấn đỏ) trên cảnh quay mạnh nhất. */
const HOOK = (shot_tags: string[]): Slot => ({ role: "hook", scene: "hook", fields: ["line", "highlight"], shot_tags, dur: [2.2, 3], sfx: "impact-bass-1" });

export const TEMPLATES: Record<TemplateId, VideoTemplate> = {
  product: {
    id: "product", version: 2, name: "Giới thiệu sản phẩm", purpose: "Một mã sản phẩm KAVIX giải quyết vấn đề gì cho nhà thầu: hook → vấn đề → cấu tạo → thông số MES → ứng dụng → báo giá.",
    aspects: ["16:9", "9:16", "1:1"], target_sec: [15, 30], min_real_shots: 2,
    slots: [
      HOOK(["dot-thu", "cuon-cap", "san-pham", "cap"]),
      { role: "problem", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["cong-trinh", "he-thong", "ung-dung", "cap"], dur: [2.5, 3.5], optional: true },
      { role: "structure", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["cau-tao", "mat-cat", "san-pham"], dur: [3, 4.5], needs_claims: true, sfx: "whoosh-short" },
      { role: "specs", scene: "specs", fields: ["heading", "rows", "source"], shot_tags: ["san-pham", "cuon-cap"], dur: [4.5, 6], needs_claims: true, sfx: "click-soft" },
      { role: "application", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["ung-dung", "cong-trinh", "he-thong"], dur: [2.5, 3.5], optional: true },
      CTA,
    ],
  },
  factory: {
    id: "factory", version: 2, name: "Quy trình sản xuất tại nhà máy", purpose: "Hậu trường nhà máy BMT: mỗi công đoạn thật trả lời \"để làm gì cho hệ thống báo cháy\", kết bằng kiểm tra và báo giá.",
    aspects: ["16:9", "9:16"], target_sec: [18, 35], min_real_shots: 4,
    slots: [
      HOOK(["dot-thu", "may-keo", "day-chuyen", "cuon-cap", "nha-may"]),
      { role: "step", scene: "step", fields: ["num", "title", "note"], shot_tags: ["cong-doan"], dur: [2.8, 4], repeat: 5, sfx: "whoosh-short" },
      { role: "people", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["ky-thuat-vien", "con-nguoi", "kiem-tra"], dur: [2.5, 3.5], optional: true },
      CTA,
    ],
  },
  testing: {
    id: "testing", version: 2, name: "Kiểm định và thử nghiệm chất lượng", purpose: "Phép thử và kết quả đã có phiếu (claim test_result đã duyệt), cảnh quay thử nghiệm thật; mở bằng khoảnh khắc thử gay cấn nhất.",
    aspects: ["16:9", "9:16", "1:1"], target_sec: [15, 30], min_real_shots: 2,
    slots: [
      HOOK(["dot-thu", "thu-nghiem", "phong-thi-nghiem"]),
      { role: "method", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["thu-nghiem", "dot-thu"], dur: [3, 4.5], needs_claims: true, sfx: "whoosh-short" },
      { role: "result", scene: "result", fields: ["standard", "condition", "verdict", "lab"], shot_tags: ["thu-nghiem", "dot-thu", "ket-qua"], dur: [5, 7], needs_claims: true, sfx: "impact-bass-1" },
      { role: "document", scene: "none", fields: [], shot_tags: ["phieu-thu-nghiem", "chung-nhan"], dur: [3, 5], optional: true },
      CTA,
    ],
  },
  knowledge: {
    id: "knowledge", version: 2, name: "Kiến thức kỹ thuật ngành cáp điện", purpose: "Giải thích một vấn đề kỹ thuật cho nhà thầu/kỹ sư, dẫn về sản phẩm phù hợp.",
    aspects: ["16:9", "9:16", "1:1"], target_sec: [20, 40], min_real_shots: 2,
    slots: [
      { role: "question", scene: "hook", fields: ["line", "highlight"], shot_tags: ["cong-trinh", "he-thong", "dot-thu", "cap"], dur: [2.2, 3], sfx: "impact-bass-1" },
      { role: "point", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["so-do", "cong-trinh", "cap", "san-pham"], dur: [3, 4.5], repeat: 4, sfx: "whoosh-short" },
      { role: "takeaway", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["san-pham", "cuon-cap"], dur: [3.5, 5] },
      CTA,
    ],
  },
  sales_ad: {
    id: "sales_ad", version: 2, name: "Video quảng cáo bán hàng", purpose: "Quảng cáo ngắn chuyển đổi (Meta/TikTok): hook nỗi đau → lợi ích có bằng chứng → kêu gọi nhắn tin.",
    aspects: ["9:16", "1:1", "16:9"], target_sec: [12, 25], min_real_shots: 3,
    slots: [
      HOOK(["dot-thu", "cuon-cap", "nha-may", "cap"]),
      { role: "benefit", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["nha-may", "san-pham", "ky-thuat-vien", "cuon-cap"], dur: [2.5, 3.5], repeat: 3, sfx: "whoosh-short" },
      { role: "proof", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["phieu-thu-nghiem", "thu-nghiem", "chung-nhan"], dur: [3, 4], optional: true, needs_claims: true },
      CTA,
    ],
  },
  brand: {
    id: "brand", version: 2, name: "Giới thiệu thương hiệu và năng lực sản xuất", purpose: "KAVIX – nhà máy BMT: con người, dây chuyền, năng lực, cam kết chất lượng (chỉ dữ kiện đã duyệt).",
    aspects: ["16:9", "9:16", "1:1"], target_sec: [20, 40], min_real_shots: 4,
    slots: [
      HOOK(["nha-may", "toan-canh", "day-chuyen", "dot-thu"]),
      { role: "capability", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["day-chuyen", "nha-may", "cong-doan"], dur: [3, 4], repeat: 3, sfx: "whoosh-short" },
      { role: "people", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["ky-thuat-vien", "con-nguoi"], dur: [2.5, 3.5] },
      { role: "quality", scene: "card", fields: ["kicker", "title", "sub"], shot_tags: ["thu-nghiem", "phieu-thu-nghiem", "kiem-tra"], dur: [3, 4], optional: true, needs_claims: true },
      CTA,
    ],
  },
};

/** Danh sách thẻ chuẩn cho Media Library (AI phân tích chỉ được gán thẻ trong danh sách này, cộng thẻ mã sản phẩm). */
export const SHOT_TAGS = [
  "nha-may", "toan-canh", "day-chuyen", "cong-doan", "may-keo", "may-xoan", "boc-cach-dien", "boc-vo", "chong-nhieu", "in-vo",
  "cuon-cap", "dong-goi", "kho", "ky-thuat-vien", "con-nguoi", "kiem-tra", "thu-nghiem", "dot-thu", "phong-thi-nghiem", "ket-qua",
  "phieu-thu-nghiem", "chung-nhan", "san-pham", "cap", "cau-tao", "mat-cat", "ung-dung", "cong-trinh", "he-thong", "so-do", "logo", "su-kien", "nhac-nen",
] as const;

/** Chuẩn hóa thẻ CEO/Marketing gõ tay: bỏ dấu, chữ thường, khoảng trắng → "-" ("Dây chuyền" → "day-chuyen").
 *  Trả cả thẻ ngoài danh mục chuẩn (vẫn lưu để không mất thông tin, nhưng ghép cảnh chỉ dùng thẻ chuẩn). */
export function normalizeTags(input: string): { tags: string[]; nonStandard: string[]; invalid: string[] } {
  const tags: string[] = [], invalid: string[] = [];
  for (const raw of input.split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean)) {
    const t = raw.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
    if (/^[a-z0-9-]{2,30}$/.test(t)) { if (!tags.includes(t)) tags.push(t); } else invalid.push(raw);
  }
  return { tags: tags.slice(0, 15), nonStandard: tags.filter((t) => !(SHOT_TAGS as readonly string[]).includes(t)), invalid };
}
