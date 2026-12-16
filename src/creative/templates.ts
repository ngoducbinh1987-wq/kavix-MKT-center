/* Template Engine (§VIII) — 15 template hoạt động, mỗi template TÍNH LẠI BỐ CỤC theo tỉ lệ khung (ngang / vuông / dọc), không kéo giãn.
   Đầu vào: nội dung (tiêu đề, phụ đề, tính năng, CTA, sản phẩm, nền, bảng thông số MES, sơ đồ) + phong cách + màu thương hiệu → tài liệu lớp (DesignDoc).
   Cỡ chữ tính theo cạnh ngắn; khi dựng, renderer tự giảm cỡ cho vừa khung và báo tràn chữ nếu vẫn không vừa. */
import type { DesignDoc, Layer } from "./types";
import { LOGO_RATIO } from "./types";
import { styleOf, type CreativeStyle } from "./styles";

export interface ProductInput { asset_id: string; mask_asset_id?: string; ref_id?: string; sku: string | null; aspect: number }
export interface DiagramSpec { cores: number; core_colors: string[]; shield: boolean; drain_wires: number; insulation: string | null; sheath: string | null; sheath_color: string | null; conductor: string | null; code: string; source: string }
export interface TemplateContent {
  headline: string; subheadline?: string | null; features?: string[]; cta?: string | null; hotline?: string | null; badge?: string | null;
  product?: ProductInput | null; background_asset_id?: string | null; background_is_ai?: boolean; secondary_asset_id?: string | null;
  spec_rows?: [string, string][]; spec_source?: string | null; diagram?: DiagramSpec | null; steps?: string[]; promo_validity?: string | null;
}
export interface TemplateDef {
  id: string; name: string; use: string; default_style: string; modes: string[];
  needs: ("product" | "background_photo" | "spec" | "diagram" | "features" | "steps")[];
  build: (W: number, H: number, c: TemplateContent, s: CreativeStyle, brand: { dark: string; accent: string }) => Layer[];
}

type Orient = "land" | "square" | "port";
const orient = (W: number, H: number): Orient => (W / H >= 1.3 ? "land" : W / H <= 0.85 ? "port" : "square");
let seq = 0;
/** Bề rộng logo: ≥ 140 px (tối thiểu nhận diện), ~20% cạnh tham chiếu. */
/** Rộng tối thiểu của logo theo brand kit mặc định (brand.ts spec.logo.min_width_px). */
const LOGO_MIN_W = 140;
const logoW = (W: number, H: number) => Math.max(LOGO_MIN_W, Math.round(Math.min(W, H) * 0.2));
const id = (p: string) => `${p}${++seq}`;
const M = (W: number, H: number) => Math.round(Math.min(W, H) * 0.06);
/** Cỡ chữ theo "cạnh tham chiếu": khung ngang dùng cạnh lớn hơn cạnh ngắn (ảnh ngang hiển thị trên điện thoại rộng ~360 px → chữ phải lớn hơn tương đối). */
const base = (W: number, H: number) => (W / H >= 1.3 ? Math.min(W * 0.85, H * 1.6) : Math.min(W, H));
const fs = (W: number, H: number, k: number) => Math.max(12, Math.round(base(W, H) * k));
const lumOf = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
/** Màu chữ đặt trên nền màu (vd. nút CTA màu nhấn): chọn trắng hoặc màu tối thương hiệu, cái nào tương phản cao hơn. */
export function onFill(fill: string, dark = "#16181a"): string { const L = lumOf(fill); return ratio(L, 1) >= ratio(L, lumOf(dark)) ? "#ffffff" : dark; }
/** Màu nhấn dùng làm CHỮ trên nền: nếu tương phản < 3:1 thì dùng màu mực của phong cách. */
function accentText(accent: string, s: CreativeStyle): string { return ratio(lumOf(accent), lumOf(s.palette.bg)) >= 3 ? accent : s.palette.ink; }

/** Đặt sản phẩm vào vùng (contain) — giữ đúng tỉ lệ ảnh gốc, không méo. */
function fitProduct(p: ProductInput, zone: { x: number; y: number; w: number; h: number }, align: "center" | "bottom" = "center"): Layer {
  let w = zone.w, h = w / p.aspect;
  if (h > zone.h) { h = zone.h; w = h * p.aspect; }
  const x = zone.x + (zone.w - w) / 2, y = align === "bottom" ? zone.y + zone.h - h : zone.y + (zone.h - h) / 2;
  return { id: id("product"), type: "product", name: "Sản phẩm", x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), sku: p.sku, asset_id: p.asset_id, mask_asset_id: p.mask_asset_id, ref_id: p.ref_id,
    flip: false, rotate: 0, opacity: 1, locked: true, visible: true, lock_product: true, shadow: { opacity: 0.28, blur: 18, dy: 14 } };
}
const bgFlat = (s: CreativeStyle): Layer => ({ id: id("bg"), type: "background", name: "Nền", kind: "gradient", gradient: { from: s.palette.bg, to: s.palette.bg2, angle: 135 }, locked: false, visible: true, rotate: 0, opacity: 1, blur: 0, origin: "flat" });
const bgPhoto = (assetId: string, s: CreativeStyle, scrim: "full" | "bottom" | "left" | "top", op = 0.55, ai = false): Layer => ({
  id: id("bg"), type: "background", name: "Nền ảnh", kind: "image", asset_id: assetId, locked: false, visible: true, rotate: 0, opacity: 1, blur: 0,
  scrim: { color: s.palette.dark ? "#000000" : "#ffffff", opacity: op, direction: scrim }, origin: ai ? "ai_simulated" : "real_photo" });
const text = (role: TextLayerRole, t: string, b: { x: number; y: number; w: number; h: number }, size: number, color: string, o: Partial<{ weight: "Regular" | "SemiBold" | "Bold" | "ExtraBold"; align: "left" | "center" | "right"; bg: { color: string; radius: number; pad: number; opacity: number }; min: number; lh: number }> = {}): Layer => ({
  id: id(role), type: "text", name: role, role, text: t, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), size, weight: o.weight ?? (role === "headline" ? "ExtraBold" : role === "cta" ? "Bold" : "Regular"),
  color, align: o.align ?? "left", line_height: o.lh ?? (role === "headline" ? 1.12 : 1.3), bg: o.bg, fit: true, auto_contrast: true, min_size: o.min ?? Math.max(10, Math.round(size * 0.6)), locked: false, visible: true, rotate: 0, opacity: 1 });
type TextLayerRole = "headline" | "subheadline" | "feature" | "cta" | "caption" | "label" | "hotline" | "body";
const logo = (x: number, y: number, w: number, panel: boolean): Layer => ({ id: id("logo"), type: "logo", name: "Logo KAVIX", x: Math.round(x), y: Math.round(y), w: Math.round(w), variant: "dark", panel, locked: true, visible: true, rotate: 0, opacity: 1 });
const rect = (b: { x: number; y: number; w: number; h: number }, fill: string, radius = 0, op = 1): Layer => ({ id: id("shape"), type: "shape", shape: "rect", x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), fill, radius, fill_opacity: op, stroke_width: 0, locked: false, visible: true, rotate: 0, opacity: 1 });

/** Khối thương hiệu chung: logo góc trên trái (theo template), CTA + hotline dưới. */
function brandBlock(W: number, H: number, s: CreativeStyle, brand: { accent: string }, c: TemplateContent, o: { logoRight?: boolean; ctaAlign?: "left" | "center"; ctaY?: number; ctaX?: number; ctaW?: number } = {}): Layer[] {
  const m = M(W, H), lw = Math.max(LOGO_MIN_W, Math.round(Math.min(W, H) * 0.2));
  const out: Layer[] = [logo(o.logoRight ? W - m - lw : m, m, lw, s.palette.dark)];
  if (c.cta) {
    const size = fs(W, H, 0.032), h = Math.round(size * 2.3);
    const label = c.hotline ? `${c.cta} · ${c.hotline}` : c.cta;
    // Ước lượng bề rộng để CTA giữ đủ cỡ chữ đọc được trên điện thoại (không bị co nhỏ khi khung hẹp).
    const est = Math.round(label.length * size * 0.64 + size * 2.4);
    const y = o.ctaY ?? H - m - h, x = o.ctaX ?? m, w = Math.min(W - x - m, Math.max(o.ctaW ?? Math.round(base(W, H) * 0.66), est));
    out.push(text("cta", label, { x, y, w, h }, size, onFill(brand.accent), { weight: "Bold", align: o.ctaAlign ?? "left", bg: { color: brand.accent, radius: Math.round(h / 2), pad: Math.round(size * 0.45), opacity: 1 } }));
  }
  return out;
}
function features(list: string[] | undefined, b: { x: number; y: number; w: number; h: number }, size: number, s: CreativeStyle, accent: string, max = 3): Layer[] {
  const items = (list ?? []).filter(Boolean).slice(0, max);
  if (!items.length) return [];
  // Mỗi ý cần chỗ cho 2 dòng ở cỡ chữ yêu cầu; thiếu chỗ thì bớt ý thay vì co chữ (đọc được trên điện thoại).
  const fit = Math.max(1, Math.min(items.length, Math.floor(b.h / (size * 2.7))));
  items.length = fit;
  const rowH = b.h / items.length;
  return items.flatMap((t, i) => [
    rect({ x: b.x, y: b.y + i * rowH + rowH * 0.5 - size * 0.18, w: size * 0.36, h: size * 0.36 }, accent, size * 0.18),
    text("feature", t, { x: b.x + size * 0.8, y: b.y + i * rowH, w: b.w - size * 0.8, h: rowH * 0.95 }, size, s.palette.ink, { weight: "SemiBold" }),
  ]);
}

/** Bố cục chữ + sản phẩm 2 vùng, tự đổi theo tỉ lệ: ngang (chữ trái, SP phải), dọc (chữ trên, SP dưới), vuông (chữ trên-trái, SP dưới-phải). */
function heroLayout(W: number, H: number, c: TemplateContent, s: CreativeStyle, brand: { dark: string; accent: string }, productSide: "left" | "right" = "right"): Layer[] {
  const m = M(W, H), o = orient(W, H), top = m + Math.round(Math.min(W, H) * 0.2 * LOGO_RATIO) + Math.round(m * 0.8);
  const L: Layer[] = [];
  const hs = fs(W, H, o === "land" ? 0.075 : 0.075), ss = fs(W, H, 0.034), fz = fs(W, H, 0.03);
  const ctaH = c.cta ? Math.round(fs(W, H, 0.032) * 2.3) + Math.round(m * 0.5) : 0;
  if (o === "land") {
    const tw = Math.round(W * 0.46), tx = productSide === "right" ? m : W - m - tw, px = productSide === "right" ? m + tw + m : m;
    const hh = Math.round(hs * 1.2 * 2 + hs * 0.2), sh = c.subheadline ? Math.round(ss * 1.3) : 0;
    L.push(text("headline", c.headline, { x: tx, y: top, w: tw, h: hh }, hs, s.palette.ink));
    if (c.subheadline) L.push(text("subheadline", c.subheadline, { x: tx, y: top + hh + m * 0.2, w: tw, h: sh }, ss, s.palette.muted));
    const fy = top + hh + sh + m * 0.5;
    L.push(...features(c.features, { x: tx, y: fy, w: tw, h: Math.max(0, H - m - ctaH - fy - m * 0.3) }, fz, s, brand.accent));
    // CTA có thể rộng hơn cột chữ → vùng sản phẩm chừa hàng CTA.
    if (c.product) L.push(fitProduct(c.product, { x: px, y: m, w: W - tw - 3 * m, h: H - 2 * m - ctaH }));
    L.push(...brandBlock(W, H, s, brand, c, { ctaX: tx, ctaW: tw }));
  } else {
    const th = o === "port" ? 0.36 : 0.4;
    L.push(text("headline", c.headline, { x: m, y: top, w: W - 2 * m, h: H * (o === "port" ? 0.16 : 0.18) }, hs, s.palette.ink));
    if (c.subheadline) L.push(text("subheadline", c.subheadline, { x: m, y: top + H * (o === "port" ? 0.165 : 0.185), w: W - 2 * m, h: H * 0.075 }, ss, s.palette.muted));
    const fy = top + H * (o === "port" ? 0.245 : 0.27);
    const fw = o === "port" ? W - 2 * m : W * 0.42;
    L.push(...features(c.features, { x: m, y: fy, w: fw, h: H * (o === "port" ? 0.1 : 0.26) }, fz, s, brand.accent, o === "port" ? 2 : 3));
    const cH = Math.round(fs(W, H, 0.032) * 2.3) + m;
    if (c.product) {
      const zone = o === "port" ? { x: m, y: H * th + m, w: W - 2 * m, h: H * (1 - th) - 2 * m - cH } : { x: W * 0.46, y: H * 0.45, w: W * 0.54 - m, h: H * 0.55 - m - cH - m * 0.3 };
      L.push(fitProduct(c.product, zone, "bottom"));
    }
    L.push(...brandBlock(W, H, s, brand, c));
  }
  return L;
}

export const TEMPLATES: TemplateDef[] = [
  { id: "product-hero-dark", name: "Sản phẩm nổi bật — nền tối", use: "Facebook Ads, giới thiệu sản phẩm", default_style: "premium-industrial", modes: ["text_to_image", "ad_design", "variant"], needs: ["product"],
    build: (W, H, c, s, b) => [c.background_asset_id ? bgPhoto(c.background_asset_id, s, "full", 0.5, c.background_is_ai) : bgFlat(s), ...heroLayout(W, H, c, s, b)] },
  { id: "product-hero-light", name: "Sản phẩm nổi bật — nền sáng", use: "Website, catalogue, Zalo", default_style: "minimal-corporate", modes: ["text_to_image", "ad_design", "variant"], needs: ["product"],
    build: (W, H, c, s, b) => [bgFlat(s), ...heroLayout(W, H, c, s, b, "right")] },
  { id: "product-studio-white", name: "Product Studio — nền trắng 800×600", use: "Ảnh sản phẩm website (Mode 04)", default_style: "minimal-corporate", modes: ["product_studio"], needs: ["product"],
    build: (W, H, c) => {
      const m = M(W, H), lw = Math.max(LOGO_MIN_W, Math.round(W * 0.18));
      const L: Layer[] = [{ id: id("bg"), type: "background", name: "Nền trắng", kind: "color", color: "#ffffff", locked: false, visible: true, rotate: 0, opacity: 1, blur: 0, origin: "flat" }];
      L.push(logo(m, m, lw, false));
      if (c.product) L.push(fitProduct(c.product, { x: m * 1.5, y: m * 2 + lw * LOGO_RATIO, w: W - 3 * m, h: H - m * 3.5 - lw * LOGO_RATIO }));
      return L;
    } },
  { id: "tech-spec-card", name: "Thẻ thông số kỹ thuật (MES)", use: "Kỹ sư thiết kế, catalogue", default_style: "engineering-precision", modes: ["infographic", "ad_design"], needs: ["product", "spec"],
    build: (W, H, c, s, b) => {
      const m = M(W, H), o = orient(W, H), L: Layer[] = [bgFlat(s)];
      const top = m + Math.round(Math.min(W, H) * 0.2 * LOGO_RATIO) + m;
      const hs = fs(W, H, 0.06), ts = fs(W, H, o === "port" ? 0.036 : 0.03);
      L.push(text("headline", c.headline, { x: m, y: top, w: W - 2 * m, h: H * (o === "land" ? 0.16 : 0.12) }, hs, s.palette.ink));
      const rows = (c.spec_rows ?? []).slice(0, 7);
      const tTop = top + H * (o === "land" ? 0.18 : 0.14);
      const zoneP = o === "land" ? { x: m, y: tTop, w: W * 0.42, h: H - tTop - m * 2.5 } : { x: m, y: tTop, w: W - 2 * m, h: (H - tTop) * 0.4 };
      const zoneT = o === "land" ? { x: W * 0.42 + 2 * m, y: tTop, w: W * 0.58 - 3 * m, h: H - tTop - m * 3 } : { x: m, y: tTop + zoneP.h + m * 0.5, w: W - 2 * m, h: (H - tTop) * 0.6 - m * 3.2 };
      if (c.product) L.push(fitProduct(c.product, zoneP));
      if (rows.length) L.push({ id: id("table"), type: "table", name: "Bảng thông số MES", ...round(zoneT), rows, size: ts, color: s.palette.ink, line: s.palette.line, label_color: s.palette.muted, source: c.spec_source ?? "MES", locked: true, visible: true, rotate: 0, opacity: 1 });
      L.push(...brandBlock(W, H, s, b, { ...c, cta: c.cta ?? null }));
      return L;
    } },
  { id: "cross-section-infographic", name: "Infographic cấu tạo cáp (SVG từ MES)", use: "Cấu tạo cáp, công dụng từng lớp", default_style: "technical-blueprint", modes: ["infographic"], needs: ["diagram"],
    build: (W, H, c, s, b) => {
      const m = M(W, H), o = orient(W, H), L: Layer[] = [bgFlat(s)];
      const top = m + Math.round(Math.min(W, H) * 0.2 * LOGO_RATIO) + m;
      L.push(text("headline", c.headline, { x: m, y: top, w: W - 2 * m, h: H * 0.12 }, fs(W, H, 0.055), s.palette.ink));
      const dz = o === "land" ? { x: m, y: top + H * 0.14, w: W - 2 * m, h: H - top - H * 0.14 - m * 2.5 } : { x: m, y: top + H * 0.13, w: W - 2 * m, h: H * 0.62 };
      if (c.diagram) L.push({ id: id("diagram"), type: "diagram", kind: "cable_cross_section", name: "Mặt cắt cáp", ...round(dz), spec: c.diagram, labels: true, label_color: s.palette.ink, label_size: fs(W, H, 0.024), locked: true, visible: true, rotate: 0, opacity: 1 });
      if (c.diagram?.source) L.push(text("caption", `Nguồn: ${c.diagram.source}`, { x: m, y: H - m - fs(W, H, 0.02) * 2.2, w: W * 0.6, h: fs(W, H, 0.02) * 2 }, fs(W, H, 0.018), s.palette.muted));
      L.push(logo(W - m - Math.max(LOGO_MIN_W, Math.round(Math.min(W, H) * 0.2)), m, Math.max(LOGO_MIN_W, Math.round(Math.min(W, H) * 0.2)), s.palette.dark));
      void b;
      return L;
    } },
  { id: "feature-trio", name: "3 lợi ích chính", use: "Facebook, Zalo", default_style: "clean-technology", modes: ["ad_design", "text_to_image"], needs: ["features"],
    build: (W, H, c, s, b) => {
      const m = M(W, H), o = orient(W, H), L: Layer[] = [bgFlat(s)];
      const top = m + Math.round(Math.min(W, H) * 0.2 * LOGO_RATIO) + m;
      L.push(text("headline", c.headline, { x: m, y: top, w: W - 2 * m, h: H * 0.16 }, fs(W, H, 0.07), s.palette.ink, { align: o === "land" ? "left" : "center" }));
      const items = (c.features ?? []).slice(0, 3);
      const cols = o === "land" ? 3 : 1, gap = m * 0.6;
      const areaY = top + H * 0.2, areaH = H - areaY - m * 2 - fs(W, H, 0.032) * 2.3 - (c.product && o === "port" ? H * 0.22 : 0);
      items.forEach((t, i) => {
        const cw = cols === 3 ? (W - 2 * m - 2 * gap) / 3 : W - 2 * m, ch = cols === 3 ? areaH * 0.8 : (areaH - 2 * gap) / 3;
        const x = m + (cols === 3 ? i * (cw + gap) : 0), y = areaY + (cols === 3 ? 0 : i * (ch + gap));
        const ns = cols === 3 ? fs(W, H, 0.05) : Math.min(fs(W, H, 0.05), Math.round(ch * 0.5));
        L.push(rect({ x, y, w: cw, h: ch }, s.palette.bg2, 14));
        if (cols === 3) {
          L.push(text("label", String(i + 1).padStart(2, "0"), { x: x + gap, y: y + gap * 0.6, w: cw * 0.4, h: Math.min(ch * 0.4, ns * 1.3) }, ns, accentText(b.accent, s), { weight: "ExtraBold" }));
          L.push(text("feature", t, { x: x + gap, y: y + ch * 0.38, w: cw - gap * 2, h: ch * 0.58 }, fs(W, H, 0.032), s.palette.ink, { weight: "SemiBold" }));
        } else {
          const nw = ns * 1.6;
          L.push(text("label", String(i + 1).padStart(2, "0"), { x: x + gap, y: y + (ch - ns * 1.3) / 2, w: nw, h: ns * 1.3 }, ns, accentText(b.accent, s), { weight: "ExtraBold" }));
          L.push(text("feature", t, { x: x + gap + nw + gap * 0.5, y: y + gap * 0.4, w: cw - nw - gap * 2.5, h: ch - gap * 0.8 }, fs(W, H, 0.032), s.palette.ink, { weight: "SemiBold" }));
        }
      });
      if (c.product && o === "port") L.push(fitProduct(c.product, { x: m, y: H - m * 2 - fs(W, H, 0.032) * 2.3 - H * 0.21, w: W - 2 * m, h: H * 0.2 }));
      L.push(...brandBlock(W, H, s, b, c, { ctaAlign: o === "land" ? "left" : "center", ctaX: o === "land" ? m : m, ctaW: o === "land" ? undefined : W - 2 * m }));
      return L;
    } },
  { id: "comparison-table", name: "So sánh tính năng (chỉ dữ kiện đã duyệt)", use: "So sánh có nguồn", default_style: "engineering-precision", modes: ["infographic"], needs: ["spec"],
    build: (W, H, c, s, b) => {
      const m = M(W, H), L: Layer[] = [bgFlat(s)];
      const top = m + Math.round(Math.min(W, H) * 0.2 * LOGO_RATIO) + m;
      L.push(text("headline", c.headline, { x: m, y: top, w: W - 2 * m, h: H * 0.14 }, fs(W, H, 0.06), s.palette.ink));
      L.push({ id: id("table"), type: "table", name: "Bảng so sánh", x: m, y: Math.round(top + H * 0.16), w: W - 2 * m, h: Math.round(H - top - H * 0.16 - m * 3), rows: (c.spec_rows ?? []).slice(0, 8), size: fs(W, H, 0.028), color: s.palette.ink, line: s.palette.line, label_color: s.palette.muted, source: c.spec_source ?? "chưa xác định", locked: true, visible: true, rotate: 0, opacity: 1 });
      L.push(...brandBlock(W, H, s, b, c));
      return L;
    } },
  { id: "dealer-recruit", name: "Tuyển đại lý / nhà phân phối", use: "Phát triển đại lý", default_style: "distributor-campaign", modes: ["ad_design"], needs: ["features"],
    build: (W, H, c, s, b) => {
      const m = M(W, H), o = orient(W, H), L: Layer[] = [c.background_asset_id ? bgPhoto(c.background_asset_id, s, "full", 0.72, c.background_is_ai) : bgFlat(s)];
      const top = m + Math.round(Math.min(W, H) * 0.2 * LOGO_RATIO) + m;
      if (c.badge) L.push(text("label", c.badge, { x: m, y: top, w: W * 0.5, h: fs(W, H, 0.03) * 2.2 }, fs(W, H, 0.028), onFill(b.accent), { weight: "Bold", bg: { color: b.accent, radius: 8, pad: 10, opacity: 1 } }));
      const hy = top + (c.badge ? fs(W, H, 0.03) * 2.8 : 0);
      L.push(text("headline", c.headline, { x: m, y: hy, w: o === "land" ? W * 0.6 : W - 2 * m, h: H * 0.2 }, fs(W, H, 0.08), s.palette.ink));
      L.push(...features(c.features, { x: m, y: hy + H * 0.23, w: o === "land" ? W * 0.55 : W - 2 * m, h: H * (o === "land" ? 0.3 : 0.26) }, fs(W, H, 0.034), s, b.accent));
      if (c.product && o === "land") L.push(fitProduct(c.product, { x: W * 0.62, y: H * 0.25, w: W * 0.38 - m, h: H * 0.6 }));
      L.push(...brandBlock(W, H, s, b, c, { ctaW: o === "land" ? W * 0.55 : W - 2 * m }));
      return L;
    } },
  { id: "brand-statement", name: "Thông điệp thương hiệu", use: "Thương hiệu, website", default_style: "dark-premium", modes: ["ad_design", "text_to_image"], needs: [],
    build: (W, H, c, s, b) => {
      const m = M(W, H), o = orient(W, H), L: Layer[] = [c.background_asset_id ? bgPhoto(c.background_asset_id, s, o === "land" ? "left" : "bottom", 0.7, c.background_is_ai) : bgFlat(s)];
      const w = o === "land" ? W * 0.55 : W - 2 * m, y = o === "land" ? H * 0.32 : H * 0.5;
      L.push(rect({ x: m, y: y - m * 0.6, w: Math.min(W * 0.12, 120), h: Math.max(4, Math.round(Math.min(W, H) * 0.006)) }, b.accent));
      L.push(text("headline", c.headline, { x: m, y, w, h: H * 0.24 }, fs(W, H, 0.085), s.palette.ink));
      if (c.subheadline) L.push(text("subheadline", c.subheadline, { x: m, y: y + H * 0.25, w, h: H * 0.1 }, fs(W, H, 0.034), s.palette.muted));
      L.push(...brandBlock(W, H, s, b, c, { ctaW: Math.min(w, W - 2 * m) }));
      return L;
    } },
  { id: "factory-photo-band", name: "Ảnh nhà máy thật + dải tiêu đề", use: "Năng lực sản xuất", default_style: "factory-manufacturing", modes: ["ad_design", "edit"], needs: ["background_photo"],
    build: (W, H, c, s, b) => {
      const m = M(W, H), o = orient(W, H), bandH = H * (o === "land" ? 0.34 : o === "port" ? 0.3 : 0.36);
      const L: Layer[] = [c.background_asset_id ? ({ ...bgPhoto(c.background_asset_id, s, "bottom", 0.0, c.background_is_ai), scrim: undefined } as Layer) : bgFlat(s)];
      L.push(rect({ x: 0, y: H - bandH, w: W, h: bandH }, "#101315", 0, 0.84));
      const cs = fs(W, H, 0.03), ch = Math.round(cs * 2.3);
      const ctaText = c.cta ? (c.hotline ? `${c.cta} · ${c.hotline}` : c.cta) : null;
      if (o === "land") {
        // Ngang: tiêu đề trái, CTA phải (cho phép 2 dòng).
        const tw = W * 0.6;
        L.push(text("headline", c.headline, { x: m, y: H - bandH + m * 0.6, w: tw, h: bandH * 0.55 }, fs(W, H, 0.058), "#ffffff"));
        if (c.subheadline) L.push(text("subheadline", c.subheadline, { x: m, y: H - bandH + m * 0.6 + bandH * 0.56, w: tw, h: bandH * 0.3 }, fs(W, H, 0.03), "#d6dbd8"));
        if (ctaText) L.push(text("cta", ctaText, { x: W - m - W * 0.3, y: H - bandH / 2 - ch * 0.8, w: W * 0.3, h: ch * 1.6 }, cs, onFill(b.accent), { weight: "Bold", align: "center", lh: 1.15, bg: { color: b.accent, radius: Math.round(ch / 2), pad: Math.round(cs * 0.5), opacity: 1 } }));
      } else {
        // Vuông/dọc: tiêu đề → phụ đề → CTA xếp dọc trong dải.
        const y0 = H - bandH + m * 0.6, avail = bandH - m * 1.2 - (ctaText ? ch + m * 0.4 : 0);
        L.push(text("headline", c.headline, { x: m, y: y0, w: W - 2 * m, h: avail * (c.subheadline ? 0.66 : 1) }, fs(W, H, 0.058), "#ffffff"));
        if (c.subheadline) L.push(text("subheadline", c.subheadline, { x: m, y: y0 + avail * 0.68, w: W - 2 * m, h: avail * 0.32 }, fs(W, H, 0.03), "#d6dbd8"));
        if (ctaText) L.push(text("cta", ctaText, { x: m, y: H - m * 0.6 - ch, w: Math.min(W - 2 * m, Math.round(base(W, H) * 0.7)), h: ch }, cs, onFill(b.accent), { weight: "Bold", bg: { color: b.accent, radius: Math.round(ch / 2), pad: Math.round(cs * 0.6), opacity: 1 } }));
      }
      L.push(logo(m, m, logoW(W, H), true));
      return L;
    } },
  { id: "application-inset", name: "Ứng dụng + sản phẩm (inset)", use: "Hệ thống báo cháy, BMS, tòa nhà", default_style: "infrastructure", modes: ["ad_design", "variant"], needs: ["product", "background_photo"],
    build: (W, H, c, s, b) => {
      const m = M(W, H), o = orient(W, H), L: Layer[] = [c.background_asset_id ? bgPhoto(c.background_asset_id, s, o === "land" ? "left" : "top", 0.62, c.background_is_ai) : bgFlat(s)];
      const top = m + Math.round(Math.min(W, H) * 0.2 * LOGO_RATIO) + m;
      if (c.background_is_ai) L.push(text("label", "Ảnh minh họa", { x: W - m - W * 0.25, y: m, w: W * 0.25, h: fs(W, H, 0.02) * 2 }, fs(W, H, 0.018), "#ffffff", { align: "right" }));
      L.push(text("headline", c.headline, { x: m, y: top, w: o === "land" ? W * 0.5 : W - 2 * m, h: H * 0.2 }, fs(W, H, 0.07), s.palette.ink));
      if (c.subheadline) L.push(text("subheadline", c.subheadline, { x: m, y: top + H * 0.21, w: o === "land" ? W * 0.5 : W - 2 * m, h: H * 0.1 }, fs(W, H, 0.032), s.palette.muted));
      if (c.product) { const zone = o === "land" ? { x: W * 0.56, y: H * 0.42, w: W * 0.44 - m, h: H * 0.5 - m } : { x: W * 0.35, y: H * 0.55, w: W * 0.65 - m, h: H * 0.3 }; L.push(rect({ x: zone.x - m * 0.4, y: zone.y - m * 0.4, w: zone.w + m * 0.8, h: zone.h + m * 0.8 }, "#ffffff", 18, 0.92)); L.push(fitProduct(c.product, zone)); }
      L.push(...brandBlock(W, H, s, b, c, { ctaW: o === "land" ? W * 0.48 : W - 2 * m }));
      return L;
    } },
  { id: "education-tip", name: "Kiến thức ngành (thẻ hỏi–đáp)", use: "Content giáo dục kỹ thuật", default_style: "technical-education", modes: ["ad_design", "from_article"], needs: [],
    build: (W, H, c, s, b) => {
      const m = M(W, H), o = orient(W, H), L: Layer[] = [bgFlat(s)];
      const top = m + Math.round(Math.min(W, H) * 0.2 * LOGO_RATIO) + m;
      if (c.badge) L.push(text("label", c.badge, { x: m, y: top, w: W * 0.6, h: fs(W, H, 0.03) * 2.2 }, fs(W, H, 0.026), accentText(b.accent, s), { weight: "Bold" }));
      L.push(text("headline", c.headline, { x: m, y: top + fs(W, H, 0.03) * 2.5, w: o === "land" && c.product ? W * 0.55 : W - 2 * m, h: H * 0.22 }, fs(W, H, 0.068), s.palette.ink));
      const body = [c.subheadline, ...(c.features ?? [])].filter(Boolean).slice(0, 3).join("\n");
      if (body) L.push(text("body", body, { x: m, y: top + H * 0.32, w: o === "land" && c.product ? W * 0.55 : W - 2 * m, h: H * 0.32 }, fs(W, H, 0.032), s.palette.ink, { lh: 1.4 }));
      if (c.product) L.push(fitProduct(c.product, o === "land" ? { x: W * 0.62, y: H * 0.3, w: W * 0.38 - m, h: H * 0.5 } : { x: W * 0.3, y: H * 0.66, w: W * 0.7 - m, h: H * 0.2 }));
      L.push(...brandBlock(W, H, s, b, c));
      return L;
    } },
  { id: "selection-guide", name: "Hướng dẫn chọn sản phẩm (các bước)", use: "Hướng dẫn lựa chọn", default_style: "smart-building", modes: ["infographic", "from_article"], needs: ["steps"],
    build: (W, H, c, s, b) => {
      const m = M(W, H), L: Layer[] = [bgFlat(s)];
      const top = m + Math.round(Math.min(W, H) * 0.2 * LOGO_RATIO) + m;
      L.push(text("headline", c.headline, { x: m, y: top, w: W - 2 * m, h: H * 0.14 }, fs(W, H, 0.06), s.palette.ink));
      const steps = (c.steps ?? c.features ?? []).slice(0, 4);
      const area = { y: top + H * 0.17, h: H - top - H * 0.17 - m * 2.5 - fs(W, H, 0.032) * 2.3 };
      const rh = area.h / Math.max(1, steps.length);
      steps.forEach((t, i) => {
        const y = area.y + i * rh, n = fs(W, H, 0.045);
        L.push(rect({ x: m, y: y + rh * 0.1, w: n * 1.6, h: n * 1.6 }, b.accent, n * 0.8));
        L.push(text("label", String(i + 1), { x: m, y: y + rh * 0.1 + n * 0.2, w: n * 1.6, h: n * 1.3 }, n, onFill(b.accent), { weight: "ExtraBold", align: "center" }));
        L.push(text("feature", t, { x: m + n * 2.2, y: y + rh * 0.05, w: W - 2 * m - n * 2.2, h: rh * 0.88 }, fs(W, H, 0.032), s.palette.ink, { weight: "SemiBold" }));
      });
      L.push(...brandBlock(W, H, s, b, c));
      return L;
    } },
  { id: "promo-approved", name: "Khuyến mại (nội dung đã phê duyệt)", use: "Khuyến mại có văn bản duyệt", default_style: "dark-premium", modes: ["ad_design"], needs: [],
    build: (W, H, c, s, b) => {
      const m = M(W, H), o = orient(W, H), L: Layer[] = [bgFlat(s)];
      const top = m + Math.round(Math.min(W, H) * 0.2 * LOGO_RATIO) + m * 1.4;
      if (c.badge) L.push(text("label", c.badge, { x: m, y: top, w: W * 0.5, h: fs(W, H, 0.034) * 2.2 }, fs(W, H, 0.03), onFill(b.accent), { weight: "Bold", bg: { color: b.accent, radius: 8, pad: 10, opacity: 1 } }));
      L.push(text("headline", c.headline, { x: m, y: top + fs(W, H, 0.034) * 2.8, w: o === "land" && c.product ? W * 0.55 : W - 2 * m, h: H * 0.24 }, fs(W, H, 0.08), s.palette.ink));
      if (c.promo_validity) L.push(text("caption", c.promo_validity, { x: m, y: top + H * 0.36, w: W - 2 * m, h: fs(W, H, 0.024) * 2.2 }, fs(W, H, 0.024), s.palette.muted));
      if (c.product) L.push(fitProduct(c.product, o === "land" ? { x: W * 0.6, y: H * 0.2, w: W * 0.4 - m, h: H * 0.6 } : { x: m, y: H * 0.5, w: W - 2 * m, h: H * 0.3 }));
      L.push(...brandBlock(W, H, s, b, c));
      return L;
    } },
  { id: "cta-banner", name: "Banner CTA (Google Display / website)", use: "Display, banner web", default_style: "minimal-corporate", modes: ["ad_design", "variant"], needs: [],
    build: (W, H, c, s, b) => {
      const m = M(W, H), o = orient(W, H), L: Layer[] = [bgFlat(s)];
      L.push(rect({ x: 0, y: 0, w: Math.max(6, Math.round(W * 0.008)), h: H }, b.accent));
      const lw = Math.max(LOGO_MIN_W, Math.round(Math.min(W, H) * 0.22));
      L.push(logo(m, m, lw, s.palette.dark));
      const tx = o === "land" ? m : m, ty = m * 2 + lw * LOGO_RATIO, tw = o === "land" ? (c.product ? W * 0.5 : W * 0.7) : W - 2 * m;
      L.push(text("headline", c.headline, { x: tx, y: ty, w: tw, h: H * (o === "land" ? 0.36 : 0.2) }, fs(W, H, o === "land" ? 0.085 : 0.075), s.palette.ink));
      if (c.product) L.push(fitProduct(c.product, o === "land" ? { x: W * 0.56, y: m, w: W * 0.44 - m, h: H - 2 * m } : { x: m, y: H * 0.42, w: W - 2 * m, h: H * 0.36 }));
      if (c.cta) { const size = fs(W, H, o === "land" ? 0.045 : 0.034), h = size * 2.2; L.push(text("cta", c.cta, { x: tx, y: H - m - h, w: Math.min(tw, W * 0.45), h }, size, onFill(b.accent), { weight: "Bold", align: "center", bg: { color: b.accent, radius: Math.round(h / 2), pad: Math.round(size * 0.5), opacity: 1 } })); }
      return L;
    } },
  { id: "photo-edit", name: "Chỉnh sửa ảnh có sẵn (ảnh gốc + logo + chú thích)", use: "Mode 02: giữ nguyên ảnh thật, thêm logo/chú thích", default_style: "minimal-corporate", modes: ["edit"], needs: ["background_photo"],
    build: (W, H, c, s, b) => {
      const m = M(W, H), lw = logoW(W, H);
      const L: Layer[] = [c.background_asset_id ? ({ ...bgPhoto(c.background_asset_id, s, "bottom", 0, c.background_is_ai), scrim: undefined } as Layer) : bgFlat(s), logo(m, m, lw, true)];
      if (c.headline) { const size = fs(W, H, 0.05), h = Math.round(size * 2.6); L.push(text("headline", c.headline, { x: m, y: H - m - h, w: W - 2 * m, h }, size, "#ffffff", { weight: "Bold", bg: { color: "#101315", radius: Math.round(size * 0.4), pad: Math.round(size * 0.5), opacity: 0.72 } })); }
      if (c.cta) L.push(...brandBlock(W, H, s, b, c).filter((l) => l.type === "text").map((l) => ({ ...l, y: (l as { y: number }).y - (c.headline ? Math.round(fs(W, H, 0.05) * 3) : 0) }) as Layer));
      return L;
    } },
];
export const TEMPLATE_BY_ID = Object.fromEntries(TEMPLATES.map((t) => [t.id, t])) as Record<string, TemplateDef>;

function round(b: { x: number; y: number; w: number; h: number }) { return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) }; }

/** Dựng tài liệu lớp từ template ở kích thước W×H. Bố cục tính lại theo tỉ lệ, không kéo giãn. */
export function buildDoc(templateId: string, W: number, H: number, content: TemplateContent, o: { styleId?: string | null; brand: { dark: string; accent: string }; sku?: string | null; channel?: string | null; conceptId?: string | null; briefId?: string | null; safeArea?: number }): DesignDoc {
  const t = TEMPLATE_BY_ID[templateId];
  if (!t) throw new Error(`Template không tồn tại: ${templateId}`);
  const s = styleOf(o.styleId ?? t.default_style);
  seq = 0;
  const layers = t.build(W, H, content, s, o.brand).filter((l) => l.type !== "text" || l.text.trim().length > 0);
  return { schema: 1, width: W, height: H, template_id: t.id, style_id: s.id, safe_area: o.safeArea ?? 0.06, layers,
    meta: { sku: o.sku ?? content.product?.sku ?? null, channel: o.channel ?? null, concept_id: o.conceptId ?? null, headline: content.headline, brief_id: o.briefId ?? null } };
}

/** Template dùng được với dữ liệu hiện có (thiếu sản phẩm/ảnh nền/bảng MES → không gợi ý). */
export function eligibleTemplates(have: { product: boolean; background_photo: boolean; spec: boolean; diagram: boolean; features: boolean; steps: boolean }): TemplateDef[] {
  return TEMPLATES.filter((t) => t.needs.every((n) => have[n]));
}
