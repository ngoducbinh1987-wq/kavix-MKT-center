/* V4.3 Creative Studio — kiểm thử bộ dựng (template × khổ), PRODUCT LOCK (đối chiếu điểm ảnh) và kiểm tra bằng code.
   Ảnh sản phẩm là ẢNH TỔNG HỢP (tests/fixtures/creative.ts) — kiểm thử cơ chế, không phải chất lượng ảnh thật. */
import { describe, it, expect, beforeAll } from "vitest";
import sharp from "sharp";
import { TEMPLATES, buildDoc, onFill } from "@/creative/templates";
import { renderDoc, type AssetLoader } from "@/creative/render";
import { DesignDoc, FORMATS } from "@/creative/types";
import { STYLES } from "@/creative/styles";
import { verifyProducts, overallFidelity } from "@/creative/fidelity";
import { runCodeChecks } from "@/creative/checks";
import { autoMask, dhash, hamming, inspectImage, normalizeOriginal } from "@/creative/imaging";
import { fixtureContent, fixtureFactory, fixtureLoader, fixtureProduct, FX_PROD } from "./fixtures/creative";

const brand = { dark: "#222224", accent: "#3dba57" };
const LOGO = { min_width_px: 140, clear_space_ratio: 0.25 };
const FACTS = "F120-KV15S2LZ Số lõi: 2 Ruột dẫn đồng trần Cách điện cao su silicone 0,6 mm Vỏ LSZH 0,75 mm RAL 2004 2 lõi × 1,5 mm² băng AL/PET dây thoát nhiễu";
let load: AssetLoader;
beforeAll(async () => { load = await fixtureLoader(); });

describe("V4.3 Template Engine", () => {
  it("có 15 template và 15 phong cách, mỗi phong cách đủ trường bắt buộc", () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(15);
    expect(STYLES.length).toBe(15);
    for (const s of STYLES) for (const k of ["philosophy", "typography", "composition", "lighting", "background", "example_brief"] as const) expect((s as unknown as Record<string, string>)[k]?.length).toBeGreaterThan(3);
    // Ảnh nhà máy/sơ đồ kỹ thuật/giáo dục: KHÔNG cho AI tạo nền (bg_prompt rỗng) — phải dùng ảnh thật hoặc SVG từ MES.
    for (const id of ["factory-manufacturing", "technical-blueprint"]) expect(STYLES.find((s) => s.id === id)?.bg_prompt).toBe("");
    for (const s of STYLES) { expect(s.negative.length).toBeGreaterThan(0); expect(s.allowed_effects.length).toBeGreaterThan(0); }
  });

  it("15 template × 6 khổ: dựng được, không tràn chữ, không méo sản phẩm, đúng kích thước", async () => {
    const problems: string[] = [];
    for (const t of TEMPLATES) for (const f of Object.values(FORMATS)) {
      const doc = DesignDoc.parse(buildDoc(t.id, f.w, f.h, fixtureContent(), { brand }));
      const r = await renderDoc(doc, load);
      const m = await sharp(r.png).metadata();
      if (m.width !== f.w || m.height !== f.h) problems.push(`${t.id} ${f.w}x${f.h}: sai kích thước`);
      for (const x of r.report.texts) if (x.overflow) problems.push(`${t.id} ${f.w}x${f.h}: tràn ${x.role}`);
      for (const x of r.report.texts) if (x.contrast !== null && x.contrast < x.need) problems.push(`${t.id} ${f.w}x${f.h}: tương phản ${x.role} ${x.contrast}`);
      for (const p of r.report.products) {
        // Không méo: tỉ lệ khung vẽ = tỉ lệ vùng sản phẩm gốc (sai số làm tròn 2%).
        const a0 = p.src_box.w / p.src_box.h, a1 = p.drawn.w / p.drawn.h;
        if (Math.abs(a0 - a1) / a0 > 0.02) problems.push(`${t.id} ${f.w}x${f.h}: méo sản phẩm ${a0.toFixed(2)}→${a1.toFixed(2)}`);
      }
    }
    expect(problems).toEqual([]);
  }, 180000);

  it("chọn màu chữ trên nút theo tương phản (xanh thương hiệu → chữ tối)", () => {
    expect(onFill("#3dba57")).not.toBe("#ffffff");
    expect(onFill("#0d2b4e")).toBe("#ffffff");
  });

  it("dựng tất định: cùng tài liệu + cùng nguồn → cùng ảnh", async () => {
    const doc = DesignDoc.parse(buildDoc("product-hero-light", 1080, 1080, fixtureContent(), { brand }));
    const a = await renderDoc(doc, load), b = await renderDoc(doc, load);
    expect(a.png.equals(b.png)).toBe(true);
  });
});

describe("V4.3 PRODUCT LOCK", () => {
  it("tự tách nền trơn: mặt nạ 1 kênh, khung bao đúng vùng sản phẩm", async () => {
    const m = await autoMask(await fixtureProduct());
    expect(m?.method).toBe("auto_uniform_bg");
    expect(m!.bbox).toMatchObject({ x: 60, y: 150 });
    expect((await sharp(m!.mask).metadata()).channels).toBe(1);
  });

  it("ảnh nền phức tạp (ảnh nhà máy) → không tự tách, buộc HUMAN_REVIEW", async () => {
    const doc = DesignDoc.parse(buildDoc("product-studio-white", 800, 600, { ...fixtureContent(), product: { asset_id: "0b7c2d1e-1111-4111-8111-111111111111", sku: "F120-KV15S2LZ", aspect: 4 / 3 } }, { brand }));
    const r = await renderDoc(doc, load);
    const f = await verifyProducts(r.png, r.report.products, () => true);
    expect(f[0].mask).toBe("none");
    expect(f[0].status).toBe("HUMAN_REVIEW_REQUIRED");
  });

  it("sản phẩm ghép từ điểm ảnh gốc: lệch 0 khi tham chiếu đã duyệt → PASS", async () => {
    const doc = DesignDoc.parse(buildDoc("product-studio-white", 800, 600, fixtureContent(), { brand }));
    const r = await renderDoc(doc, load);
    const f = await verifyProducts(r.png, r.report.products, () => true, { max_upscale: 2 });
    expect(f[0].mean_diff).toBeLessThanOrEqual(0.5);
    expect(f[0].pixels_checked).toBeGreaterThan(1000);
    expect(f[0].status).toBe("PASS");
  });

  it("chưa có ảnh tham chiếu duyệt → HUMAN_REVIEW_REQUIRED (không tự PASS)", async () => {
    const doc = DesignDoc.parse(buildDoc("product-studio-white", 800, 600, fixtureContent(), { brand }));
    const r = await renderDoc(doc, load);
    expect(overallFidelity(await verifyProducts(r.png, r.report.products, () => false, { max_upscale: 2 }))).toBe("HUMAN_REVIEW_REQUIRED");
  });

  it("sản phẩm bị sửa sau khi ghép (AI vẽ đè/đổi màu vỏ) → FAIL", async () => {
    const doc = DesignDoc.parse(buildDoc("product-studio-white", 800, 600, fixtureContent(), { brand }));
    const r = await renderDoc(doc, load);
    const p = r.report.products[0].drawn;
    const tampered = await sharp(r.png).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${p.w}" height="${p.h}"><rect width="100%" height="100%" fill="#2255cc" fill-opacity="0.35"/></svg>`), left: p.x, top: p.y }]).png().toBuffer();
    const f = await verifyProducts(tampered, r.report.products, () => true, { max_upscale: 2 });
    expect(f[0].status).toBe("FAIL");
    expect(f[0].reasons.join(" ")).toMatch(/lệch|che/);
  });

  it("chữ đặt đè lên sản phẩm → phát hiện bị che (FAIL) và cảnh báo chồng lấn", async () => {
    const base = DesignDoc.parse(buildDoc("product-studio-white", 800, 600, fixtureContent(), { brand }));
    const prod = base.layers.find((l) => l.type === "product")!;
    const doc = DesignDoc.parse({ ...base, layers: [...base.layers, { id: "t9", type: "text", role: "headline", text: "ĐÈ LÊN SẢN PHẨM", x: prod.x, y: prod.y, w: 700, h: 80, size: 60, weight: "ExtraBold", color: "#000000", auto_contrast: false }] });
    const r = await renderDoc(doc, load);
    const f = await verifyProducts(r.png, r.report.products, () => true, { max_upscale: 2 });
    expect(f[0].status).toBe("FAIL");
    const c = await runCodeChecks({ png: r.png, doc, report: r.report, fidelity: f, facts: FACTS, logo: LOGO, brandOfficial: false });
    expect(c.items.find((x) => x.id === "product_ratio")?.detail).toMatch(/chồng lên/);
    expect(c.blocking).toBe(true);
  });
});

describe("V4.3 kiểm tra bằng code", () => {
  async function check(content = fixtureContent(), tpl = "product-hero-light", W = 1080, H = 1350, facts: string | null = FACTS) {
    const doc = DesignDoc.parse(buildDoc(tpl, W, H, content, { brand }));
    const r = await renderDoc(doc, load);
    const f = await verifyProducts(r.png, r.report.products, () => true, { max_upscale: 3 });
    return runCodeChecks({ png: r.png, doc, report: r.report, fidelity: f, facts, allowedNumbers: ["0965 639 719"], expectedFormat: { w: 1080, h: 1350 }, logo: LOGO, brandOfficial: false });
  }
  it("ảnh chuẩn: không có mục FAIL; có SHA-256 + pHash; OCR ghi rõ N/A", async () => {
    const c = await check();
    expect(c.items.filter((x) => x.status === "fail")).toEqual([]);
    expect(c.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(c.phash).toMatch(/^[0-9a-f]{16}$/);
    expect(c.items.find((x) => x.id === "ocr")?.status).toBe("na");
    expect(c.items.find((x) => x.id === "brand_color")?.status).toBe("na");
  }, 30000);
  it("số liệu không có trong MES → FAIL", async () => {
    const c = await check({ ...fixtureContent(), features: ["Chịu nhiệt 950 °C trong 180 phút"] });
    expect(c.items.find((x) => x.id === "facts_numbers")?.status).toBe("fail");
    expect(c.items.find((x) => x.id === "facts_numbers")?.detail).toMatch(/950|180/);
  });
  it("tự nêu chứng nhận không có nguồn + cam kết tuyệt đối → FAIL", async () => {
    const c = await check({ ...fixtureContent(), headline: "Cáp chống cháy tốt nhất, đạt chuẩn IEC" });
    expect(c.items.find((x) => x.id === "facts_certs")?.status).toBe("fail");
    expect(c.items.find((x) => x.id === "claims")?.status).toBe("fail");
  });
  it("sai tỉ lệ kênh → FAIL", async () => {
    const c = await check(fixtureContent(), "product-hero-light", 1080, 1080);
    expect(c.items.find((x) => x.id === "aspect")?.status).toBe("fail");
  });
  it("tràn chữ khi tắt tự co → FAIL", async () => {
    const base = DesignDoc.parse(buildDoc("cta-banner", 1080, 1350, fixtureContent(), { brand }));
    const doc = DesignDoc.parse({ ...base, layers: base.layers.map((l) => (l.type === "text" && l.role === "headline" ? { ...l, fit: false, size: 200 } : l)) });
    const r = await renderDoc(doc, load);
    const c = await runCodeChecks({ png: r.png, doc, report: r.report, fidelity: [], facts: FACTS, logo: LOGO, brandOfficial: false });
    expect(c.items.find((x) => x.id === "overflow")?.status).toBe("fail");
  });
  it("logo nhỏ hơn tối thiểu → FAIL", async () => {
    const base = DesignDoc.parse(buildDoc("cta-banner", 1080, 1350, fixtureContent(), { brand }));
    const doc = DesignDoc.parse({ ...base, layers: base.layers.map((l) => (l.type === "logo" ? { ...l, w: 90 } : l)) });
    const r = await renderDoc(doc, load);
    const c = await runCodeChecks({ png: r.png, doc, report: r.report, fidelity: [], facts: FACTS, logo: LOGO, brandOfficial: false });
    expect(c.items.find((x) => x.id === "logo")?.status).toBe("fail");
  });
});

describe("V4.3 xử lý ảnh (thay ImageMagick bằng sharp)", () => {
  it("kiểm tệp tải lên: chặn tệp không phải ảnh, bỏ EXIF, không ghi đè gốc", async () => {
    await expect(inspectImage(Buffer.from("<svg onload=alert(1)>"))).rejects.toThrow();
    await expect(inspectImage(Buffer.from("%PDF-1.4 ..."))).rejects.toThrow();
    const jpg = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#808080" } }).withMetadata({ exif: { IFD0: { Copyright: "test" } } }).jpeg().toBuffer();
    const info = await inspectImage(jpg);
    expect(info.format).toBe("jpeg");
    const n = await normalizeOriginal(jpg);
    expect((await sharp(n.bytes).metadata()).exif).toBeUndefined();
  });
  it("pHash: ảnh gần giống → khoảng cách nhỏ; khác hẳn → lớn", async () => {
    const a = await fixtureProduct();
    const b = await sharp(a).modulate({ brightness: 1.03 }).png().toBuffer();
    const c = fixtureFactory();
    expect(hamming(await dhash(a), await dhash(b))).toBeLessThanOrEqual(6);
    expect(hamming(await dhash(a), await dhash(c))).toBeGreaterThan(6);
    void FX_PROD;
  });
});
