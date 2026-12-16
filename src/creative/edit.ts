/* Chỉnh sửa tài liệu lớp: thao tác có cấu trúc (EditOp) + bộ hiểu lệnh tiếng Việt (không gọi AI) + AI dự phòng (A13) khi lệnh lạ.
   PRODUCT LOCK: lớp sản phẩm chỉ được dời / đổi cỡ giữ tỉ lệ / lật / ẩn — không lệnh nào đổi điểm ảnh, màu, kết cấu sản phẩm.
   "Chỉ chỉnh vùng đã chọn": khi có vùng chọn, thao tác chỉ áp vào lớp giao với vùng đó. Mọi thay đổi tạo PHIÊN BẢN MỚI (store.ts). */
import { z } from "zod";
import type { DesignDoc, Layer } from "./types";
import { LOGO_RATIO, intersects, layerBox } from "./types";
import { STYLE_BY_ID } from "./styles";

const Box = z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() });
export const EditOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("move"), target: z.string().max(40), x: z.number().optional(), y: z.number().optional(), dx: z.number().optional(), dy: z.number().optional() }),
  z.object({ op: z.literal("scale"), target: z.string().max(40), factor: z.number().min(0.2).max(3) }),
  z.object({ op: z.literal("set_text"), target: z.string().max(40), text: z.string().max(400) }),
  z.object({ op: z.literal("text_size"), target: z.string().max(40), factor: z.number().min(0.3).max(3) }),
  z.object({ op: z.literal("set_color"), target: z.string().max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/) }),
  z.object({ op: z.literal("visibility"), target: z.string().max(40), visible: z.boolean() }),
  z.object({ op: z.literal("lock"), target: z.string().max(40), locked: z.boolean() }),
  z.object({ op: z.literal("flip"), target: z.string().max(40) }),
  z.object({ op: z.literal("align"), target: z.string().max(40), side: z.enum(["left", "right", "center", "top", "bottom"]) }),
  z.object({ op: z.literal("background"), kind: z.enum(["color", "gradient", "image", "ai_prompt"]), color: z.string().optional(), to: z.string().optional(), asset_id: z.string().uuid().optional(), query: z.string().max(80).optional(), prompt: z.string().max(400).optional() }),
  z.object({ op: z.literal("style"), style_id: z.string().max(40) }),
  z.object({ op: z.literal("crop"), box: Box }),
  z.object({ op: z.literal("rotate"), target: z.string().max(40), deg: z.number().min(-180).max(180) }),
  z.object({ op: z.literal("order"), target: z.string().max(40), dir: z.enum(["up", "down", "top", "bottom"]) }),
]);
export type EditOpT = z.infer<typeof EditOp>;
/** target: id lớp, hoặc nhóm: "product" | "logo" | "headline" | "subheadline" | "cta" | "text" (mọi chữ) | "feature" | "selection". */

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
const pct = (s: string) => { const m = s.match(/(\d+(?:[.,]\d+)?)\s*%/); return m ? Number(m[1].replace(",", ".")) / 100 : null; };

export interface ParsedCommand { ops: EditOpT[]; understood: string[]; unknown: string[]; needs_selection: boolean; selection_only: boolean }

/** Hiểu lệnh tiếng Việt thường gặp (tất định, 0 đ). Câu được tách theo dấu phẩy/chấm/"và"/"rồi". */
export function parseVietnameseCommand(cmd: string): ParsedCommand {
  const out: ParsedCommand = { ops: [], understood: [], unknown: [], needs_selection: false, selection_only: false };
  const s0 = strip(cmd);
  if (/chi (chinh sua|sua|chinh) (vung|phan) (toi|da) (da )?chon|vung (da )?chon/.test(s0)) { out.selection_only = true; out.understood.push("Chỉ áp dụng cho vùng đã chọn"); }
  const parts = cmd.split(/[,.;\n]|\s+và\s+|\s+rồi\s+|\s+sau đó\s+/i).map((x) => x.trim()).filter(Boolean);
  for (const part of parts) {
    const s = strip(part);
    const p = pct(part);
    let hit = true;
    if (/chi (chinh sua|sua|chinh)|vung (toi )?da chon/.test(s)) { continue; }
    else if (/giu nguyen/.test(s) && /(cap|san pham|soi)/.test(s) && !/thay|doi|xoa/.test(s)) { out.understood.push("Giữ nguyên sản phẩm (PRODUCT LOCK luôn bật)"); }
    else if (/(thay|doi|chuyen).*nen/.test(s) || /^nen /.test(s)) {
      if (/nha may|xuong|day chuyen/.test(s)) out.ops.push({ op: "background", kind: "image", query: "factory" });
      else if (/cong trinh|toa nha|du an|ung dung/.test(s)) out.ops.push({ op: "background", kind: "image", query: "application" });
      else if (/trang/.test(s)) out.ops.push({ op: "background", kind: "color", color: "#ffffff" });
      else if (/toi|den|dark/.test(s)) out.ops.push({ op: "background", kind: "gradient", color: "#1b1e21", to: "#2b3035" });
      else if (/sang|xam nhat/.test(s)) out.ops.push({ op: "background", kind: "gradient", color: "#f6f7f6", to: "#e9ecea" });
      else out.ops.push({ op: "background", kind: "ai_prompt", prompt: part });
      out.understood.push(`Đổi nền: ${part}`);
    }
    else if (/logo/.test(s) && /(giam|thu nho|nho lai)/.test(s)) { out.ops.push({ op: "scale", target: "logo", factor: 1 - (p ?? 0.1) }); out.understood.push(`Thu nhỏ logo ${Math.round((p ?? 0.1) * 100)}%`); }
    else if (/logo/.test(s) && /(tang|phong to|lon hon)/.test(s)) { out.ops.push({ op: "scale", target: "logo", factor: 1 + (p ?? 0.1) }); out.understood.push(`Phóng to logo ${Math.round((p ?? 0.1) * 100)}%`); }
    else if (/(san pham|cap)/.test(s) && /(sang|ve|qua|dat).*(phai|trai|giua)/.test(s)) {
      const side = /phai/.test(s) ? "right" : /trai/.test(s) ? "left" : "center";
      out.ops.push({ op: "align", target: "product", side }); out.understood.push(`Sản phẩm sang ${side === "right" ? "phải" : side === "left" ? "trái" : "giữa"}`);
    }
    else if (/(tieu de|headline|chu)/.test(s) && /(sang|ve|qua|dat).*(phai|trai|giua)/.test(s)) {
      const side = /phai/.test(s) ? "right" : /trai/.test(s) ? "left" : "center";
      out.ops.push({ op: "align", target: /tieu de|headline/.test(s) ? "headline" : "text", side }); out.understood.push(`Tiêu đề sang ${side === "right" ? "phải" : side === "left" ? "trái" : "giữa"}`);
    }
    else if (/(san pham|cap)/.test(s) && /(giam|thu nho)/.test(s)) { out.ops.push({ op: "scale", target: "product", factor: 1 - (p ?? 0.1) }); out.understood.push("Thu nhỏ sản phẩm (giữ tỉ lệ)"); }
    else if (/(san pham|cap)/.test(s) && /(tang|phong to|lon hon)/.test(s)) { out.ops.push({ op: "scale", target: "product", factor: 1 + (p ?? 0.1) }); out.understood.push("Phóng to sản phẩm (giữ tỉ lệ)"); }
    else if (/lat/.test(s) && /(san pham|cap)/.test(s)) { out.ops.push({ op: "flip", target: "product" }); out.understood.push("Lật ngang sản phẩm"); }
    else if (/xoa (toan bo|het|tat ca)? ?chu|bo (het|toan bo) chu|an (het )?chu/.test(s)) { out.ops.push({ op: "visibility", target: "text", visible: false }); out.understood.push("Ẩn toàn bộ chữ (giữ sản phẩm, logo)"); }
    else if (/(tieu de)/.test(s) && /(giam|nho)/.test(s)) { out.ops.push({ op: "text_size", target: "headline", factor: 1 - (p ?? 0.1) }); out.understood.push("Giảm cỡ tiêu đề"); }
    else if (/(tieu de)/.test(s) && /(tang|lon)/.test(s)) { out.ops.push({ op: "text_size", target: "headline", factor: 1 + (p ?? 0.1) }); out.understood.push("Tăng cỡ tiêu đề"); }
    else if (/(doi|sua) tieu de (thanh|la)/.test(s)) {
      const m = part.match(/(?:thành|là)\s*[:“"']?(.+?)[”"']?$/i); if (m) { out.ops.push({ op: "set_text", target: "headline", text: m[1].trim() }); out.understood.push("Đổi tiêu đề"); } else hit = false;
    }
    else if (/phong cach|style/.test(s) && /(cao cap|sang trong|premium)/.test(s)) { out.ops.push({ op: "style", style_id: "premium-industrial" }); out.understood.push("Phong cách cao cấp hơn (Premium Industrial: nền tối, ánh sáng viền, khoảng trống rộng)"); }
    else if (/phong cach/.test(s) && /(toi gian|minimal|don gian)/.test(s)) { out.ops.push({ op: "style", style_id: "minimal-corporate" }); out.understood.push("Phong cách tối giản"); }
    else if (/phong cach/.test(s) && /(ky thuat|blueprint)/.test(s)) { out.ops.push({ op: "style", style_id: "technical-blueprint" }); out.understood.push("Phong cách kỹ thuật"); }
    else hit = false;
    if (!hit) out.unknown.push(part);
  }
  if (out.selection_only && out.ops.length === 0 && out.unknown.length === 0) out.needs_selection = true;
  return out;
}

function targets(doc: DesignDoc, t: string, selection: { x: number; y: number; w: number; h: number } | null): Layer[] {
  const pick = doc.layers.filter((l) => {
    if (l.id === t) return true;
    if (t === "product" || t === "logo") return l.type === t;
    if (t === "text") return l.type === "text";
    if (["headline", "subheadline", "cta", "feature", "caption", "label", "body"].includes(t)) return l.type === "text" && l.role === t;
    if (t === "selection") return true;
    return false;
  });
  if (!selection) return pick;
  return pick.filter((l) => { const b = layerBox(l); return b ? intersects(b, selection) : false; });
}

export interface ApplyResult { doc: DesignDoc; applied: string[]; refused: string[]; background_query: string | null; ai_prompt: string | null }

/** Áp thao tác lên bản sao tài liệu (không sửa bản cũ). Từ chối thao tác vi phạm PRODUCT LOCK / logo tối thiểu / lớp đang khóa. */
export function applyOps(doc0: DesignDoc, ops: EditOpT[], o: { selection?: { x: number; y: number; w: number; h: number } | null; minLogoPx?: number; resolveStyle?: (styleId: string, doc: DesignDoc) => DesignDoc } = {}): ApplyResult {
  const doc: DesignDoc = JSON.parse(JSON.stringify(doc0));
  const applied: string[] = [], refused: string[] = [];
  let background_query: string | null = null, ai_prompt: string | null = null;
  const W = doc.width, H = doc.height, m = Math.round(Math.min(W, H) * doc.safe_area);
  const sel = o.selection ?? null;
  for (const op of ops) {
    if (op.op === "background") {
      if (sel) { refused.push("Đổi nền áp dụng cho cả ảnh — bỏ vùng chọn để đổi nền"); continue; }
      const bg = doc.layers.find((l) => l.type === "background");
      if (!bg || bg.type !== "background") { refused.push("Không có lớp nền"); continue; }
      if (op.kind === "color" && op.color) { Object.assign(bg, { kind: "color", color: op.color, gradient: undefined, asset_id: undefined, scrim: undefined, origin: "flat" }); applied.push(`Nền màu ${op.color}`); }
      else if (op.kind === "gradient" && op.color) { Object.assign(bg, { kind: "gradient", gradient: { from: op.color, to: op.to ?? op.color, angle: 135 }, asset_id: undefined, scrim: undefined, origin: "flat" }); applied.push("Nền chuyển sắc"); }
      else if (op.kind === "image" && op.asset_id) { Object.assign(bg, { kind: "image", asset_id: op.asset_id, origin: "real_photo", scrim: { color: "#000000", opacity: 0.45, direction: "full" } }); applied.push("Nền ảnh thật từ thư viện"); }
      else if (op.kind === "image" && op.query) { background_query = op.query; applied.push(`Tìm ảnh nền '${op.query}' trong thư viện`); }
      else if (op.kind === "ai_prompt") { ai_prompt = op.prompt ?? null; applied.push("Yêu cầu nền AI (chỉ khi cờ Tạo ảnh AI bật)"); }
      continue;
    }
    if (op.op === "style") {
      if (!STYLE_BY_ID[op.style_id]) { refused.push(`Phong cách không tồn tại: ${op.style_id}`); continue; }
      if (o.resolveStyle) { const d2 = o.resolveStyle(op.style_id, doc); Object.assign(doc, d2); applied.push(`Phong cách ${STYLE_BY_ID[op.style_id].name}`); }
      else { doc.style_id = op.style_id; applied.push(`Phong cách ${STYLE_BY_ID[op.style_id].name}`); }
      continue;
    }
    if (op.op === "crop") { refused.push("Cắt khung: dùng 'Đổi khổ ảnh' để dựng lại bố cục theo khung mới (không cắt mất sản phẩm/logo)"); continue; }
    const ls = targets(doc, op.target, sel);
    if (!ls.length) { refused.push(`${op.op}: không tìm thấy lớp '${op.target}'${sel ? " trong vùng đã chọn" : ""}`); continue; }
    for (const l of ls) {
      if (l.type === "background") continue;
      if (l.locked && l.type !== "product" && l.type !== "logo" && op.op !== "lock" && op.op !== "visibility") { refused.push(`Lớp '${l.name ?? l.id}' đang khóa`); continue; }
      const box = layerBox(l)!;
      if (op.op === "move") { const nx = op.x ?? box.x + (op.dx ?? 0), ny = op.y ?? box.y + (op.dy ?? 0); (l as { x: number }).x = Math.round(nx); (l as { y: number }).y = Math.round(ny); applied.push(`Dời ${l.name ?? l.id}`); }
      else if (op.op === "scale") {
        if (l.type === "logo") {
          const nw = Math.round(l.w * op.factor), min = o.minLogoPx ?? 140;
          if (nw < min) { refused.push(`Logo không được nhỏ hơn ${min} px (yêu cầu ${nw} px) — giữ ${Math.max(min, Math.round(l.w))} px`); l.w = Math.max(min, l.w); continue; }
          l.w = nw; applied.push(`Logo ${Math.round(op.factor * 100)}% → ${nw} px`);
        } else if ("w" in l && "h" in l) {
          const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
          (l as { w: number }).w = Math.round(box.w * op.factor); (l as { h: number }).h = Math.round(box.h * op.factor);
          (l as { x: number }).x = Math.round(cx - (box.w * op.factor) / 2); (l as { y: number }).y = Math.round(cy - (box.h * op.factor) / 2);
          if (l.type === "text") l.size = Math.max(8, Math.round(l.size * op.factor));
          applied.push(`${l.name ?? l.id} ${Math.round(op.factor * 100)}%${l.type === "product" ? " (giữ tỉ lệ ảnh gốc)" : ""}`);
        }
      }
      else if (op.op === "set_text") { if (l.type !== "text") { refused.push("Chỉ đổi chữ ở lớp chữ"); continue; } l.text = op.text; applied.push(`Đổi chữ ${l.role}`); }
      else if (op.op === "text_size") { if (l.type !== "text") continue; l.size = Math.max(8, Math.min(260, Math.round(l.size * op.factor))); if (l.min_size) l.min_size = Math.min(l.min_size, l.size); applied.push(`Cỡ chữ ${l.role} → ${l.size}`); }
      else if (op.op === "set_color") {
        if (l.type === "product" || l.type === "logo") { refused.push(`Không đổi màu ${l.type === "product" ? "sản phẩm (PRODUCT LOCK)" : "logo (bộ nhận diện)"}`); continue; }
        if (l.type === "text") l.color = op.color; else if (l.type === "shape") l.fill = op.color; applied.push(`Màu ${l.name ?? l.id} ${op.color}`);
      }
      else if (op.op === "visibility") { if (l.type === "logo" && !op.visible) { refused.push("Không ẩn logo KAVIX"); continue; } l.visible = op.visible; applied.push(`${op.visible ? "Hiện" : "Ẩn"} ${l.name ?? l.id}`); }
      else if (op.op === "lock") { if (l.type === "product" && !op.locked) { refused.push("Không mở khóa PRODUCT LOCK"); continue; } l.locked = op.locked; applied.push(`${op.locked ? "Khóa" : "Mở khóa"} ${l.name ?? l.id}`); }
      else if (op.op === "flip") { if (l.type !== "product") continue; l.flip = !l.flip; applied.push("Lật ngang sản phẩm"); }
      else if (op.op === "rotate") { if (l.type === "logo") { refused.push("Không xoay logo"); continue; } (l as { rotate: number }).rotate = op.deg; applied.push(`Xoay ${l.name ?? l.id} ${op.deg}°`); }
      else if (op.op === "align") {
        const w = box.w, h = box.h;
        if (op.side === "left") (l as { x: number }).x = m; else if (op.side === "right") (l as { x: number }).x = Math.round(W - m - w); else if (op.side === "center") (l as { x: number }).x = Math.round((W - w) / 2);
        else if (op.side === "top") (l as { y: number }).y = m; else (l as { y: number }).y = Math.round(H - m - h);
        if (l.type === "text" && (op.side === "left" || op.side === "right")) { l.align = op.side; if (l.w > W * 0.55) { l.w = Math.round(W * 0.5); if (op.side === "right") l.x = Math.round(W - m - l.w); } }
        if (l.type === "product" && (op.side === "left" || op.side === "right") && l.w > W * 0.5) { const k = (W * 0.46) / l.w; l.w = Math.round(l.w * k); l.h = Math.round(l.h * k); l.x = op.side === "left" ? m : Math.round(W - m - l.w); }
        applied.push(`Căn ${l.name ?? l.id} ${op.side}`);
      }
      else if (op.op === "order") {
        const i = doc.layers.indexOf(l); doc.layers.splice(i, 1);
        const j = op.dir === "top" ? doc.layers.length : op.dir === "bottom" ? 1 : op.dir === "up" ? Math.min(doc.layers.length, i + 1) : Math.max(1, i - 1);
        doc.layers.splice(j, 0, l); applied.push(`Thứ tự lớp ${l.name ?? l.id} ${op.dir}`);
      }
    }
  }
  // Giữ logo đúng tỉ lệ (chỉ có w) và không ra ngoài khung.
  for (const l of doc.layers) if (l.type === "logo") { l.x = Math.max(0, Math.min(W - l.w, l.x)); l.y = Math.max(0, Math.min(H - l.w * LOGO_RATIO, l.y)); }
  return { doc, applied, refused, background_query, ai_prompt };
}

/** AI dự phòng (A13) dịch lệnh lạ thành EditOp — chỉ khi cờ AI Designer bật; kết quả vẫn qua applyOps (cùng ràng buộc). */
export const AiEditOut = z.object({ ops: z.array(EditOp).max(12), explanation: z.string().max(300) });
