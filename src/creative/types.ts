/* KMC V4.3 Creative Studio — mô hình tài liệu thiết kế có lớp (editable design document).
   Lưu cấu trúc lớp (không chỉ ảnh phẳng): mọi chỉnh sửa tạo phiên bản mới trong kmc.creative_versions. */
import { z } from "zod";

export const CATEGORIES = ["product", "product_creative", "technical", "application", "factory", "quality", "branding", "education", "sales", "campaign", "background", "brand_asset", "template", "original"] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_LABEL: Record<Category, string> = {
  product: "Sản phẩm", product_creative: "Sản phẩm sáng tạo", technical: "Kỹ thuật", application: "Ứng dụng", factory: "Nhà máy", quality: "Kiểm soát chất lượng",
  branding: "Thương hiệu", education: "Đào tạo/Kiến thức", sales: "Bán hàng", campaign: "Chiến dịch", background: "Hình nền", brand_asset: "Tài nguyên thương hiệu",
  template: "Template", original: "Ảnh gốc",
};
export const ORIGINS = ["real_photo", "edited", "composite_real_product", "ai_simulated", "technical", "reference", "licensed"] as const;
export type Origin = (typeof ORIGINS)[number];
export const ORIGIN_LABEL: Record<Origin, string> = {
  real_photo: "Ảnh chụp thật", edited: "Ảnh đã chỉnh sửa", composite_real_product: "Ghép từ sản phẩm thật", ai_simulated: "Ảnh AI mô phỏng",
  technical: "Ảnh kỹ thuật", reference: "Ảnh tham chiếu", licensed: "Có bản quyền được phép dùng",
};
export const REVIEW_STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  none: { label: "Chưa kiểm", cls: "" }, pending_gpt_review: { label: "Chờ GPT", cls: "warn" }, approved: { label: "Đã duyệt", cls: "ok" },
  revision_required: { label: "Cần sửa", cls: "warn" }, rejected: { label: "Từ chối", cls: "bad" }, human_review_required: { label: "Chờ người xem", cls: "info" },
};

export const MODES = ["text_to_image", "edit", "variant", "product_studio", "ad_design", "infographic", "from_article", "batch"] as const;
export type Mode = (typeof MODES)[number];
export const MODE_LABEL: Record<Mode, string> = {
  text_to_image: "01 · Tạo ảnh từ mô tả", edit: "02 · Chỉnh sửa ảnh có sẵn", variant: "03 · Tạo biến thể", product_studio: "04 · Product Studio",
  ad_design: "05 · Thiết kế quảng cáo", infographic: "06 · Infographic kỹ thuật", from_article: "07 · Thiết kế theo bài viết", batch: "08 · Sản xuất hàng loạt",
};

/** Kích thước chuẩn (§VIII). Custom: nhập tay 320–4096, tỉ lệ ≤ 4. */
export const FORMATS = {
  "1080x1080": { w: 1080, h: 1080, label: "Vuông 1:1 (Facebook/Zalo)" },
  "1080x1350": { w: 1080, h: 1350, label: "Dọc 4:5 (bảng tin)" },
  "1080x1920": { w: 1080, h: 1920, label: "Story 9:16" },
  "1200x628": { w: 1200, h: 628, label: "Ngang 1.91:1 (link/Display)" },
  "1920x1080": { w: 1920, h: 1080, label: "Ngang 16:9 (banner web)" },
  "800x600": { w: 800, h: 600, label: "Website sản phẩm 4:3" },
} as const;
export type FormatId = keyof typeof FORMATS;
export const CHANNEL_FORMATS: Record<string, FormatId[]> = {
  facebook: ["1080x1350", "1080x1080", "1080x1920"], zalo: ["1080x1080", "1080x1350"], google_display: ["1200x628", "1080x1080"],
  website: ["800x600", "1920x1080", "1200x628"], dealer: ["1080x1350", "1080x1080"], print: ["1080x1350"],
};

const Num = z.number().finite();
const Box = { x: Num, y: Num, w: Num.positive(), h: Num.positive() };
const Base = { id: z.string().min(1).max(40), name: z.string().max(60).optional(), locked: z.boolean().default(false), visible: z.boolean().default(true), rotate: Num.default(0), opacity: z.number().min(0).max(1).default(1) };
const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const BackgroundLayer = z.object({
  ...Base, type: z.literal("background"),
  kind: z.enum(["color", "gradient", "image"]),
  color: Color.optional(),
  gradient: z.object({ from: Color, to: Color, angle: Num.default(135) }).optional(),
  asset_id: z.string().uuid().optional(),
  /** Vùng cắt trên ảnh nền gốc (px của ảnh gốc). Không phá hủy: ảnh gốc giữ nguyên. */
  crop: z.object(Box).optional(),
  adjust: z.object({ brightness: z.number().min(0.3).max(2).default(1), contrast: z.number().min(0.3).max(2).default(1), saturation: z.number().min(0).max(2).default(1) }).optional(),
  blur: z.number().min(0).max(40).default(0),
  /** Phủ tối/sáng để chữ đọc được trên ảnh */
  scrim: z.object({ color: Color, opacity: z.number().min(0).max(0.9), direction: z.enum(["full", "bottom", "top", "left", "right"]).default("full") }).optional(),
  origin: z.enum(["real_photo", "ai_simulated", "library", "flat"]).optional(),
});
export const ProductLayer = z.object({
  ...Base, ...Box, type: z.literal("product"),
  sku: z.string().max(40).nullable().default(null),
  ref_id: z.string().uuid().optional(),           // kmc.product_references.id (ảnh gốc đã duyệt + mặt nạ)
  asset_id: z.string().uuid(),                    // ảnh gốc sản phẩm (media_assets)
  mask_asset_id: z.string().uuid().optional(),
  flip: z.boolean().default(false),
  shadow: z.object({ opacity: z.number().min(0).max(0.8).default(0.28), blur: z.number().min(0).max(60).default(18), dy: Num.default(14) }).optional(),
  lock_product: z.boolean().default(true),        // PRODUCT LOCK: chỉ cho dời/đổi cỡ, không cho sửa điểm ảnh
});
export const LogoLayer = z.object({ ...Base, x: Num, y: Num, w: Num.positive(), type: z.literal("logo"), variant: z.enum(["dark", "light"]).default("dark"), panel: z.boolean().default(false) });
export const TextLayer = z.object({
  ...Base, ...Box, type: z.literal("text"),
  role: z.enum(["headline", "subheadline", "feature", "cta", "caption", "label", "hotline", "body"]),
  text: z.string().max(400),
  size: z.number().min(8).max(260),
  weight: z.enum(["Regular", "SemiBold", "Bold", "ExtraBold"]).default("Bold"),
  color: Color,
  align: z.enum(["left", "center", "right"]).default("left"),
  line_height: z.number().min(0.9).max(2).default(1.15),
  bg: z.object({ color: Color, radius: Num.default(10), pad: Num.default(14), opacity: z.number().min(0).max(1).default(1) }).optional(),
  /** Tự giảm cỡ chữ để vừa khung (không cắt chữ). min_size: cỡ nhỏ nhất cho phép. */
  fit: z.boolean().default(true),
  min_size: z.number().min(8).max(200).optional(),
  /** Tự thêm nền mờ sau chữ khi độ tương phản dưới chuẩn WCAG (4,5:1; chữ lớn 3:1). */
  auto_contrast: z.boolean().default(true),
});
export const ShapeLayer = z.object({ ...Base, ...Box, type: z.literal("shape"), shape: z.enum(["rect", "line", "circle"]), fill: Color.optional(), stroke: Color.optional(), stroke_width: Num.default(0), radius: Num.default(0), fill_opacity: z.number().min(0).max(1).default(1) });
export const ImageLayer = z.object({ ...Base, ...Box, type: z.literal("image"), asset_id: z.string().uuid(), fit: z.enum(["cover", "contain"]).default("cover"), radius: Num.default(0) });
/** Bảng thông số lấy nguyên văn từ MES (không qua AI). */
export const TableLayer = z.object({ ...Base, ...Box, type: z.literal("table"), rows: z.array(z.tuple([z.string().max(60), z.string().max(120)])).max(10), size: z.number().min(10).max(60), color: Color, line: Color, label_color: Color, source: z.string().max(160) });
/** Sơ đồ mặt cắt cáp dựng bằng SVG từ dữ liệu MES (không dùng AI vẽ sơ đồ kỹ thuật). */
export const DiagramLayer = z.object({
  ...Base, ...Box, type: z.literal("diagram"), kind: z.literal("cable_cross_section"),
  spec: z.object({ cores: z.number().int().min(1).max(64), core_colors: z.array(z.string().max(30)).max(64).default([]), shield: z.boolean(), drain_wires: z.number().int().min(0).max(200).default(0),
    insulation: z.string().max(30).nullable().default(null), sheath: z.string().max(30).nullable().default(null), sheath_color: z.string().max(30).nullable().default(null), conductor: z.string().max(30).nullable().default(null),
    code: z.string().max(40), source: z.string().max(160) }),
  labels: z.boolean().default(true), label_color: Color.default("#1f2328"), label_size: z.number().min(10).max(48).default(20),
});
export const Layer = z.discriminatedUnion("type", [BackgroundLayer, ProductLayer, LogoLayer, TextLayer, ShapeLayer, ImageLayer, TableLayer, DiagramLayer]);
export type Layer = z.infer<typeof Layer>;
export type TextLayerT = z.infer<typeof TextLayer>;
export type ProductLayerT = z.infer<typeof ProductLayer>;
export type BackgroundLayerT = z.infer<typeof BackgroundLayer>;

export const DesignDoc = z.object({
  schema: z.literal(1).default(1),
  width: z.number().int().min(64).max(4096),
  height: z.number().int().min(64).max(4096),
  template_id: z.string().max(40).nullable().default(null),
  style_id: z.string().max(40).nullable().default(null),
  safe_area: z.number().min(0).max(0.2).default(0.06),
  layers: z.array(Layer).min(1).max(40),
  meta: z.object({ sku: z.string().max(40).nullable().default(null), channel: z.string().max(30).nullable().default(null), concept_id: z.string().max(40).nullable().default(null),
    headline: z.string().max(200).nullable().default(null), brief_id: z.string().uuid().nullable().default(null) }).default({ sku: null, channel: null, concept_id: null, headline: null, brief_id: null }),
});
export type DesignDoc = z.infer<typeof DesignDoc>;

export const layerBox = (l: Layer): { x: number; y: number; w: number; h: number } | null => {
  if (l.type === "background") return null;
  if (l.type === "logo") return { x: l.x, y: l.y, w: l.w, h: l.w * LOGO_RATIO };
  return { x: l.x, y: l.y, w: l.w, h: l.h };
};
/** Tỉ lệ cao/rộng của tệp logo gốc (832×234). */
export const LOGO_RATIO = 234 / 832;
export const intersects = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }, pad = 0) =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
