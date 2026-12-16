/* Dữ liệu kiểm thử Creative Studio — ẢNH TỔNG HỢP (SVG), KHÔNG phải ảnh sản phẩm thật.
   Dùng cho kiểm thử tự động + smoke render; không dùng để tuyên bố chất lượng ảnh thật. */
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import type { TemplateContent } from "@/creative/templates";

export const FX_BG = "0b7c2d1e-1111-4111-8111-111111111111";
export const FX_PROD = "0b7c2d1e-2222-4222-8222-222222222222";

export async function fixtureProduct(): Promise<Buffer> {
  // Đoạn cáp cam tổng hợp trên nền trắng: vỏ + lớp foil + 2 lõi + ruột.
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="400"><rect width="900" height="400" fill="#fff"/><rect x="60" y="150" width="620" height="100" rx="50" fill="#e8772e"/><rect x="660" y="165" width="120" height="70" fill="#c0c4c6"/><circle cx="800" cy="185" r="18" fill="#f4f4f2"/><circle cx="800" cy="215" r="18" fill="#7a4a2b"/><circle cx="830" cy="185" r="9" fill="#c27c48"/><circle cx="830" cy="215" r="9" fill="#c27c48"/></svg>`)).png().toBuffer();
}
export function fixtureFactory(): Buffer {
  return fs.readFileSync(path.join(process.cwd(), "public/img/kavix-site/nha-may-bmt-day-chuyen-boc-cap-1.jpg"));
}
export async function fixtureLoader() {
  const assets: Record<string, Buffer> = { [FX_BG]: fixtureFactory(), [FX_PROD]: await fixtureProduct() };
  return async (id: string) => { const b = assets[id]; if (!b) throw new Error(`fixture thiếu ${id}`); return b; };
}
export function fixtureContent(): TemplateContent {
  return {
    headline: "Cáp tín hiệu chống cháy chống nhiễu KAVIX F120", subheadline: "Sản xuất tại nhà máy BMT, Việt Nam",
    features: ["2 lõi × 1,5 mm², vỏ LSZH", "Chống nhiễu băng AL/PET + dây thoát nhiễu", "Thông số theo MES"],
    cta: "Nhắn tin để nhận báo giá", hotline: "0965 639 719",
    product: { asset_id: FX_PROD, sku: "F120-KV15S2LZ", aspect: 830 / 100 },
    background_asset_id: FX_BG,
    spec_rows: [["Số lõi", "2"], ["Ruột dẫn", "Đồng trần"], ["Cách điện", "Cao su silicone 0,6 mm"], ["Chống nhiễu", "Băng AL/PET + dây thoát nhiễu"], ["Vỏ", "LSZH 0,75 mm, RAL 2004"]],
    spec_source: "MES BMT · F120-KV15S2LZ (dữ liệu kiểm thử)",
    diagram: { cores: 2, core_colors: ["Trắng", "Nâu"], shield: true, drain_wires: 15, insulation: "SIL", sheath: "LSZH", sheath_color: "RAL 2004", conductor: "BC", code: "F120-KV15S2LZ", source: "MES BMT (dữ liệu kiểm thử)" },
    steps: ["Xác định hệ thống: báo cháy, BMS hay điều khiển", "Chọn số lõi và tiết diện theo thiết kế", "Kiểm tra yêu cầu chống nhiễu", "Đối chiếu phiếu thử nghiệm đã duyệt"],
    badge: "Tuyển đại lý miền Nam",
  };
}
