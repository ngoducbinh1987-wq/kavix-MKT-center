/* Dựng tài liệu lớp → ảnh phẳng PNG (sharp/libvips, tất định: cùng tài liệu + cùng tệp nguồn = cùng sha256).
   Chữ dựng bằng Pango với tệp phông Be Vietnam Pro (đủ dấu tiếng Việt), đo kích thước thật để phát hiện tràn chữ.
   Sản phẩm (PRODUCT LOCK) được ghép từ ĐIỂM ẢNH GỐC bằng code; renderer xuất kèm "tấm sản phẩm" để đối chiếu sau dựng (fidelity.ts). */
import sharp, { type Sharp, type Blend, type OverlayOptions } from "sharp";
import fs from "node:fs";
import type { DesignDoc, Layer, TextLayerT, ProductLayerT, BackgroundLayerT } from "./types";
import { LOGO_RATIO } from "./types";
import { autoMask, contrastRatio, luminanceHex, regionLuminance } from "./imaging";
import { fontFile, LOGO_FILE } from "./storage";

export type AssetLoader = (assetId: string) => Promise<Buffer>;
export interface TextReport { id: string; role: string; requested_size: number; final_size: number; overflow: boolean; box: Box; drawn: Box; contrast: number | null; mobile_px: number; need: number; adjusted?: string }
export interface ProductReport { id: string; sku: string | null; asset_id: string; mask: "uploaded" | "alpha" | "auto_uniform_bg" | "none"; mask_confidence: number; src_box: Box; drawn: Box; scale: number; rotate: number; flip: boolean; plate: Buffer; alpha: Buffer; warnings: string[] }
export interface RenderReport { width: number; height: number; texts: TextReport[]; products: ProductReport[]; boxes: { id: string; type: string; box: Box }[]; logo: { id: string; box: Box; panel: boolean; bg_luminance: number }[]; warnings: string[]; render_ms: number }
type Box = { x: number; y: number; w: number; h: number };
type Raw = { data: Buffer; width: number; height: number; channels: number };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const hexRgb = (h: string) => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) });

async function toRaw(p: Sharp): Promise<Raw> {
  const { data, info } = await p.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}
const fromRaw = (r: Raw) => sharp(r.data, { raw: { width: r.width, height: r.height, channels: r.channels as 4 } });

/** Ghép nhiều lớp con lên canvas (giữ trong khung; phần vượt khung bị cắt đúng như ảnh thật). */
async function composite(base: Raw, items: { input: Buffer; left: number; top: number; blend?: Blend }[]): Promise<Raw> {
  const ok: OverlayOptions[] = [];
  for (const it of items) {
    const m = await sharp(it.input).metadata();
    let input = it.input, left = Math.round(it.left), top = Math.round(it.top);
    const w = m.width ?? 0, h = m.height ?? 0;
    // Cắt phần nằm ngoài canvas (sharp không cho overlay vượt khung).
    const x0 = Math.max(0, -left), y0 = Math.max(0, -top), x1 = Math.min(w, base.width - left), y1 = Math.min(base.height - top, h);
    if (x1 <= x0 || y1 <= y0) continue;
    if (x0 > 0 || y0 > 0 || x1 < w || y1 < h) { input = await sharp(input).extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }).png().toBuffer(); left += x0; top += y0; }
    ok.push({ input, left, top, blend: it.blend });
  }
  if (!ok.length) return base;
  return toRaw(fromRaw(base).composite(ok));
}

async function background(l: BackgroundLayerT | undefined, W: number, H: number, load: AssetLoader): Promise<Raw> {
  if (!l || !l.visible) return toRaw(sharp({ create: { width: W, height: H, channels: 4, background: "#ffffff" } }));
  let p: Sharp;
  if (l.kind === "image" && l.asset_id) {
    let img = sharp(await load(l.asset_id)).rotate();
    if (l.crop) img = sharp(await img.extract({ left: Math.max(0, Math.round(l.crop.x)), top: Math.max(0, Math.round(l.crop.y)), width: Math.round(l.crop.w), height: Math.round(l.crop.h) }).toBuffer());
    p = img.resize(W, H, { fit: "cover", position: "centre" });
    if (l.adjust) p = p.modulate({ brightness: l.adjust.brightness, saturation: l.adjust.saturation }).linear(l.adjust.contrast, 128 * (1 - l.adjust.contrast));
    if (l.blur > 0.3) p = p.blur(l.blur);
    p = sharp(await p.png().toBuffer());
  } else if (l.kind === "gradient" && l.gradient) {
    const a = ((l.gradient.angle ?? 135) * Math.PI) / 180, x2 = 50 + Math.cos(a) * 50, y2 = 50 + Math.sin(a) * 50;
    p = sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><linearGradient id="g" x1="${100 - x2}%" y1="${100 - y2}%" x2="${x2}%" y2="${y2}%"><stop offset="0" stop-color="${l.gradient.from}"/><stop offset="1" stop-color="${l.gradient.to}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`));
  } else p = sharp({ create: { width: W, height: H, channels: 4, background: l.color ?? "#ffffff" } });
  let raw = await toRaw(p);
  if (l.scrim && l.scrim.opacity > 0) {
    const d = l.scrim.direction;
    const grad = d === "full" ? `<rect width="100%" height="100%" fill="${l.scrim.color}" fill-opacity="${l.scrim.opacity}"/>`
      : `<defs><linearGradient id="s" x1="${d === "right" ? 1 : 0}" y1="${d === "bottom" ? 1 : 0}" x2="${d === "left" ? 1 : d === "right" ? 0 : 0}" y2="${d === "top" ? 1 : d === "bottom" ? 0 : 0}"><stop offset="0" stop-color="${l.scrim.color}" stop-opacity="${l.scrim.opacity}"/><stop offset="0.75" stop-color="${l.scrim.color}" stop-opacity="${l.scrim.opacity * 0.35}"/><stop offset="1" stop-color="${l.scrim.color}" stop-opacity="0"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#s)"/>`;
    raw = await composite(raw, [{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${grad}</svg>`), left: 0, top: 0 }]);
  }
  return raw;
}

/** Dựng một đoạn chữ bằng Pango; trả ảnh RGBA + kích thước thật. */
export async function renderText(t: string, o: { size: number; weight: TextLayerT["weight"]; color: string; width: number; align: TextLayerT["align"]; lineHeight: number }) {
  const font = `Be Vietnam Pro${o.weight === "Regular" ? "" : " " + o.weight} ${Math.round(o.size)}`;
  const spacing = Math.max(0, Math.round(o.size * (o.lineHeight - 1.18)));
  const r = await sharp({ text: { text: `<span foreground="${o.color}">${esc(t)}</span>`, font, fontfile: fontFile(o.weight), width: Math.max(20, Math.round(o.width)), rgba: true, dpi: 72, align: o.align === "center" ? "centre" : o.align, wrap: "word-char", spacing } })
    .png().toBuffer({ resolveWithObject: true });
  return { png: r.data, w: r.info.width, h: r.info.height };
}

async function textLayer(l: TextLayerT, canvas: Raw, W: number): Promise<{ items: { input: Buffer; left: number; top: number }[]; rep: TextReport }> {
  const pad = l.bg ? l.bg.pad : 0;
  const innerW = l.w - 2 * pad, innerH = l.h - 2 * pad;
  let size = l.size, out = await renderText(l.text, { size, weight: l.weight, color: l.color, width: innerW, align: l.align, lineHeight: l.line_height });
  const min = l.min_size ?? Math.max(10, l.size * 0.6);
  while (l.fit && (out.h > innerH || out.w > innerW + 1) && size > min) {
    size = Math.max(min, Math.floor(size * 0.92));
    out = await renderText(l.text, { size, weight: l.weight, color: l.color, width: innerW, align: l.align, lineHeight: l.line_height });
  }
  const overflow = out.h > innerH + 1 || out.w > innerW + 1;
  const items: { input: Buffer; left: number; top: number }[] = [];
  const fgL = luminanceHex(l.color);
  const lightText = contrastRatio(fgL, 0) >= contrastRatio(fgL, 1);   // chữ sáng → nền tối, và ngược lại
  // Chuẩn tương phản: chữ lớn (≥ 24 px đậm hoặc ≥ 32 px) 3:1, còn lại 4,5:1.
  const need = (size >= 32 || (size >= 24 && l.weight !== "Regular")) ? 3 : 4.5;
  let bgSpec = l.bg, adjusted: string | undefined;
  let padX = pad, padY = pad;
  if (!bgSpec && l.auto_contrast) {
    const probeX = l.align === "center" ? l.x + (l.w - out.w) / 2 : l.align === "right" ? l.x + l.w - out.w : l.x;
    const under = regionLuminance(canvas, { x: probeX, y: l.y, w: out.w, h: out.h });
    const c0 = contrastRatio(fgL, under.mean);
    // Nền không đồng đều (ảnh): xét cả vùng sáng/tối nhất của nền dưới chữ.
    const worst = Math.min(c0, contrastRatio(fgL, lightText ? under.p90 : under.p10));
    if (worst < need) {
      const pill = lightText ? "#000000" : "#ffffff", pL = lightText ? 0 : 1;
      let a = 0.45;
      while (a < 0.92 && contrastRatio(fgL, (lightText ? under.p90 : under.p10) * (1 - a) + pL * a) < need) a += 0.05;
      padX = Math.round(size * 0.45); padY = Math.round(size * 0.25);
      bgSpec = { color: pill, radius: Math.round(size * 0.3), pad: padX, opacity: Math.round(a * 100) / 100 };
      adjusted = `Tự thêm nền ${pill === "#000000" ? "tối" : "sáng"} ${Math.round(a * 100)}% sau chữ để đạt tương phản ${need}:1`;
    }
  }
  let bw = out.w + 2 * padX;
  const bh = out.h + 2 * padY;
  let bx = l.align === "center" ? l.x + (l.w - bw) / 2 : l.align === "right" ? l.x + l.w - bw : l.x;
  let by = l.role === "cta" || l.bg ? l.y + Math.max(0, (l.h - bh) / 2) : l.y;
  if (bgSpec) {
    if (l.role === "cta" && l.bg) { bw = Math.max(bw, Math.min(l.w, bw + pad * 2)); bx = l.align === "center" ? l.x + (l.w - bw) / 2 : l.align === "right" ? l.x + l.w - bw : l.x; }
    if (l.bg) { by = l.y + Math.max(0, (l.h - bh) / 2); } else { bx -= l.align === "left" ? padX : 0; by -= padY; }
    items.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(bw)}" height="${Math.round(bh)}"><rect width="100%" height="100%" rx="${bgSpec.radius}" ry="${bgSpec.radius}" fill="${bgSpec.color}" fill-opacity="${bgSpec.opacity * l.opacity}"/></svg>`), left: bx, top: by });
  }
  const tx = bgSpec ? bx + (bw - out.w) / 2 : l.align === "center" ? l.x + (l.w - out.w) / 2 : l.align === "right" ? l.x + l.w - out.w : l.x;
  const ty = bgSpec ? by + (bh - out.h) / 2 : by;
  let png = out.png;
  if (l.opacity < 1) png = await sharp(png).ensureAlpha(l.opacity).png().toBuffer();
  items.push({ input: png, left: tx, top: ty });
  const drawn = { x: Math.round(bgSpec ? bx : tx), y: Math.round(bgSpec ? by : ty), w: Math.round(bgSpec ? bw : out.w), h: Math.round(bgSpec ? bh : out.h) };
  let bgL: number;
  if (bgSpec) {
    const under = regionLuminance(canvas, { x: tx, y: ty, w: out.w, h: out.h });
    const base = lightText ? under.p90 : under.p10;
    bgL = bgSpec.opacity >= 0.999 ? luminanceHex(bgSpec.color) : base * (1 - bgSpec.opacity) + luminanceHex(bgSpec.color) * bgSpec.opacity;
  } else bgL = regionLuminance(canvas, { x: tx, y: ty, w: out.w, h: out.h }).mean;
  return { items, rep: { id: l.id, role: l.role, requested_size: l.size, final_size: size, overflow, box: { x: l.x, y: l.y, w: l.w, h: l.h }, drawn, contrast: Math.round(contrastRatio(fgL, bgL) * 100) / 100, mobile_px: Math.round((size * 360) / W * 10) / 10, need, adjusted } };
}

/** Tách sản phẩm khỏi ảnh gốc bằng mặt nạ (tải lên / alpha / tự động nền trơn), cắt theo khung bao. */
export async function productCutout(orig: Buffer, mask: Buffer | null): Promise<{ png: Buffer; box: Box; method: ProductReport["mask"]; confidence: number }> {
  const meta = await sharp(orig).rotate().metadata();
  const W = meta.autoOrient?.width ?? meta.width ?? 0, H = meta.autoOrient?.height ?? meta.height ?? 0;
  let alpha: Buffer | null = null, method: ProductReport["mask"] = "none", confidence = 0, box: Box = { x: 0, y: 0, w: W, h: H };
  if (mask) {
    alpha = await sharp(mask).rotate().resize(W, H, { fit: "fill" }).greyscale().extractChannel(0).raw().toBuffer();
    method = "uploaded"; confidence = 0.95;
  } else {
    const a = await autoMask(orig);
    if (a) { alpha = await sharp(a.mask).extractChannel(0).raw().toBuffer(); method = a.method; confidence = a.confidence; box = a.bbox; }
  }
  if (alpha && method === "uploaded") {
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (alpha[y * W + x] > 127) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 >= 0) box = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
  const rgb = await sharp(orig).rotate().removeAlpha().raw().toBuffer();
  const rgba = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) { rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1]; rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = alpha ? alpha[i] : 255; }
  const png = await sharp(rgba, { raw: { width: W, height: H, channels: 4 } }).extract({ left: box.x, top: box.y, width: box.w, height: box.h }).png().toBuffer();
  return { png, box, method, confidence };
}

/** Biến đổi tấm sản phẩm (đổi cỡ giữ tỉ lệ, lật, xoay) — dùng chung cho dựng và đối chiếu. */
export async function transformProduct(cut: Buffer, l: Pick<ProductLayerT, "w" | "h" | "flip" | "rotate">): Promise<{ png: Buffer; w: number; h: number; scale: number }> {
  const m = await sharp(cut).metadata();
  const sw = m.width ?? 1, sh = m.height ?? 1;
  const scale = Math.min(l.w / sw, l.h / sh);
  const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
  let p = sharp(cut).resize(w, h, { fit: "fill", kernel: "lanczos3" });
  if (l.flip) p = p.flop();
  let png = await p.png().toBuffer();
  if (Math.abs(l.rotate) > 0.01) png = await sharp(png).rotate(l.rotate, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const mm = await sharp(png).metadata();
  return { png, w: mm.width ?? w, h: mm.height ?? h, scale };
}

async function productLayer(l: ProductLayerT, load: AssetLoader, W: number, H: number) {
  const warnings: string[] = [];
  const orig = await load(l.asset_id);
  const mask = l.mask_asset_id ? await load(l.mask_asset_id) : null;
  const cut = await productCutout(orig, mask);
  if (cut.method === "none") warnings.push("Không tách được nền sản phẩm (nền ảnh gốc không đồng nhất, chưa có mặt nạ) — dùng nguyên khung ảnh gốc");
  const t = await transformProduct(cut.png, l);
  if (t.scale > 1.05) warnings.push(`Sản phẩm bị phóng to ${Math.round(t.scale * 100)}% so với ảnh gốc — chi tiết nhỏ có thể mờ`);
  const left = Math.round(l.x + (l.w - t.w) / 2), top = Math.round(l.y + (l.h - t.h) / 2);
  const items: { input: Buffer; left: number; top: number }[] = [];
  if (l.shadow && l.shadow.opacity > 0) {
    const a = await sharp(t.png).extractChannel(3).toBuffer();
    const sh = await sharp({ create: { width: t.w, height: t.h, channels: 3, background: "#000000" } }).joinChannel(await sharp(a).linear(l.shadow.opacity, 0).toBuffer(), { raw: undefined }).png().toBuffer().catch(async () => null);
    if (sh) {
      const pad = Math.ceil(l.shadow.blur * 2);
      const blurred = await sharp(sh).extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } }).blur(Math.max(0.3, l.shadow.blur / 2)).png().toBuffer();
      items.push({ input: blurred, left: left - pad, top: top - pad + l.shadow.dy });
    }
  }
  items.push({ input: t.png, left, top });
  // Tấm sản phẩm riêng (W×H, trong suốt ngoài sản phẩm) — chuẩn để đối chiếu sau khi ghép.
  const plate = await toRaw(sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: await clip(t.png, left, top, W, H), left: Math.max(0, left), top: Math.max(0, top) }]));
  const alpha = Buffer.alloc(W * H);
  for (let i = 0; i < W * H; i++) alpha[i] = plate.data[i * 4 + 3];
  return { items, rep: { id: l.id, sku: l.sku, asset_id: l.asset_id, mask: cut.method, mask_confidence: cut.confidence, src_box: cut.box, drawn: { x: left, y: top, w: t.w, h: t.h }, scale: Math.round(t.scale * 1000) / 1000, rotate: l.rotate, flip: l.flip, plate: plate.data, alpha, warnings } as ProductReport };
}
async function clip(png: Buffer, left: number, top: number, W: number, H: number): Promise<Buffer> {
  const m = await sharp(png).metadata();
  const x0 = Math.max(0, -left), y0 = Math.max(0, -top), x1 = Math.min(m.width ?? 0, W - left), y1 = Math.min(m.height ?? 0, H - top);
  if (x1 <= x0 || y1 <= y0) return sharp({ create: { width: 1, height: 1, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  return sharp(png).extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }).png().toBuffer();
}

const CORE_COLORS: Record<string, string> = { "trắng": "#f4f4f2", "nâu": "#7a4a2b", "đen": "#232323", "đỏ": "#c62828", "vàng": "#f2c230", "xám": "#8d8f8e", "cam": "#e8772e", "xanh dương": "#1f5fbf", "xanh lá": "#2e8b3d", "xanh lá cây": "#2e8b3d", "tím": "#6d3fa0", "hồng": "#e58fb0" };
const MAT: Record<string, string> = { SIL: "Cao su silicone", LSZH: "LSZH", "FR-PVC": "FR-PVC", PVC: "PVC", HDPE: "HDPE", BC: "Đồng trần", TC: "Đồng mạ thiếc", TCCA: "TCCA" };

/** Sơ đồ mặt cắt cáp dựng bằng SVG từ dữ liệu MES. Màu vỏ theo mã RAL KHÔNG quy đổi HEX: vẽ màu trung tính + ghi mã RAL. */
async function diagramLayer(l: Extract<Layer, { type: "diagram" }>) {
  const s = l.spec, W = Math.round(l.w), H = Math.round(l.h);
  const dW = l.labels ? Math.round(W * 0.48) : W;
  const R = Math.min(dW, H) * 0.44, cx = dW / 2, cy = H / 2;
  const sheathR = R, foilR = s.shield ? R * 0.86 : 0, innerR = s.shield ? R * 0.82 : R * 0.86;
  const n = s.cores, coreR = n === 1 ? innerR * 0.7 : Math.min(innerR * 0.42, (innerR * Math.PI) / (n + 1.2)), ringR = n === 1 ? 0 : innerR - coreR * 1.08;
  const conductorR = coreR * 0.58;
  const conductorFill = s.conductor === "TC" ? "#c9c9c4" : "#c27c48";
  const parts: string[] = [];
  parts.push(`<circle cx="${cx}" cy="${cy}" r="${sheathR}" fill="#8a8f8c" stroke="#3a3d3c" stroke-width="2"/>`);
  parts.push(`<circle cx="${cx}" cy="${cy}" r="${sheathR * 0.93}" fill="#e9ecea"/>`);
  if (s.shield) parts.push(`<circle cx="${cx}" cy="${cy}" r="${foilR}" fill="none" stroke="#b9c2c8" stroke-width="${Math.max(3, R * 0.035)}"/><circle cx="${cx}" cy="${cy}" r="${foilR}" fill="none" stroke="#6f7a81" stroke-width="1" stroke-dasharray="4 3"/>`);
  const coreCenters: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(a) * ringR, y = cy + Math.sin(a) * ringR;
    coreCenters.push({ x, y });
    const name = (s.core_colors[i] ?? "").toLowerCase().trim();
    parts.push(`<circle cx="${x}" cy="${y}" r="${coreR}" fill="${CORE_COLORS[name] ?? "#b0b3b1"}" stroke="#2b2b2b" stroke-width="1.5"/>`);
    parts.push(`<circle cx="${x}" cy="${y}" r="${conductorR}" fill="${conductorFill}" stroke="#6b3e1f" stroke-width="1"/>`);
  }
  if (s.drain_wires > 0 && s.shield) {
    const a = n > 1 ? Math.PI / n - Math.PI / 2 : Math.PI / 4; const dr = Math.max(4, R * 0.05);
    parts.push(`<circle cx="${cx + Math.cos(a) * (foilR - dr * 1.6)}" cy="${cy + Math.sin(a) * (foilR - dr * 1.6)}" r="${dr}" fill="#d0d4d6" stroke="#55606a" stroke-width="1"/>`);
  }
  const labels: { text: string; px: number; py: number }[] = [];
  if (l.labels) {
    const at = (r: number, deg: number) => ({ px: cx + Math.cos((deg * Math.PI) / 180) * r, py: cy + Math.sin((deg * Math.PI) / 180) * r });
    labels.push({ text: `Vỏ: ${MAT[s.sheath ?? ""] ?? s.sheath ?? "chưa xác định"}${s.sheath_color ? ` (${s.sheath_color})` : ""}`, ...at(sheathR * 0.97, -40) });
    if (s.shield) labels.push({ text: `Chống nhiễu: băng AL/PET`, ...at(foilR, -15) });
    if (s.shield && s.drain_wires > 0) labels.push({ text: `Dây thoát nhiễu: ${s.drain_wires} sợi`, ...at(foilR - R * 0.08, 10) });
    labels.push({ text: `Cách điện: ${MAT[s.insulation ?? ""] ?? s.insulation ?? "chưa xác định"}`, ...(coreCenters[0] ? { px: coreCenters[0].x + coreR * 0.8, py: coreCenters[0].y } : at(innerR, 35)) });
    labels.push({ text: `Ruột dẫn: ${MAT[s.conductor ?? ""] ?? s.conductor ?? "chưa xác định"}`, ...(coreCenters[0] ? { px: coreCenters[0].x, py: coreCenters[0].y } : at(0, 0)) });
    labels.push({ text: `${s.cores} lõi${s.core_colors.length ? ` · ${s.core_colors.join(", ")}` : ""}`, ...(coreCenters[n - 1] ? { px: coreCenters[n - 1].x, py: coreCenters[n - 1].y + coreR } : at(0, 0)) });
  }
  const items: { input: Buffer; left: number; top: number }[] = [];
  const lx = dW + W * 0.04, lw = W - lx;
  const rowH = H / Math.max(labels.length, 1);
  const lines: string[] = [];
  const texts: { input: Buffer; left: number; top: number }[] = [];
  for (let i = 0; i < labels.length; i++) {
    const r = await renderText(labels[i].text, { size: l.label_size, weight: "SemiBold", color: l.label_color, width: lw, align: "left", lineHeight: 1.2 });
    const ty = Math.round(i * rowH + (rowH - r.h) / 2);
    texts.push({ input: r.png, left: l.x + lx, top: l.y + ty });
    lines.push(`<polyline points="${labels[i].px},${labels[i].py} ${dW + W * 0.01},${ty + r.h / 2} ${lx - 6},${ty + r.h / 2}" fill="none" stroke="${l.label_color}" stroke-width="1.5"/><circle cx="${labels[i].px}" cy="${labels[i].py}" r="3.5" fill="${l.label_color}"/>`);
  }
  items.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join("")}${lines.join("")}</svg>`), left: l.x, top: l.y });
  return [...items, ...texts];
}

async function tableLayer(l: Extract<Layer, { type: "table" }>) {
  const rows = l.rows, items: { input: Buffer; left: number; top: number }[] = [];
  let size = l.size;
  const labelW = l.w * 0.36, valW = l.w - labelW - 12;
  for (let tries = 0; tries < 6; tries++) {
    items.length = 0;
    let y = 0;
    const svgLines: string[] = [];
    for (const [k, v] of rows) {
      const a = await renderText(k, { size, weight: "Regular", color: l.label_color, width: labelW, align: "left", lineHeight: 1.2 });
      const b = await renderText(v, { size, weight: "SemiBold", color: l.color, width: valW, align: "left", lineHeight: 1.2 });
      const rh = Math.max(a.h, b.h) + size * 0.7;
      items.push({ input: a.png, left: l.x, top: l.y + y + size * 0.35 }, { input: b.png, left: l.x + labelW + 12, top: l.y + y + size * 0.35 });
      y += rh;
      svgLines.push(`<line x1="0" y1="${y}" x2="${l.w}" y2="${y}" stroke="${l.line}" stroke-width="1"/>`);
    }
    const src = await renderText(`Nguồn: ${l.source}`, { size: Math.max(10, size * 0.6), weight: "Regular", color: l.label_color, width: l.w, align: "left", lineHeight: 1.2 });
    const total = y + size * 0.5 + src.h;
    if (total <= l.h || size <= 11) {
      items.push({ input: src.png, left: l.x, top: l.y + y + size * 0.5 });
      items.unshift({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(l.w)}" height="${Math.max(1, Math.round(y + 2))}">${svgLines.join("")}</svg>`), left: l.x, top: l.y });
      return { items, overflow: total > l.h, size };
    }
    size = Math.max(11, Math.floor(size * 0.88));
  }
  return { items, overflow: true, size };
}

/** Dựng toàn bộ tài liệu. */
export async function renderDoc(doc: DesignDoc, load: AssetLoader): Promise<{ png: Buffer; report: RenderReport }> {
  const t0 = Date.now();
  const W = doc.width, H = doc.height;
  const rep: RenderReport = { width: W, height: H, texts: [], products: [], boxes: [], logo: [], warnings: [], render_ms: 0 };
  const visible = doc.layers.filter((l) => l.visible);
  const bg = visible.find((l): l is BackgroundLayerT => l.type === "background");
  let canvas = await background(bg, W, H, load);
  for (const l of visible) {
    if (l.type === "background") continue;
    if (l.type === "shape") {
      const w = Math.round(l.w), h = Math.round(l.h), sw = l.stroke_width;
      const shape = l.shape === "circle" ? `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2 - sw}" ry="${h / 2 - sw}"` : l.shape === "line" ? `<line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}"` : `<rect x="${sw / 2}" y="${sw / 2}" width="${w - sw}" height="${h - sw}" rx="${l.radius}" ry="${l.radius}"`;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${shape} fill="${l.fill ?? "none"}" fill-opacity="${l.fill_opacity * l.opacity}" stroke="${l.stroke ?? "none"}" stroke-width="${l.shape === "line" ? Math.max(1, sw || h) : sw}"/></svg>`;
      canvas = await composite(canvas, [{ input: Buffer.from(svg), left: l.x, top: l.y }]);
    } else if (l.type === "image") {
      let p = sharp(await load(l.asset_id)).rotate().resize(Math.round(l.w), Math.round(l.h), { fit: l.fit, background: { r: 0, g: 0, b: 0, alpha: 0 } });
      if (l.radius > 0) p = sharp(await p.png().toBuffer()).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(l.w)}" height="${Math.round(l.h)}"><rect width="100%" height="100%" rx="${l.radius}"/></svg>`), blend: "dest-in" }]);
      canvas = await composite(canvas, [{ input: await p.png().toBuffer(), left: l.x, top: l.y }]);
    } else if (l.type === "product") {
      const r = await productLayer(l, load, W, H);
      canvas = await composite(canvas, r.items);
      rep.products.push(r.rep);
      rep.warnings.push(...r.rep.warnings);
    } else if (l.type === "logo") {
      const lw = Math.round(l.w), lh = Math.round(l.w * LOGO_RATIO);
      if (!fs.existsSync(LOGO_FILE())) { rep.warnings.push("Thiếu tệp logo gốc"); continue; }
      const lum = regionLuminance(canvas, { x: l.x, y: l.y, w: lw, h: lh }).mean;
      const panel = l.panel || lum < 0.6;      // nền tối/không đủ sáng → đặt logo gốc trên ô trắng (không đổi màu logo)
      if (panel && !l.panel) rep.warnings.push("Nền sau logo tối — đã đặt logo gốc trên ô trắng (chưa có bản logo nền tối được duyệt)");
      const logo = await sharp(LOGO_FILE()).resize({ width: lw, kernel: "lanczos3" }).png().toBuffer();
      if (panel) {
        const px = Math.round(lw * 0.08), py = Math.round(lh * 0.22);
        const pnl = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${lw + 2 * px}" height="${lh + 2 * py}"><rect width="100%" height="100%" rx="${Math.round(lh * 0.25)}" fill="#ffffff"/></svg>`)).composite([{ input: logo, left: px, top: py }]).png().toBuffer();
        canvas = await composite(canvas, [{ input: pnl, left: l.x - px, top: l.y - py }]);
        rep.logo.push({ id: l.id, box: { x: l.x - px, y: l.y - py, w: lw + 2 * px, h: lh + 2 * py }, panel: true, bg_luminance: Math.round(lum * 1000) / 1000 });
      } else {
        canvas = await composite(canvas, [{ input: logo, left: l.x, top: l.y, blend: "multiply" }]);
        rep.logo.push({ id: l.id, box: { x: l.x, y: l.y, w: lw, h: lh }, panel: false, bg_luminance: Math.round(lum * 1000) / 1000 });
      }
    } else if (l.type === "text") {
      const r = await textLayer(l, canvas, W);
      canvas = await composite(canvas, r.items);
      rep.texts.push(r.rep);
      if (r.rep.adjusted) rep.warnings.push(`${l.role}: ${r.rep.adjusted}`);
    } else if (l.type === "table") {
      const r = await tableLayer(l);
      canvas = await composite(canvas, r.items);
      rep.texts.push({ id: l.id, role: "table", requested_size: l.size, final_size: r.size, overflow: r.overflow, box: { x: l.x, y: l.y, w: l.w, h: l.h }, drawn: { x: l.x, y: l.y, w: l.w, h: l.h }, contrast: null, mobile_px: Math.round((r.size * 360) / W * 10) / 10, need: 4.5 });
    } else if (l.type === "diagram") {
      canvas = await composite(canvas, await diagramLayer(l));
    }
    const b = l.type === "logo" ? { x: l.x, y: l.y, w: l.w, h: l.w * LOGO_RATIO } : { x: l.x, y: l.y, w: l.w, h: l.h };
    rep.boxes.push({ id: l.id, type: l.type, box: b });
  }
  const png = await fromRaw(canvas).removeAlpha().png({ compressionLevel: 6 }).toBuffer();
  rep.render_ms = Date.now() - t0;
  return { png, report: rep };
}

export { hexRgb };
