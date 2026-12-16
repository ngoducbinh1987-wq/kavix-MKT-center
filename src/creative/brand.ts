/* Skill nội bộ "Kavix Brand Design": bộ nhận diện có phiên bản (kmc.creative_brand_versions, CEO duyệt) + tài nguyên thương hiệu đã duyệt.
   Không tự tạo lại logo. Màu theo dòng sản phẩm (RAL do CEO duyệt; HEX chỉ là quy đổi hiển thị màn hình, ghi rõ nguồn). Thiếu tài nguyên → liệt kê rõ để Marketing/CEO tải lên & duyệt. */
import type { PoolClient } from "pg";
import fs from "node:fs";
import { LOGO_FILE, supabaseStorageReady } from "./storage";

export interface BrandKit {
  version: number; status: "draft" | "active"; label: string;   // label gắn vào kết quả kiểm duyệt (brand_guideline_version)
  spec: {
    logo: { note: string; file_in_repo: string; min_width_px: number; clear_space_ratio: number };
    colors: { brand_official: Record<string, string> | null; brand_official_note?: string; logo_sampled: { dark: string; green: string; note: string }; product_reference: { ral: string; applies_to: string; hex: string | null; note: string }[];
      /** Bảng màu chính thức theo dòng sản phẩm (CEO duyệt mã RAL). hex = quy đổi hiển thị màn hình (RAL không công bố sRGB chính thức). */
      product_lines?: ProductLineColor[] };
    typography: { family: string; license: string; weights: string[]; note: string };
    tone: string; cta: string[]; safe_area_ratio: number; forbidden: string[];
  };
}

export interface ProductLineColor { line: string; sku_prefix: string; ral: string; hex: string; hex_source: string }

/** Dòng sản phẩm của SKU theo tiền tố mã MES (vd. F120-, HOME-, CTRL-). */
export function productLineOf(k: BrandKit | null, sku: string | null | undefined): ProductLineColor | null {
  if (!sku) return null;
  const u = sku.toUpperCase();
  return (k?.spec.colors.product_lines ?? []).find((l) => l.sku_prefix && u.startsWith(l.sku_prefix.toUpperCase()) && /^#[0-9a-f]{6}$/i.test(l.hex)) ?? null;
}

export async function loadBrandKit(c: PoolClient): Promise<BrandKit | null> {
  const r = (await c.query(`select version, status, spec from kmc.creative_brand_versions where status in ('active','draft')
     order by (status = 'active') desc, version desc limit 1`)).rows[0];
  if (!r) return null;
  return { version: r.version, status: r.status, label: `brand-v${r.version}${r.status === "active" ? "" : "-draft"}`, spec: r.spec };
}

/** Màu dùng khi dựng: màu nhấn theo dòng sản phẩm của SKU (bộ nhận diện ĐANG DÙNG) → màu chính thức chung → màu lấy mẫu từ logo (tạm). */
export function brandColors(k: BrandKit | null, sku?: string | null): { dark: string; accent: string; official: boolean; line: ProductLineColor | null } {
  const o = k?.spec.colors.brand_official;
  const dark = o && /^#[0-9a-f]{6}$/i.test(o.dark ?? "") ? o.dark : k?.spec.colors.logo_sampled.dark ?? "#222224";
  const line = k?.status === "active" ? productLineOf(k, sku) : null;
  if (line) return { dark, accent: line.hex, official: true, line };
  if (o && /^#[0-9a-f]{6}$/i.test(o.dark ?? "") && /^#[0-9a-f]{6}$/i.test(o.accent ?? "")) return { dark: o.dark, accent: o.accent, official: true, line: null };
  return { dark, accent: k?.spec.colors.logo_sampled.green ?? "#3dba57", official: false, line: null };
}

export interface MissingItem { key: string; label: string; how: string; severity: "block" | "warn" }

/** Tài nguyên thương hiệu/sản phẩm còn thiếu (hiển thị ở tab Tài nguyên thương hiệu và chặn/ cảnh báo khi dựng). */
export async function missingBrandResources(c: PoolClient): Promise<MissingItem[]> {
  const out: MissingItem[] = [];
  const kit = await loadBrandKit(c);
  if (!kit) out.push({ key: "brand_kit", label: "Chưa có bộ nhận diện", how: "Chạy migration 0100", severity: "block" });
  else if (kit.status !== "active") out.push({ key: "brand_kit_approval", label: `Bộ nhận diện v${kit.version} đang là NHÁP`, how: "CEO xem và duyệt ở tab Tài nguyên thương hiệu", severity: "warn" });
  if (!kit?.spec.colors.brand_official && !kit?.spec.colors.product_lines?.length) out.push({ key: "brand_colors", label: "Chưa có bảng màu thương hiệu chính thức (HEX)", how: "CEO/Marketing nhập mã màu từ tài liệu nhận diện gốc; đang dùng màu lấy mẫu từ tệp logo (tạm)", severity: "warn" });
  if (!fs.existsSync(LOGO_FILE())) out.push({ key: "logo_file", label: "Thiếu tệp logo gốc trong máy chủ", how: "assets/creative/brand/kavix-logo.png", severity: "block" });
  const logos = (await c.query("select title, storage_path, approved from kmc.brand_assets where asset_type = 'logo'")).rows;
  if (!logos.some((l) => l.approved)) out.push({ key: "logo_approved", label: "Chưa có logo đã duyệt trong kho tài liệu", how: "Duyệt logo ở Kho kiến thức", severity: "block" });
  if (!supabaseStorageReady()) out.push({ key: "storage_key", label: `Máy chủ chưa đọc được kho tài liệu Supabase (${logos.length} logo, ảnh sản phẩm/quảng cáo nằm ở kho kavix-tai-lieu)`, how: "Thêm SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY vào Vercel (phía máy chủ) — hoặc tải ảnh lên trực tiếp ở tab Thư viện", severity: "warn" });
  out.push({ key: "logo_dark_bg", label: "Logo bản nền tối (chữ trắng) chưa có trên máy chủ", how: "Tải lên tệp logo-2 gốc (PNG nền trong suốt). Trong lúc chờ: nền tối dùng logo gốc trên ô trắng", severity: "warn" });
  const refs = (await c.query("select count(*) filter (where status = 'approved')::int ok, count(*)::int n from kmc.product_references")).rows[0];
  if (!refs.ok) out.push({ key: "product_refs", label: `Chưa có ảnh sản phẩm gốc đã duyệt cho SKU nào (${refs.n} chờ duyệt)`, how: "Tab Tài nguyên thương hiệu → Ảnh sản phẩm gốc: tải ảnh nền trơn hoặc PNG nền trong suốt, Kỹ thuật/CEO duyệt", severity: "block" });
  return out;
}

/** Hướng dẫn thương hiệu rút gọn cho prompt (chỉ phần liên quan — progressive disclosure). */
export function brandBrief(k: BrandKit | null, hotline?: string | null): string {
  if (!k) return "Bộ nhận diện: chưa có.";
  const col = brandColors(k);
  return [
    `Bộ nhận diện KAVIX ${k.label}${k.status === "active" ? "" : " (NHÁP, chưa duyệt)"}.`,
    `Logo: dùng nguyên tệp gốc, không vẽ lại/đổi màu/biến dạng; rộng tối thiểu ${k.spec.logo.min_width_px}px; khoảng trống quanh logo ≥ ${Math.round(k.spec.logo.clear_space_ratio * 100)}% chiều cao logo.`,
    k.spec.colors.product_lines?.length
      ? `Màu theo dòng sản phẩm (CEO duyệt): ${k.spec.colors.product_lines.map((l) => `${l.line} ${l.ral}`).join("; ")}. Màu nhấn của ảnh theo dòng sản phẩm của SKU; HEX chỉ là quy đổi màn hình. Logo giữ nguyên màu gốc.`
      : `Màu: ${col.official ? `chính thức tối ${col.dark}, nhấn ${col.accent}` : `chưa có bảng màu chính thức — tạm dùng màu lấy mẫu từ logo (tối ${col.dark}, xanh ${col.accent})`}.`,
    `Chữ: ${k.spec.typography.family} (tiếng Việt đủ dấu). Giọng: ${k.spec.tone}.`,
    `CTA được dùng: ${k.spec.cta.join(" / ")}${hotline ? `; hotline ${hotline}` : ""}. Vùng an toàn ${Math.round(k.spec.safe_area_ratio * 100)}% mỗi cạnh.`,
    `Cấm: ${k.spec.forbidden.join("; ")}.`,
  ].join("\n");
}
