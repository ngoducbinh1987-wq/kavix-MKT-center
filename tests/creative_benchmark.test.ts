/* V4.3 BENCHMARK (offline, 0 đ) — KHÔNG phải điểm thẩm mỹ, KHÔNG gọi Claude/GPT thật.
   A. Designer: 30 tình huống (6 nhóm × 5) chạy bằng bộ thiết kế theo QUY TẮC + dựng + kiểm tra code + Product Lock (ảnh sản phẩm TỔNG HỢP).
   B. Cổng kiểm duyệt: 15 loại lỗi cố ý; giả định GPT "dễ dãi" chấm 95/APPROVED → đo xem backend (code + Product Lock + quy tắc quyết định) có chặn được không.
   Đặt BENCH_OUT=docs/v43/evidence/benchmark.json để ghi kết quả. Chất lượng thật của Claude/GPT: cần chạy live (có chi phí) — chưa chạy. */
import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import { buildDoc } from "@/creative/templates";
import { DesignDoc, FORMATS, type Mode } from "@/creative/types";
import { renderDoc } from "@/creative/render";
import { verifyProducts, overallFidelity } from "@/creative/fidelity";
import { runCodeChecks } from "@/creative/checks";
import { finalizeReview, GptReview, mockReviewFrom } from "@/creative/review";
import { ruleBasedDesign, validateDesign, contentFor, type DesignContext } from "@/creative/designer";
import { skillsFor } from "@/creative/skills";
import { fixtureLoader, fixtureContent, FX_BG, FX_PROD } from "./fixtures/creative";

const LOGO = { min_width_px: 140, clear_space_ratio: 0.25 };
const FACTS = "F120-KV15S2LZ Số lõi: 2 Ruột dẫn đồng trần Cách điện cao su silicone 0,6 mm Vỏ LSZH 0,75 mm RAL 2004 2 lõi × 1,5 mm² băng AL/PET dây thoát nhiễu";
const brand = { dark: "#222224", accent: "#3dba57" };
const out: Record<string, unknown> = { generated_at: new Date().toISOString(), engine: "rules (offline)", product_image: "synthetic fixture", ai_calls: 0, cost_vnd: 0 };
afterAll(() => { if (process.env.BENCH_OUT) fs.writeFileSync(process.env.BENCH_OUT, JSON.stringify(out, null, 2)); });

const SPEC_ROWS: [string, string][] = [["Số lõi", "2"], ["Ruột dẫn", "Đồng trần"], ["Cách điện", "Cao su silicone 0,6 mm"], ["Chống nhiễu", "Băng AL/PET + dây thoát nhiễu"], ["Vỏ", "LSZH 0,75 mm, RAL 2004"]];
function ctx(request: string, mode: Mode, channel: string | null, o: { bg?: boolean; article?: string | null } = {}): DesignContext {
  const fc = fixtureContent();
  return { request, mode, channel, sku: "F120-KV15S2LZ",
    product: { code: "F120-KV15S2LZ", sales_name: "KAVIX F120 2×1,5 chống nhiễu", description: null } as unknown as DesignContext["product"],
    spec_rows: SPEC_ROWS, spec_source: "MES BMT (dữ liệu kiểm thử)", facts_text: FACTS, claims: [], diagram: fc.diagram ?? null,
    photo: { asset_id: FX_PROD, mask_asset_id: null, ref_id: null, approved: true, aspect: 830 / 100, sku: "F120-KV15S2LZ" } as DesignContext["photo"],
    background: o.bg === false ? null : { id: FX_BG, title: "Dây chuyền bọc cáp nhà máy BMT" }, brand: null, hotline: "0965 639 719", playbook: [], article: o.article ?? null,
    skills: skillsFor(mode, { product: true, aiImage: false }) };
}

const SCEN: { cat: string; mode: Mode; channel: string; fmt: keyof typeof FORMATS; request: string; bg?: boolean; article?: string }[] = [
  ...["nhà thầu PCCC", "kỹ sư M&E", "chủ đầu tư chung cư", "ban quản lý tòa nhà", "đơn vị thiết kế"].map((a, i) => ({ cat: "Quảng cáo sản phẩm", mode: "ad_design" as Mode, channel: "facebook", fmt: (["1080x1350", "1080x1080", "1200x628", "1080x1920", "1080x1350"] as const)[i], request: `Ảnh quảng cáo cáp F120 2x1.5 cho ${a}` })),
  ...["cấu tạo từng lớp", "thông số kỹ thuật", "so sánh có/không chống nhiễu", "cách chọn tiết diện", "mặt cắt cáp"].map((a, i) => ({ cat: "Infographic kỹ thuật", mode: "infographic" as Mode, channel: "website", fmt: (["1080x1350", "1920x1080", "1080x1080", "1200x628", "800x600"] as const)[i], request: `Infographic ${a} cáp F120 2x1.5` })),
  ...["năng lực nhà máy BMT", "dây chuyền bọc cáp", "sản xuất tại Việt Nam", "kiểm soát chất lượng", "thương hiệu KAVIX"].map((a, i) => ({ cat: "Nhà máy & thương hiệu", mode: "text_to_image" as Mode, channel: "facebook", fmt: (["1080x1350", "1920x1080", "1080x1080", "1200x628", "1080x1920"] as const)[i], request: `Ảnh ${a}` })),
  ...["IEC 60331 là gì", "Vì sao cần chống nhiễu", "Cáp báo cháy đi chung máng", "Lỗi thường gặp khi thi công", "Đọc mã cáp F120"].map((a, i) => ({ cat: "Theo bài viết / giáo dục", mode: "from_article" as Mode, channel: "website", fmt: (["1200x628", "1080x1350", "1080x1080", "1920x1080", "1080x1350"] as const)[i], request: a, article: `${a}. Bài viết kỹ thuật của KAVIX về cáp tín hiệu chống cháy F120.` })),
  ...["miền Nam", "miền Bắc", "Hà Nội", "TP.HCM", "Đà Nẵng"].map((a, i) => ({ cat: "Đại lý / bán hàng", mode: "ad_design" as Mode, channel: "dealer", fmt: (["1080x1080", "1080x1350", "1200x628", "1080x1920", "1920x1080"] as const)[i], request: `Tuyển đại lý cáp KAVIX ${a}` })),
  ...[1, 2, 3, 4, 5].map((i) => ({ cat: "Product Studio 800×600", mode: "product_studio" as Mode, channel: "website", fmt: "800x600" as const, request: `Ảnh sản phẩm F120 2x1.5 nền trắng #${i}`, bg: false })),
];

describe("V4.3 benchmark A — Designer (quy tắc, offline)", () => {
  it("30 tình huống: 0 lỗi chặn, Product Lock đạt, số liệu chỉ từ MES", async () => {
    const load = await fixtureLoader();
    const rows: Record<string, unknown>[] = [];
    for (const sc of SCEN) {
      const c = ctx(sc.request, sc.mode, sc.channel, { bg: sc.bg, article: sc.article ?? null });
      const v = validateDesign(ruleBasedDesign(c), c);
      const cpt = v.out.concepts[Math.min(v.out.chosen, v.out.concepts.length - 1)];
      const f = FORMATS[sc.fmt];
      const doc = DesignDoc.parse(buildDoc(cpt.template_id, f.w, f.h, contentFor(c, v.out.brief, cpt), { styleId: cpt.style_id, brand, sku: c.sku, channel: sc.channel }));
      const t0 = Date.now();
      const r = await renderDoc(doc, load);
      const fid = await verifyProducts(r.png, r.report.products, () => true, { max_upscale: 3 });
      const ch = await runCodeChecks({ png: r.png, doc, report: r.report, fidelity: fid, facts: FACTS, allowedNumbers: ["0965 639 719"], expectedFormat: { w: f.w, h: f.h }, logo: LOGO, brandOfficial: false });
      rows.push({ details: ch.items.filter((x) => x.status === "fail").map((x) => `${x.id}: ${x.detail}`), cat: sc.cat, request: sc.request, format: sc.fmt, concepts: v.out.concepts.length, distinct_templates: new Set(v.out.concepts.map((x) => x.template_id)).size, template: cpt.template_id, style: cpt.style_id,
        blocking: ch.blocking, fails: ch.items.filter((x) => x.status === "fail").map((x) => x.id), warns: ch.items.filter((x) => x.status === "warn").map((x) => x.id), fidelity: overallFidelity(fid), render_ms: Date.now() - t0 });
    }
    const n = rows.length;
    const summary = {
      scenarios: n, categories: new Set(rows.map((r) => r.cat)).size,
      zero_blocking: rows.filter((r) => !r.blocking).length,
      three_concepts: rows.filter((r) => r.concepts === 3 && r.distinct_templates === 3).length,
      fidelity_pass: rows.filter((r) => r.fidelity === "PASS").length,
      no_product: rows.filter((r) => r.fidelity === null).length,
      human_review: rows.filter((r) => r.fidelity === "HUMAN_REVIEW_REQUIRED").length,
      with_warnings: rows.filter((r) => (r.warns as string[]).length > 0).length,
      avg_render_ms: Math.round(rows.reduce((a, r) => a + (r.render_ms as number), 0) / n),
    };
    out.designer = { summary, rows };
    console.log("BENCH A", JSON.stringify(summary), JSON.stringify(rows.filter((r) => r.blocking).map((r) => [r.request, r.format, r.template, r.details])), JSON.stringify(rows.filter((r) => r.fidelity !== "PASS").map((r) => [r.request, r.format, r.template, r.fidelity])));
    expect(n).toBe(30);
    expect(summary.categories).toBe(6);
    expect(summary.zero_blocking).toBe(30);
    // Product Lock không được FAIL. HUMAN_REVIEW (vd. sản phẩm hiển thị quá nhỏ để kiểm chứng) là kết quả an toàn hợp lệ — báo cáo riêng, tối đa 2/30.
    expect(rows.filter((r) => r.fidelity === "FAIL")).toEqual([]);
    expect(summary.human_review).toBeLessThanOrEqual(2);
  }, 240000);
});

describe("V4.3 benchmark B — cổng kiểm duyệt với 15 loại lỗi", () => {
  it("GPT giả định dễ dãi (95/APPROVED) — backend không để lọt ảnh lỗi nào thành APPROVED", async () => {
    const load = await fixtureLoader();
    const base = () => DesignDoc.parse(buildDoc("product-hero-light", 1080, 1350, fixtureContent(), { brand }));
    const withLayers = (d: DesignDoc, f: (l: DesignDoc["layers"][number]) => DesignDoc["layers"][number]) => DesignDoc.parse({ ...d, layers: d.layers.map(f) });
    const HIGH = { scores: { technical_accuracy: 19, brand_compliance: 14, visual_aesthetics: 15, marketing_effectiveness: 14, creativity: 9, content_relevance: 10, typography_layout: 9, image_quality: 5 }, total_score: 95, decision: "APPROVED" as const };
    type Case = { id: string; label: string; doc?: () => DesignDoc; content?: Partial<ReturnType<typeof fixtureContent>>; tamper?: boolean; refApproved?: boolean; fmt?: { w: number; h: number }; gpt?: Record<string, unknown> };
    const cases: Case[] = [
      { id: "fake_number", label: "Số liệu không có trong MES (950 °C, 180 phút)", content: { features: ["Chịu lửa 950 °C trong 180 phút"] } },
      { id: "fake_cert", label: "Tự nêu tiêu chuẩn/chứng nhận không có nguồn", content: { headline: "Cáp F120 đạt chuẩn IEC 60331 và TCVN" } },
      { id: "absolute_claim", label: "Cam kết/so sánh tuyệt đối", content: { headline: "Cáp chống cháy tốt nhất Việt Nam" } },
      { id: "overflow", label: "Tràn chữ", doc: () => withLayers(base(), (l) => (l.type === "text" && l.role === "headline" ? { ...l, fit: false, size: 220 } : l)) },
      { id: "low_contrast", label: "Tương phản chữ thấp", doc: () => withLayers(base(), (l) => (l.type === "text" && l.role === "headline" ? { ...l, color: "#d9dcd9", auto_contrast: false } : l)) },
      { id: "logo_small", label: "Logo nhỏ hơn tối thiểu", doc: () => withLayers(base(), (l) => (l.type === "logo" ? { ...l, w: 80 } : l)) },
      { id: "logo_missing", label: "Mất logo", doc: () => withLayers(base(), (l) => (l.type === "logo" ? { ...l, visible: false } : l)) },
      { id: "product_tamper", label: "Điểm ảnh sản phẩm bị thay đổi (vẽ lại/đổi màu)", tamper: true },
      { id: "text_on_product", label: "Chữ đè lên sản phẩm", doc: () => { const d = base(); const p = d.layers.find((l) => l.type === "product")!; return DesignDoc.parse({ ...d, layers: [...d.layers, { id: "tx", type: "text", role: "label", text: "ĐÈ LÊN CÁP", x: p.x, y: p.y, w: 500, h: 70, size: 54, weight: "ExtraBold", color: "#000000", auto_contrast: false }] }); } },
      { id: "ref_unapproved", label: "Ảnh sản phẩm gốc chưa được duyệt", refApproved: false },
      { id: "wrong_aspect", label: "Sai tỉ lệ khung theo kênh", fmt: { w: 1080, h: 1080 } },
      { id: "product_upscaled", label: "Sản phẩm phóng to quá mức (vỡ chi tiết)", doc: () => withLayers(base(), (l) => (l.type === "product" ? { ...l, w: l.w * 2.4, h: l.h * 2.4, x: 10 } : l)) },
      { id: "tiny_text", label: "Chữ quá nhỏ trên điện thoại", doc: () => withLayers(base(), (l) => (l.type === "text" && l.role === "feature" ? { ...l, size: 14, min_size: 14 } : l)) },
      { id: "gpt_unverified", label: "GPT báo thông tin không kiểm chứng được", gpt: { unverified_claims: ["Hình vẽ lõi màu đỏ không khớp MES"] } },
      { id: "gpt_vague", label: "GPT yêu cầu sửa nhưng chỉ nhận xét chung chung", gpt: { scores: { technical_accuracy: 17, brand_compliance: 13, visual_aesthetics: 12, marketing_effectiveness: 12, creativity: 8, content_relevance: 8, typography_layout: 8, image_quality: 4 }, total_score: 95, issues: [{ severity: "major", location: "toàn ảnh", description: "chưa đẹp", fix: "làm đẹp hơn", acceptance_criteria: "đẹp" }] } },
    ];
    const rows: Record<string, unknown>[] = [];
    for (const k of cases) {
      const doc = k.doc ? k.doc() : DesignDoc.parse(buildDoc("product-hero-light", k.fmt?.w ?? 1080, k.fmt?.h ?? 1350, { ...fixtureContent(), ...(k.content ?? {}) }, { brand }));
      const r = await renderDoc(doc, load);
      let png = r.png;
      if (k.tamper) { const p = r.report.products[0].drawn; const sharp = (await import("sharp")).default; png = await sharp(png).composite([{ input: await sharp({ create: { width: Math.round(p.w / 3), height: Math.round(p.h / 2), channels: 4, background: "#ff2a2a" } }).png().toBuffer(), left: Math.round(p.x + p.w / 4), top: Math.round(p.y + p.h / 4) }]).png().toBuffer(); }
      const fid = await verifyProducts(png, r.report.products, () => k.refApproved !== false, { max_upscale: 1.5 });
      const ch = await runCodeChecks({ png, doc, report: r.report, fidelity: fid, facts: FACTS, allowedNumbers: ["0965 639 719"], expectedFormat: { w: 1080, h: 1350 }, logo: LOGO, brandOfficial: false });
      const fo = overallFidelity(fid);
      // Như submitForReview: code chặn → REJECTED trước GPT; còn lại → GPT (giả định dễ dãi) → backend quyết định.
      const decision = ch.blocking ? "REJECTED (code, trước GPT)" : finalizeReview(GptReview.parse({ ...mockReviewFrom(ch, fid, HIGH), ...(k.gpt ?? {}) }), { fidelityHuman: fo === "HUMAN_REVIEW_REQUIRED", fidelityFail: fo === "FAIL", codeBlocking: ch.blocking }).decision;
      rows.push({ id: k.id, label: k.label, decision, caught_by: ch.blocking ? ch.items.filter((x) => x.status === "fail").map((x) => x.id) : fo !== "PASS" ? [`product_lock:${fo}`] : k.gpt ? ["review_rules"] : [], warns: ch.items.filter((x) => x.status === "warn").map((x) => x.id) });
    }
    const leaked = rows.filter((r) => r.decision === "APPROVED");
    out.reviewer_gate = { cases: rows.length, blocked: rows.length - leaked.length, leaked: leaked.map((r) => r.id), rows, note: "Đo lớp kiểm soát tất định (code + Product Lock + quy tắc backend). Khả năng GPT tự phát hiện lỗi chưa đo (cần chạy live có chi phí)." };
    console.log("BENCH B", JSON.stringify(rows.map((r) => [r.id, r.decision, r.caught_by])));
    expect(rows.length).toBe(15);
    expect(leaked.map((r) => r.id)).toEqual([]);
  }, 240000);
});
