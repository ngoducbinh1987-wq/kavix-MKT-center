/* PDF báo giá theo mẫu chung Kavix (CEO 18/12/2026: bố cục theo mẫu "Báo giá BMT - Kabe T - 14/12/2026", đổi tên + logo KAVIX,
   màu theo logo, thanh toán 100% trước khi giao hàng). Dựng bằng code từ CHÍNH báo giá đã chốt — không do AI viết số.
   Cùng báo giá → cùng tệp từng byte (ngày tạo cố định theo báo giá, phông nhúng đủ, không phần ngẫu nhiên) → mã băm đăng ký ở
   kmc.quote_files khớp khi Sales gửi tệp qua Zalo (src/v41/zalo/ingest.ts matchQuote).
   Thông tin công ty + điều kiện thương mại lấy từ org_settings sales_quote (chỉ CEO sửa); thiếu thì để trống, không tự điền. */
import fs from "node:fs";
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { fontFile, LOGO_FILE } from "@/creative/storage";

export interface PdfItem { sku: string; name?: string | null; title?: string | null; structure?: string | null; packing?: string | null; qty: number; unit: string; unit_price: number; amount: number }
export interface PdfQuote {
  quote_ref: string; created_at: Date | string; valid_until: string | Date | null; amount_vnd: number | string; items: PdfItem[];
  pricing_snapshot?: { terms?: { payment?: string; shipping?: string }; note?: string } | null; distributor?: string | null;
}
export interface PdfParty { customer: string | null; company: string | null; address?: string | null; phone: string | null; sales: string | null; salesPhone: string | null; salesEmail: string | null }
export interface PdfCompany { name?: string; address?: string; tax_code?: string; hotline?: string; email?: string; website?: string; bank?: string; intro?: string; terms?: string[] }

/** Điều kiện mặc định khi CEO chưa sửa trong Cài đặt báo giá (theo mẫu CEO gửi 18/12, thanh toán đã đổi thành 100% trước giao). */
export const DEFAULT_TERMS = [
  "Đơn giá chưa gồm thuế VAT.",
  "Thanh toán: 100% trước khi giao hàng.",
  "Hàng kèm giấy chứng nhận chất lượng (CQ) của nhà máy.",
  "Giá có thể điều chỉnh khi giá đồng hoặc tỷ giá USD/VND biến động quá ±3% so với ngày báo giá; KAVIX thông báo trước khi xác nhận đơn hàng.",
];

// Màu theo logo KAVIX: chữ than chì #222224, chữ X xanh #3DBA57.
const INK = rgb(0x22 / 255, 0x22 / 255, 0x24 / 255), GREEN = rgb(0x3d / 255, 0xba / 255, 0x57 / 255), GREEN_DK = rgb(0x2a / 255, 0x8a / 255, 0x40 / 255);
const TINT = rgb(0xec / 255, 0xf8 / 255, 0xef / 255), ZEBRA = rgb(0xf7 / 255, 0xfb / 255, 0xf8 / 255), MUTED = rgb(0x5a / 255, 0x5f / 255, 0x5c / 255),
  LINE = rgb(0xd5 / 255, 0xdb / 255, 0xd7 / 255), WHITE = rgb(1, 1, 1);
const vnd = (n: number) => Math.round(n).toLocaleString("vi-VN");
const num = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
const dvn = (d: string | Date | null) => {
  if (!d) return "chưa xác định";
  const s = typeof d === "string" ? d.slice(0, 10) : new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  return s.split("-").reverse().join("/");
};

function wrap(t: string, f: PDFFont, size: number, w: number): string[] {
  const out: string[] = [];
  for (const para of t.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tryL = line ? `${line} ${word}` : word;
      if (f.widthOfTextAtSize(tryL, size) <= w) line = tryL;
      else { if (line) out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

export async function quotePdf(q: PdfQuote, p: PdfParty, co: PdfCompany): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.registerFontkit(fontkit);
  const created = new Date(q.created_at);
  doc.setTitle(`Báo giá ${q.quote_ref}`); doc.setAuthor(co.name || "KAVIX"); doc.setCreator("KMC"); doc.setProducer("KMC");
  doc.setCreationDate(created); doc.setModificationDate(created);
  const reg = await doc.embedFont(fs.readFileSync(fontFile("Regular")), { subset: false });
  const bold = await doc.embedFont(fs.readFileSync(fontFile("Bold")), { subset: false });
  const logoPath = LOGO_FILE();
  const logo = fs.existsSync(logoPath) ? await doc.embedPng(fs.readFileSync(logoPath)) : null;

  const W = 595.28, H = 841.89, M = 40, CW = W - 2 * M;
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - 28;
  const T = (s: string, x: number, yy: number, o: { f?: PDFFont; size?: number; color?: RGB; right?: number; center?: number } = {}) => {
    const f = o.f ?? reg, size = o.size ?? 9;
    const w = f.widthOfTextAtSize(s, size);
    const xx = o.right !== undefined ? o.right - w : o.center !== undefined ? o.center - w / 2 : x;
    page.drawText(s, { x: xx, y: yy, size, font: f, color: o.color ?? INK });
  };
  const box = (x: number, yy: number, w: number, h: number, fill?: RGB, border = true) =>
    page.drawRectangle({ x, y: yy, width: w, height: h, ...(fill ? { color: fill } : {}), ...(border ? { borderColor: LINE, borderWidth: 0.6 } : {}) });

  // 1) Dải đầu trang: logo + tên công ty + địa chỉ/MST/hotline
  const lines = [co.address && `Địa chỉ: ${co.address}`,
    [co.tax_code && `Mã số thuế: ${co.tax_code}`, co.hotline && `Hotline: ${co.hotline}`].filter(Boolean).join("   ·   "),
    [co.email, co.website].filter(Boolean).join("   ·   ")].filter(Boolean) as string[];
  const bandH = Math.max(58, 26 + lines.length * 12);
  box(M, y - bandH, CW, bandH, TINT, false);
  if (logo) { const h = 26, s = h / logo.height; page.drawImage(logo, { x: M + 10, y: y - bandH / 2 - h / 2, width: logo.width * s, height: h }); }
  const cx = M + 150;
  T((co.name || "KAVIX").toUpperCase(), cx, y - 20, { f: bold, size: 12, color: GREEN_DK });
  lines.forEach((l, i) => T(l, cx, y - 35 - i * 12, { size: 8.5, color: INK }));
  y -= bandH + 10;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.4, color: GREEN });
  y -= 30;
  T("BÁO GIÁ", 0, y, { f: bold, size: 20, color: INK, center: W / 2 });
  y -= 14;
  T(`Số: ${q.quote_ref}`, 0, y, { size: 8.5, color: MUTED, center: W / 2 });
  y -= 16;

  // 2) Bảng hai cột: BÊN BÁO GIÁ / GỬI ĐẾN
  const half = CW / 2, lab = 70, rowH = 18;
  box(M, y - rowH, CW, rowH, GREEN, false);
  T("BÊN BÁO GIÁ", M + 6, y - 12.5, { f: bold, size: 9, color: WHITE });
  T("GỬI ĐẾN", M + half + 6, y - 12.5, { f: bold, size: 9, color: WHITE });
  y -= rowH;
  const leftRows: [string, string][] = [["Đơn vị", co.name || "KAVIX"], ["Địa chỉ", co.address || ""], ["Người gửi", p.sales || ""],
    ["SĐT", p.salesPhone || co.hotline || ""], ["Ngày báo giá", dvn(created)]];
  const rightRows: [string, string][] = [["Đơn vị", p.company || p.customer || "Quý khách hàng"], ["Địa chỉ", p.address || ""],
    ["Người nhận", p.company ? p.customer || "" : ""], ["SĐT", p.phone || ""], ["Hiệu lực", `Đến ngày ${dvn(q.valid_until)}`]];
  for (let i = 0; i < leftRows.length; i++) {
    const lw = wrap(leftRows[i][1], reg, 8.5, half - lab - 10), rw = wrap(rightRows[i][1], reg, 8.5, half - lab - 10);
    const h = Math.max(lw.length, rw.length) * 11 + 7;
    for (const [x0, rows, vals] of [[M, leftRows, lw], [M + half, rightRows, rw]] as const) {
      box(x0, y - h, lab, h, ZEBRA); box(x0 + lab, y - h, half - lab, h);
      T(rows[i][0], x0 + 5, y - 12, { size: 8.5, color: MUTED });
      vals.forEach((v, k) => T(v, x0 + lab + 5, y - 12 - k * 11, { size: 8.5 }));
    }
    y -= h;
  }
  y -= 14;
  const intro = co.intro || "Cảm ơn sự quan tâm của Quý đơn vị đến sản phẩm KAVIX. Chúng tôi trân trọng gửi Quý đơn vị báo giá như sau:";
  for (const w of wrap(intro, reg, 9, CW)) { T(w, M, y, { size: 9 }); y -= 12; }
  y -= 6;

  // 3) Bảng hàng
  const cols = [{ h: ["STT"], w: 30 }, { h: ["Tên hàng hóa"], w: 225 }, { h: ["ĐVT"], w: 34 }, { h: ["Số lượng"], w: 58 }, { h: ["Đơn giá", "(VNĐ)"], w: 66 }, { h: ["Thành tiền", "(VNĐ)"], w: CW - 413 }];
  const xs: number[] = []; cols.reduce((x, c) => { xs.push(x); return x + c.w; }, M);
  const header = () => {
    box(M, y - 26, CW, 26, GREEN, false);
    cols.forEach((c, i) => c.h.forEach((t, k) => T(t, 0, y - (c.h.length === 1 ? 16 : 11 + k * 10), { f: bold, size: 8.5, color: WHITE, center: xs[i] + c.w / 2 })));
    y -= 26;
  };
  header();
  q.items.forEach((it, i) => {
    const title = wrap(it.title || it.name || it.sku, bold, 8.5, cols[1].w - 10);
    const sub = [`Mã hàng: ${it.sku}`, it.structure && `Kết cấu: ${it.structure}`, it.packing && `Đóng gói: ${it.packing}`].filter(Boolean) as string[];
    const subW = sub.flatMap((s) => wrap(`• ${s}`, reg, 7.5, cols[1].w - 10));
    const h = title.length * 11 + subW.length * 9.5 + 10;
    if (y - h < M + 150) { newPage(); header(); }
    cols.forEach((c, k) => box(xs[k], y - h, c.w, h));
    const mid = y - h / 2 - 3;
    T(String(i + 1), 0, mid, { size: 8.5, center: xs[0] + cols[0].w / 2 });
    title.forEach((t, k) => T(t, xs[1] + 5, y - 12 - k * 11, { f: bold, size: 8.5 }));
    subW.forEach((t, k) => T(t, xs[1] + 5, y - 12 - title.length * 11 - k * 9.5 + 1, { size: 7.5, color: MUTED }));
    T(it.unit, 0, mid, { size: 8.5, center: xs[2] + cols[2].w / 2 });
    T(num(it.qty), 0, mid, { f: bold, size: 8.5, right: xs[3] + cols[3].w - 5 });
    T(vnd(it.unit_price), 0, mid, { f: bold, size: 8.5, right: xs[4] + cols[4].w - 5 });
    T(vnd(it.amount), 0, mid, { f: bold, size: 8.5, right: xs[5] + cols[5].w - 5 });
    y -= h;
  });
  box(M, y - 20, CW, 20, TINT);
  T("Tổng cộng (chưa VAT)", 0, y - 13.5, { f: bold, size: 9, right: xs[5] - 8 });
  T(vnd(Number(q.amount_vnd)), 0, y - 13.5, { f: bold, size: 9.5, color: GREEN_DK, right: W - M - 5 });
  y -= 34;

  // 4) Điều kiện thương mại (theo cài đặt; nhà phân phối + ghi chú của báo giá thêm vào cuối)
  const base = (co.terms?.length ? co.terms : DEFAULT_TERMS).slice();
  const pay = q.pricing_snapshot?.terms?.payment, ship = q.pricing_snapshot?.terms?.shipping;
  const terms = [
    ...base.map((t) => (pay && /^thanh toán/i.test(t) ? `Thanh toán: ${pay}` : t)),
    ...(pay && !base.some((t) => /^thanh toán/i.test(t)) ? [`Thanh toán: ${pay}`] : []),
    ship && `Giao hàng: ${ship}`,
    q.distributor && `Đơn vị phân phối giao hàng: ${q.distributor}.`,
    q.pricing_snapshot?.note && `Ghi chú: ${q.pricing_snapshot.note}`,
    co.bank && `Tài khoản: ${co.bank}`,
  ].filter(Boolean) as string[];
  const termLines = terms.map((t, i) => wrap(`${i + 1}.  ${t}`, reg, 8.5, CW - 12));
  if (y - termLines.flat().length * 11.5 - 110 < M) newPage();
  T("Điều kiện thương mại:", M, y, { f: bold, size: 9.5, color: GREEN_DK }); y -= 14;
  for (const tl of termLines) tl.forEach((w, k) => { T(k ? `     ${w}` : w, M + 6, y, { size: 8.5 }); y -= 11.5; });
  y -= 18;
  const sx = W - M - 120;
  T("XÁC NHẬN BÁO GIÁ", 0, y, { f: bold, size: 10, color: GREEN_DK, center: sx });
  y -= 64;
  if (p.sales) T(p.sales, 0, y, { f: bold, size: 9.5, center: sx });

  const pages = doc.getPages();
  pages.forEach((pg, i) => pg.drawText(`${q.quote_ref}  ·  Trang ${i + 1}/${pages.length}`, { x: W - M - 110, y: 18, size: 7, font: reg, color: MUTED }));
  return doc.save({ useObjectStreams: false });

  function newPage() { page = doc.addPage([W, H]); y = H - M; }
}

export const quotePdfName = (ref: string) => `Bao-gia-KAVIX-${ref}.pdf`;
