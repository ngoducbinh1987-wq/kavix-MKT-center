/* V4.3 — tìm kiếm tiếng Việt, lệnh sửa tiếng Việt, backlog, hàng loạt, học sáng tạo, skill, adapter ảnh (fail closed), quy tắc chấm GPT. Phần thuần (không DB). */
import { describe, it, expect } from "vitest";
import { parseSearch, describeFilters } from "@/creative/search";
import { parseVietnameseCommand, applyOps } from "@/creative/edit";
import { computeBacklog, previewBatch } from "@/creative/backlog";
import { deriveRules } from "@/creative/learning";
import { SKILLS, skillsFor, skillVersions } from "@/creative/skills";
import { providerSize, safeBackgroundPrompt, imageProviderStatus } from "@/creative/providers";
import { CREATIVE_DEFAULTS, usableImageProvider, providerDailyMax } from "@/creative/settings";
import { bgOk } from "@/creative/bg_check";
import { finalizeReview, GptReview, isVague } from "@/creative/review";
import { buildDoc } from "@/creative/templates";
import { DesignDoc } from "@/creative/types";
import { detectChannel, ruleBasedDesign, validateDesign, type DesignContext } from "@/creative/designer";
import { fixtureContent } from "./fixtures/creative";

describe("V4.3 tìm kiếm thư viện bằng tiếng Việt", () => {
  it("tách điều kiện từ câu tự nhiên", () => {
    const f = parseSearch("Tìm ảnh cáp F120 2x1.5 nền tối chưa đăng 30 ngày, điểm GPT trên 90");
    expect(f.size).toEqual({ cores: 2, size: "15" });
    expect(f.dark).toBe(true);
    expect(f.unusedDays).toBe(30);
    expect(f.minScore).toBe(91);
    expect(f.terms).toContain("f120");
    const g = parseSearch("ảnh nhà máy thật miền Nam hiệu quả tốt nhất");
    expect(g.category).toBe("factory");
    expect(g.origin).toBe("real_photo");
    expect(g.byPerformance).toBe(true);
    expect(g.terms).toContain("mien nam");
    expect(parseSearch("ảnh kỹ thuật đã duyệt khổ ngang").category).toBe("technical");
    expect(parseSearch("ảnh kỹ thuật đã duyệt khổ ngang").status).toBe("approved");
    expect(parseSearch("ảnh kỹ thuật đã duyệt khổ ngang").orientation).toBe("ngang");
    expect(describeFilters(f).join(" | ")).toMatch(/2 lõi × 1,5 mm²/);
  });
});

describe("V4.3 lệnh sửa tiếng Việt (6 lệnh mẫu của CEO)", () => {
  const doc = () => DesignDoc.parse(buildDoc("product-hero-light", 1080, 1350, fixtureContent(), { brand: { dark: "#222224", accent: "#3dba57" } }));
  it("hiểu đủ 6 lệnh mẫu", () => {
    const a = parseVietnameseCommand("Giữ nguyên toàn bộ sợi cáp, thay nền thành nhà máy");
    expect(a.ops).toEqual([{ op: "background", kind: "image", query: "factory" }]);
    expect(a.understood.join(" ")).toMatch(/PRODUCT LOCK/);
    expect(parseVietnameseCommand("Giảm kích thước logo 15%").ops).toEqual([{ op: "scale", target: "logo", factor: 0.85 }]);
    expect(parseVietnameseCommand("Cho sản phẩm sang bên phải và tiêu đề sang bên trái").ops).toEqual([{ op: "align", target: "product", side: "right" }, { op: "align", target: "headline", side: "left" }]);
    expect(parseVietnameseCommand("Thay đổi phong cách cao cấp hơn").ops).toEqual([{ op: "style", style_id: "premium-industrial" }]);
    expect(parseVietnameseCommand("Xóa toàn bộ chữ, giữ nguyên sản phẩm").ops).toEqual([{ op: "visibility", target: "text", visible: false }]);
    const sel = parseVietnameseCommand("Chỉ chỉnh sửa vùng tôi đã chọn");
    expect(sel.selection_only).toBe(true);
    expect(sel.needs_selection).toBe(true);
    expect(parseVietnameseCommand("vẽ thêm con rồng").unknown).toEqual(["vẽ thêm con rồng"]);
  });
  it("PRODUCT LOCK + logo: không đổi màu sản phẩm, không ẩn logo, logo không dưới 140 px, không mở khóa sản phẩm", () => {
    const r = applyOps(doc(), [{ op: "set_color", target: "product", color: "#ff0000" }, { op: "visibility", target: "logo", visible: false }, { op: "scale", target: "logo", factor: 0.3 }, { op: "lock", target: "product", locked: false }], { minLogoPx: 140 });
    expect(r.refused.length).toBe(4);
    expect(r.doc.layers.find((l) => l.type === "logo")!.visible).toBe(true);
    expect((r.doc.layers.find((l) => l.type === "logo") as { w: number }).w).toBeGreaterThanOrEqual(140);
    expect(r.doc.layers.find((l) => l.type === "product")!.locked).toBe(true);
  });
  it("vùng chọn: chỉ lớp giao vùng chọn bị đổi", () => {
    const d = doc();
    const h = d.layers.find((l) => l.type === "text" && l.role === "headline")! as { x: number; y: number; w: number; h: number; size: number };
    const r = applyOps(d, [{ op: "text_size", target: "text", factor: 0.8 }], { selection: { x: h.x, y: h.y, w: 20, h: 20 } });
    const after = r.doc.layers.filter((l) => l.type === "text");
    const before = d.layers.filter((l) => l.type === "text");
    const changed = after.filter((l, i) => (l as { size: number }).size !== (before[i] as { size: number }).size);
    expect(changed.length).toBe(1);
    expect(changed[0].type === "text" && changed[0].role).toBe("headline");
  });
  it("không sửa tài liệu gốc (bản sao)", () => {
    const d = doc(); const s = JSON.stringify(d);
    applyOps(d, [{ op: "visibility", target: "text", visible: false }]);
    expect(JSON.stringify(d)).toBe(s);
  });
});

describe("V4.3 backlog + hàng loạt", () => {
  it("backlog: kế hoạch chưa có ảnh, bài chưa có ảnh, khoảng trống thư viện; ảnh nhà máy = chụp thật", () => {
    const p = computeBacklog({ today: new Date("2026-12-16"), horizonDays: 30, aiReady: false,
      planItems: [{ month: "2026-12", keyword: "IEC 60331-21 là gì", pillar: "f120", audience: "nha_thau", used_at: null }, { month: "2026-12", keyword: "đã dùng", pillar: "f120", audience: null, used_at: "2026-12-10" }],
      contentWithoutImage: [{ id: "c1", title: "Cáp RS-485 cho BMS", channel: "website" }], libraryCounts: { factory: 3, product: 60 }, targets: { factory: 30, product: 50 } });
    expect(p.map((x) => x.key)).toEqual(["plan:2026-12:IEC 60331-21 là gì", "content:c1", "gap:factory"]);
    const gap = p.find((x) => x.key === "gap:factory")!;
    expect(gap.required_provider).toBe("human_photo");
    expect(gap.params.real_photo_required).toBe(true);
    expect(gap.estimated_cost_vnd).toBeNull();     // chưa xác định, không thay bằng 0
  });
  it("xem trước lô: lỗi từng mục độc lập; dùng AI mà chưa có giá → chi phí null", () => {
    const items = [{ request: "Ảnh F120", format: "1080x1350" }, { request: "", format: "1080x1350" }, { request: "Ảnh CTRL", format: "abc" }];
    const p = previewBatch(items, { maxItems: 50, designerCostVnd: null, useAi: true });
    expect(p.count).toBe(1);
    expect(p.items.map((x) => x.ok)).toEqual([true, false, false]);
    expect(p.estimated_cost_vnd).toBeNull();
    expect(previewBatch(items, { maxItems: 50, designerCostVnd: null, useAi: false }).estimated_cost_vnd).toBe(0);
  });
});

describe("V4.3 học sáng tạo", () => {
  it("chỉ rút quy tắc khi đủ ≥ 3 bằng chứng", () => {
    const rules = deriveRules({ templates: [
      { key: "tech-spec-card", label: "Thẻ thông số", n: 5, approved: 4, avg_gpt: 94, avg_perf: 130, issues: [] },
      { key: "cta-banner", label: "Banner", n: 2, approved: 2, avg_gpt: 96, avg_perf: null, issues: [] },
      { key: "feature-trio", label: "3 lợi ích", n: 3, approved: 0, avg_gpt: 78, avg_perf: null, issues: [] } ], styles: [],
      repeated_issues: [{ note: "Tiêu đề chiếm 3 dòng", n: 4 }, { note: "CTA sát mép", n: 2 }], sources: {} });
    expect(rules.map((r) => r.id)).toEqual(["tpl-good-tech-spec-card", "tpl-perf-tech-spec-card", "tpl-weak-feature-trio", "issue-Tiêu đề chiếm 3 dòng"]);
  });
});

describe("V4.3 skills + adapter ảnh AI", () => {
  it("6 skill có đủ hồ sơ; nạp theo mode; ghi phiên bản", () => {
    expect(SKILLS.length).toBe(6);
    for (const s of SKILLS) {
      expect(s.source.license.length).toBeGreaterThan(2);
      expect(s.tests.length).toBeGreaterThan(0);
      expect(s.validation.length).toBeGreaterThan(0);
      expect(s.failure.length).toBeGreaterThan(0);
      if (s.source.commit) expect(s.source.commit).toMatch(/^[0-9a-f]{40}$/);
    }
    const ids = skillsFor("infographic", { product: false, aiImage: false }).map((s) => s.id);
    expect(ids).toContain("kavix-brand-design");
    expect(ids).not.toContain("creative-image-gen");
    expect(ids).not.toContain("kavix-product-fidelity");
    expect(Object.keys(skillVersions(skillsFor("text_to_image", { product: true, aiImage: true })))).toContain("creative-image-gen");
  });
  it("fail closed: chưa bật/chưa có model/giá/người xác minh → không dùng được", () => {
    expect(usableImageProvider(CREATIVE_DEFAULTS)).toBeNull();
    const s = { ...CREATIVE_DEFAULTS, enabled: true, ai_generation: true, image_providers: [{ id: "openai" as const, enabled: true, model: "x", price_vnd_per_image: 1000, price_verified_by: "agent:A13", price_verified_at: "2026-12-16" }] };
    expect(usableImageProvider(s)).toBeNull();     // AI tự xác minh giá → không chấp nhận
    s.image_providers[0].price_verified_by = "user:ceo";
    expect(usableImageProvider(s)?.id).toBe("openai");
    delete process.env.OPENAI_API_KEY;
    expect(imageProviderStatus(s, "generate").reasons.join(" ")).toMatch(/OPENAI_API_KEY/);
    expect(imageProviderStatus(CREATIVE_DEFAULTS, "generate").ready).toBe(false);
  });
  it("CEO 16/12: Gemini tối đa 3 lượt/ngày; GPT được ưu tiên trước Gemini; hết lượt → không gọi", () => {
    expect(providerDailyMax({ id: "gemini" })).toBe(3);
    expect(providerDailyMax({ id: "gemini", max_per_day: 1 })).toBe(1);
    expect(providerDailyMax({ id: "openai" })).toBeNull();
    const pv = (id: "openai" | "gemini") => ({ id, enabled: true, model: `${id}-img`, price_vnd_per_image: 1400, price_verified_by: "user:ceo", price_verified_at: "2026-12-16" });
    const s = { ...CREATIVE_DEFAULTS, enabled: true, ai_generation: true, image_providers: [pv("openai"), pv("gemini")] };
    process.env.GEMINI_API_KEY = "test-gemini"; process.env.OPENAI_API_KEY = "test-openai";
    try {
      expect(imageProviderStatus(s, "generate").provider?.id).toBe("openai");
      delete process.env.OPENAI_API_KEY;                                     // GPT chưa có khóa → Gemini
      expect(imageProviderStatus(s, "generate", { gemini: 2 }).provider?.id).toBe("gemini");
      const full = imageProviderStatus(s, "generate", { gemini: 3 });
      expect(full.ready).toBe(false);
      expect(full.reasons.join(" ")).toMatch(/Hết lượt hôm nay \(gemini 3\/3\)/);
    } finally { delete process.env.GEMINI_API_KEY; delete process.env.OPENAI_API_KEY; }
  });
  it("ảnh nền: có chữ in sẵn / là tài liệu / không phải cảnh thoáng → không dùng", () => {
    expect(bgOk({ has_printed_text: false, is_document: false, clean_scene: true })).toBe(true);
    expect(bgOk({ has_printed_text: true, is_document: false, clean_scene: true })).toBe(false);
    expect(bgOk({ has_printed_text: false, is_document: true, clean_scene: true })).toBe(false);
    expect(bgOk({ has_printed_text: false, is_document: false, clean_scene: false })).toBe(false);
  });
  it("kích thước gửi nhà cung cấp: bội 16, giữ tỉ lệ, ≥ 655.360 điểm ảnh; prompt nền không chữ/sản phẩm", () => {
    for (const [w, h] of [[1080, 1350], [1200, 628], [1080, 1920], [800, 600]]) {
      const z = providerSize(w, h);
      expect(z.w % 16 + z.h % 16).toBe(0);
      expect(z.w * z.h).toBeGreaterThanOrEqual(655_360 * 0.97);
      expect(Math.abs(z.w / z.h - w / h) / (w / h)).toBeLessThan(0.03);
    }
    expect(safeBackgroundPrompt("factory hall <script>")).toMatch(/No text.*no product/);
    expect(safeBackgroundPrompt("x <script>")).not.toMatch(/<script>/);
  });
});

describe("V4.3 quy tắc chấm GPT (backend)", () => {
  const raw = (o: Record<string, unknown> = {}) => GptReview.parse({ scores: { technical_accuracy: 19, brand_compliance: 14, visual_aesthetics: 14, marketing_effectiveness: 14, creativity: 9, content_relevance: 9, typography_layout: 9, image_quality: 5 }, total_score: 93, hard_fail: false, decision: "APPROVED", ...o });
  const opt = { fidelityHuman: false, fidelityFail: false, codeBlocking: false };
  it("tính lại tổng, ngưỡng 90/80, hard fail, critical, người kiểm, nhận xét chung chung", () => {
    expect(finalizeReview(raw(), opt).decision).toBe("APPROVED");
    expect(finalizeReview(raw({ total_score: 100 }), opt).total).toBe(93);
    expect(finalizeReview(raw({ scores: { technical_accuracy: 17, brand_compliance: 13, visual_aesthetics: 12, marketing_effectiveness: 12, creativity: 8, content_relevance: 8, typography_layout: 8, image_quality: 4 }, revision_instructions: ["Giảm cỡ tiêu đề 10%"] }), opt).decision).toBe("REVISION_REQUIRED");
    expect(finalizeReview(raw({ scores: { technical_accuracy: 12, brand_compliance: 10, visual_aesthetics: 10, marketing_effectiveness: 10, creativity: 6, content_relevance: 8, typography_layout: 8, image_quality: 4 } }), opt).decision).toBe("REJECTED");
    expect(finalizeReview(raw({ hard_fail: true }), opt).decision).toBe("REJECTED");
    expect(finalizeReview(raw(), { ...opt, fidelityFail: true }).decision).toBe("REJECTED");
    expect(finalizeReview(raw(), { ...opt, fidelityHuman: true }).decision).toBe("HUMAN_REVIEW_REQUIRED");
    expect(finalizeReview(raw({ unverified_claims: ["IEC?"] }), opt).decision).toBe("HUMAN_REVIEW_REQUIRED");
    expect(finalizeReview(raw({ critical_errors: ["Sai màu lõi"], revision_instructions: ["Đổi lại ảnh sản phẩm gốc đã duyệt"] }), opt).decision).toBe("REVISION_REQUIRED");
    expect(finalizeReview(raw({ critical_errors: ["Sai màu lõi"] }), opt).decision).toBe("HUMAN_REVIEW_REQUIRED");
    const vague = { severity: "minor", location: "toàn ảnh", description: "chưa đẹp", cause: "", fix: "làm đẹp hơn", acceptance_criteria: "đẹp", reference: "" } as const;
    expect(isVague(vague)).toBe(true);
    const f = finalizeReview(raw({ scores: { technical_accuracy: 17, brand_compliance: 13, visual_aesthetics: 12, marketing_effectiveness: 12, creativity: 8, content_relevance: 8, typography_layout: 8, image_quality: 4 }, issues: [vague] }), opt);
    expect(f.vague_dropped).toBe(1);
    expect(f.decision).toBe("HUMAN_REVIEW_REQUIRED");   // cần sửa nhưng không có chỉ dẫn cụ thể → không vòng sửa mù
  });
});

describe("V4.3 Designer theo quy tắc (không AI)", () => {
  const ctx = (o: Partial<DesignContext> = {}): DesignContext => ({ request: "Ảnh quảng cáo F120", mode: "text_to_image", channel: "facebook", sku: "F120-KV15S2LZ", product: null,
    spec_rows: [["Số lõi", "2"], ["Chống nhiễu", "Băng AL/PET + dây thoát nhiễu"], ["Vỏ", "LSZH 0,75 mm, RAL 2004"]], spec_source: "MES", facts_text: "Số lõi: 2 Vỏ LSZH 0,75 mm RAL 2004", claims: [],
    diagram: null, photo: { asset_id: "0b7c2d1e-2222-4222-8222-222222222222", mask_asset_id: null, ref_id: null, approved: true, aspect: 8, sku: "F120-KV15S2LZ" }, background: null, brand: null, hotline: "0965 639 719", playbook: [], article: null, skills: [], ...o });
  it("đoán kênh; 3 concept khác template; số lạ bị loại", () => {
    expect(detectChannel("Đăng Fanpage tuần sau")).toBe("facebook");
    expect(detectChannel("story zalo")).toBe("facebook_story");
    const d = ruleBasedDesign(ctx());
    expect(d.concepts.length).toBe(3);
    const v = validateDesign({ ...d, concepts: d.concepts.map((x, i) => (i === 0 ? { ...x, features: ["Chịu lửa 950 °C trong 180 phút", "Vỏ LSZH 0,75 mm"] } : x)) }, ctx());
    expect(v.out.concepts[0].features).toEqual(["Vỏ LSZH 0,75 mm"]);
    expect(v.problems.join(" ")).toMatch(/950|180/);
  });
  it("thiếu ảnh nền thật → không chọn template cần ảnh nền", () => {
    const d = ruleBasedDesign(ctx({ background: null }));
    expect(d.concepts.map((x) => x.template_id)).not.toContain("application-inset");
    expect(d.concepts.map((x) => x.template_id)).not.toContain("factory-photo-band");
  });
});
