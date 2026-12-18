/* V4.3 — luồng đầu-cuối trên DB kiểm thử: cờ, tạo ảnh (1 hoặc 3 concept), SKU mơ hồ, tìm kiếm tiếng Việt, đa dạng (chống lặp 30 ngày),
   backlog từ kế hoạch nội dung (không trùng), lô hàng loạt (lỗi từng mục độc lập), Playbook (chỉ người duyệt). Không gọi AI thật (AI_MODE=mock). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import sharp from "sharp";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, asDefiner } from "./helpers";
import { putBytes } from "@/creative/storage";
import { normalizeOriginal } from "@/creative/imaging";
import { startDesign, processBatch, parseFormat } from "@/creative/flow";
import { setFlag } from "@/creative/settings";
import { submitForReview, useForContent } from "@/creative/store";
import { mockReviewFrom } from "@/creative/review";
import { parseSearch, searchLibrary } from "@/creative/search";
import { proposeBacklog, previewBatch, confirmBatch } from "@/creative/backlog";
import { proposePlaybook, decidePlaybook, creativeKpis } from "@/creative/learning";
import { creativeSettings } from "@/creative/settings";
import { fixtureProduct, fixtureFactory } from "./fixtures/creative";

let org: string, actor: string;
const ctx = () => ({ orgId: org, actor, role: "kmc_web" as const });
const SPEC = { cores: 2, conductor_mat: "BC", insulation: "SIL", ins_thickness_mm: 0.6, shield: true, drain_wires: 15, sheath: "LSZH", sheath_thickness_mm: 0.75, sheath_color: "RAL 2004", core_colors: ["Trắng", "Nâu"] };
const HIGH = { scores: { technical_accuracy: 19, brand_compliance: 14, visual_aesthetics: 14, marketing_effectiveness: 14, creativity: 9, content_relevance: 9, typography_layout: 9, image_quality: 5 }, total_score: 93 };

async function addAsset(bytes: Buffer, o: { title: string; category: string; subject: string; codes?: string[] }) {
  return withOrg(ctx(), async (c) => {
    const n = await normalizeOriginal(bytes);
    const s = await putBytes(c, org, n.bytes, n.mime, "db", 150);
    return (await c.query(
      `insert into kmc.media_assets (org_id, kind, title, sha256, mime_type, size_bytes, storage, storage_path, source, rights, approved, subject, product_codes, width, height, status, category, origin, search_text)
       values ($1,'image',$2,$3,$4,$5,$6,$7,'upload','owned',true,$8,$9,$10,$11,'ready',$12,'real_photo',$13) returning id`,
      [org, o.title, s.sha256, s.mime_type, s.size_bytes, s.storage, s.storage_path, o.subject, o.codes ?? [], n.width, n.height, o.category, `${o.title} ${o.category}`.toLowerCase()])).rows[0].id as string;
  });
}

beforeAll(async () => {
  org = await resetDb();
  actor = `user:${await makeUser(org, "mkt2@kavix.test", "admin")}`;
  await asDefiner(async (c) => {
    for (const [code, name] of [["F120-KV15S2LZ", "KAVIX F120 2x1.5 chống nhiễu"], ["F120-KV25S2LZ", "KAVIX F120 2x2.5 chống nhiễu"]])
      await c.query("insert into kmc.mes_products (org_id, code, brand, sales_name, spec_version, spec_status, released_at, spec, source_ref) values ($1,$2,'KAVIX',$3,1,'RELEASED',now(),$4,'test')", [org, code, name, JSON.stringify(SPEC)]);
  });
  const prod = await addAsset(await fixtureProduct(), { title: "Đoạn cáp F120 2x1.5 (ảnh tổng hợp kiểm thử)", category: "product", subject: "product", codes: ["F120-KV15S2LZ"] });
  await addAsset(fixtureFactory(), { title: "Dây chuyền bọc cáp nhà máy BMT", category: "factory", subject: "factory" });
  await withOrg(ctx(), (c) => c.query("insert into kmc.product_references (org_id, sku, version, asset_id, mask_method, status, approved_by, approved_at) values ($1,'F120-KV15S2LZ',1,$2,'auto_uniform_bg','approved',$3,now())", [org, prod, actor]));
  process.env.AI_MODE = "mock";
}, 180000);
afterAll(async () => { delete process.env.AI_MODE; await closePool(); });

describe("V4.3 luồng tạo ảnh", () => {
  it("khổ ảnh: 6 khổ chuẩn + tùy chỉnh có giới hạn", () => {
    expect(parseFormat("800x600")).toEqual({ w: 800, h: 600 });
    expect(parseFormat("1500x500")).toEqual({ w: 1500, h: 500 });
    expect(() => parseFormat("5000x5000")).toThrow(/320–4096/);
    expect(() => parseFormat("abc")).toThrow(/không hợp lệ/);
  });
  it("Creative Studio tắt → không tạo; bật cờ (có audit) → tạo 1 ảnh từ concept tốt nhất, hoặc đủ 3 concept", async () => {
    await expect(startDesign(ctx(), { request: "Ảnh F120 2x1.5 cho Facebook", mode: "ad_design", format: "1080x1350" })).rejects.toThrow(/đang tắt/);
    await withOrg(ctx(), (c) => setFlag(c, org, actor, "enabled", true));
    const audit = await withOrg(ctx(), async (c) => (await c.query("select count(*)::int n from kmc.audit_logs where action = 'creative.flag'")).rows[0].n);
    expect(audit).toBe(1);
    const one = await startDesign(ctx(), { request: "Ảnh quảng cáo F120 2x1.5 cho Facebook", mode: "ad_design", format: "1080x1350" });
    expect(one.status).toBe("created");
    expect(one.designs.length).toBe(1);
    expect(one.designs[0].blocking).toBe(false);
    expect(one.engine).toBe("rules");
    expect(one.ai_background.used).toBe(false);
    const all = await startDesign(ctx(), { request: "Ảnh quảng cáo F120 2x1.5 cho website", sku: "F120-KV15S2LZ", mode: "ad_design", format: "1200x628", concepts: "all" });
    expect(all.designs.length).toBe(3);
    const b = await withOrg(ctx(), async (c) => (await c.query("select status, jsonb_array_length(concepts) n, sku from kmc.creative_briefs where id = $1", [all.brief_id])).rows[0]);
    expect(b).toEqual({ status: "done", n: 3, sku: "F120-KV15S2LZ" });
  });
  it("SKU mơ hồ → lưu brief 'needs_input' với danh sách mã, không đoán", async () => {
    const r = await startDesign(ctx(), { request: "Làm ảnh cáp F120", mode: "ad_design", format: "1080x1080" });
    expect(r.status).toBe("needs_input");
    expect(r.needs_input!.options.map((o) => o.code).sort()).toEqual(["F120-KV15S2LZ", "F120-KV25S2LZ"]);
  });
});

describe("V4.3 thư viện: tìm kiếm + đa dạng", () => {
  it("tìm bằng câu tiếng Việt", async () => {
    const f = await withOrg(ctx(), (c) => searchLibrary(c, parseSearch("ảnh nhà máy thật")));
    expect(f.map((x) => x.title)).toContain("Dây chuyền bọc cáp nhà máy BMT");
    expect(f.every((x) => x.category === "factory")).toBe(true);
    const mine = await withOrg(ctx(), (c) => searchLibrary(c, parseSearch("ảnh F120 2x1.5 chưa duyệt khổ ngang")));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((x) => (x.width ?? 0) > (x.height ?? 0) && !x.approved)).toBe(true);
  });
  it("ảnh đã duyệt dùng 1 lần/kênh trong 30 ngày; kênh khác vẫn dùng được", async () => {
    await withOrg(ctx(), (c) => setFlag(c, org, actor, "gpt_review", true));
    const r = await startDesign(ctx(), { request: "Ảnh quảng cáo F120 2x1.5 cho Facebook", mode: "ad_design", format: "1080x1080" });
    const o = await submitForReview(org, actor, r.designs[0].doc_id, { mock: (ch) => mockReviewFrom(ch, [], HIGH) });
    expect(o.decision).toBe("APPROVED");
    const asset = await withOrg(ctx(), async (c) => (await c.query("select render_asset_id from kmc.creative_versions where doc_id = $1 order by version desc limit 1", [r.designs[0].doc_id])).rows[0].render_asset_id);
    await withOrg(ctx(), (c) => useForContent(c, org, asset, null, "facebook"));
    await expect(withOrg(ctx(), (c) => useForContent(c, org, asset, null, "facebook"))).rejects.toThrow(/30 ngày/);
    await withOrg(ctx(), (c) => useForContent(c, org, asset, null, "website"));
    const k = await withOrg(ctx(), creativeKpis);
    expect(k.qualified_leads_from_creative).toBeNull();     // chưa có dữ liệu → "chưa xác định", không phải 0
  });
});

describe("V4.3 backlog + hàng loạt", () => {
  it("backlog từ kế hoạch nội dung tháng này; chạy lại không tạo trùng", async () => {
    const d = new Date(); const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    await asDefiner((c) => c.query("insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,$2,$3,'approved','system:test')",
      [org, `content_plan:${m}`, JSON.stringify({ items: [{ keyword: "Cáp chống cháy cho hệ thống báo cháy", pillar: "f120", audience: "nha_thau" }, { keyword: "Cách đọc mã cáp F120", pillar: "edu" }] })]));
    const s = await withOrg(ctx(), creativeSettings);
    const a = await withOrg(ctx(), (c) => proposeBacklog(c, org, s));
    expect(a.created).toBeGreaterThanOrEqual(2);
    const b = await withOrg(ctx(), (c) => proposeBacklog(c, org, s));
    expect(b.created).toBe(0);
    expect(b.skipped).toBe(a.created);
    const real = await withOrg(ctx(), async (c) => (await c.query("select count(*)::int n from kmc.creative_jobs where required_provider = 'human_photo' and estimated_cost_vnd is null")).rows[0].n);
    expect(real).toBeGreaterThan(0);   // ảnh nhà máy/chất lượng/công trình = chụp thật, không AI
  });
  it("lô: xem trước → xác nhận → chạy; mục lỗi không làm hỏng mục khác", async () => {
    const items = [
      { request: "Ảnh F120 2x1.5 cho Facebook", sku: "F120-KV15S2LZ", format: "1080x1080" },
      { request: "Ảnh cáp F120", format: "1080x1350" },                          // SKU mơ hồ → needs_input
      { request: "Ảnh F120 2x1.5 khổ lỗi", sku: "F120-KV15S2LZ", format: "5000x5000" }, // lỗi khi chạy
      { request: "", format: "1080x1080" },                                     // bị loại lúc xem trước
    ];
    const p = previewBatch(items, { maxItems: 50, designerCostVnd: null, useAi: false });
    expect(p.count).toBe(3);
    const { batch_id } = await withOrg(ctx(), (c) => confirmBatch(c, org, actor, items, p));
    await expect(processBatch(ctx(), batch_id)).rejects.toThrow(/hàng loạt/);
    await withOrg(ctx(), (c) => setFlag(c, org, actor, "batch", true));
    const r = await processBatch(ctx(), batch_id, { maxItems: 10 });
    expect(r).toEqual({ done: 1, failed: 2, needs_input: 1, remaining: 0 });   // mục lỗi thử 2 lần rồi dừng
    const st = await withOrg(ctx(), async (c) => (await c.query("select status, count(*)::int n from kmc.creative_jobs where batch_id = $1 group by 1 order by 1", [batch_id])).rows);
    expect(st).toEqual([{ status: "failed", n: 1 }, { status: "succeeded", n: 2 }]);
  });
});

describe("V4.3 Playbook", () => {
  it("chưa đủ bằng chứng → không đề xuất; AI không duyệt được Playbook", async () => {
    const p = await withOrg(ctx(), (c) => proposePlaybook(c, org));
    expect(p.version).toBeNull();
    await asDefiner((c) => c.query("insert into kmc.creative_playbook (org_id, version, rules, summary) values ($1, 1, '[]', 'thử')", [org]));
    await expect(withOrg(ctx(), (c) => decidePlaybook(c, 1, true, "agent:A13"))).rejects.toThrow(/AI không được duyệt/);
    await withOrg(ctx(), (c) => decidePlaybook(c, 1, true, actor));
    const st = await withOrg(ctx(), async (c) => (await c.query("select status, approved_by from kmc.creative_playbook where version = 1")).rows[0]);
    expect(st).toEqual({ status: "active", approved_by: actor });
  });
});

describe("V4.3 P10 (CEO 16/12): nền không chữ in sẵn + trần Gemini 3 lượt/ngày", () => {
  it("ảnh nền thật phải qua kiểm của A13; ảnh có chữ in sẵn không được chọn làm nền", async () => {
    const { ensureBackgroundsChecked } = await import("@/creative/bg_check");
    const { loadDesignContext } = await import("@/creative/designer");
    await withOrg(ctx(), (c) => c.query("update kmc.media_assets set analysis = analysis - 'creative_bg' where category = 'factory'"));
    const off = await ensureBackgroundsChecked(org, { ...(await withOrg(ctx(), creativeSettings)), ai_editing: false });
    expect(off.checked).toBe(0);
    const bgOf = async () => withOrg(ctx(), async (c) => {
      const r = await loadDesignContext(c, { request: "Ảnh quảng cáo F120 2x1.5", mode: "ad_design", sku: "F120-KV15S2LZ", settings: await creativeSettings(c) });
      return r.ok ? r.ctx.background : "needs_input";
    });
    expect(await bgOf()).toBeNull();                                         // chưa kiểm → không dùng
    await withOrg(ctx(), (c) => setFlag(c, org, actor, "ai_editing", true));
    const r = await ensureBackgroundsChecked(org, await withOrg(ctx(), creativeSettings));
    expect(r.checked).toBeGreaterThan(0);
    expect((await bgOf())).not.toBeNull();                                   // mock: cảnh thoáng → dùng được
    await withOrg(ctx(), (c) => c.query(`update kmc.media_assets set analysis = jsonb_set(analysis, '{creative_bg,ok}', 'false') || jsonb_build_object('x', 1) where category = 'factory'`));
    expect(await bgOf()).toBeNull();                                         // có chữ in sẵn → bỏ
    await withOrg(ctx(), (c) => setFlag(c, org, actor, "ai_editing", false));
  });

  it("Gemini: lượt thứ 4 trong ngày bị chặn ở máy chủ; lỗi không tính phí trả lại lượt", async () => {
    const { generateBackground } = await import("@/creative/providers");
    const sharp = (await import("sharp")).default;
    await asDefiner(async (c) => {
      for (const scope of ["ai:day", "ai:month", "ai:agent:A13:day"])
        await c.query("insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by) values ($1,$2,100000,kmc.budget_period($2),'ceo:test') on conflict (org_id, scope, period_start) do update set limit_amount = 100000", [org, scope]);
      await c.query(`update kmc.org_settings set value = value || $2 where org_id = $1 and key = 'creative_studio'`, [org, JSON.stringify({ ai_generation: true,
        image_providers: [{ id: "gemini", enabled: true, model: "gemini-nano-banana-2.1", price_vnd_per_image: 1400, price_verified_by: "user:ceo", price_verified_at: "2026-12-16" }] })]);
    });
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const png = (await sharp({ create: { width: 64, height: 80, channels: 3, background: "#203040" } }).png().toBuffer()).toString("base64");
    let calls = 0;
    const ok = (async () => { calls++; return new Response(JSON.stringify({ responseId: `r${calls}`, candidates: [{ content: { parts: [{ inlineData: { data: png } }] } }] }), { status: 200 }); }) as unknown as typeof fetch;
    const bad = (async () => { calls++; return new Response(JSON.stringify({ error: { message: "overloaded" } }), { status: 503 }); }) as unknown as typeof fetch;
    try {
      const s = await withOrg(ctx(), creativeSettings);
      const req = { prompt: "empty modern factory hall", width: 1080, height: 1350 };
      await expect(generateBackground(org, s, req, { purpose: "creative:background", f: bad })).rejects.toThrow(/503/);
      for (let i = 0; i < 3; i++) expect((await generateBackground(org, s, { ...req, prompt: `${req.prompt} ${i}` }, { purpose: "creative:background", f: ok })).provider).toBe("gemini");
      await expect(generateBackground(org, s, { ...req, prompt: "4th" }, { purpose: "creative:background", f: ok })).rejects.toThrow(/Hết lượt hôm nay \(gemini 3\/3\)/);
      expect(calls).toBe(4);                                                 // lượt 4 không gửi tới Google
      const spent = await withOrg(ctx(), async (c) => Number((await c.query("select spent from kmc.budgets where scope = 'ai:agent:A13:day' and period_start = kmc.budget_period('ai:agent:A13:day')")).rows[0].spent));
      expect(spent).toBe(4200);                                              // 3 × 1.400 đ; lượt lỗi không tính
    } finally { delete process.env.GEMINI_API_KEY; }
  });
});

describe("V4.3 P11 (CEO 16/12 23:38): ảnh Creative Studio cho bài Facebook", () => {
  it("cờ tắt → không làm gì; bật + có ảnh gốc SKU + A14 duyệt → ảnh Studio; đăng đọc đúng tệp đã duyệt", async () => {
    const { creativePhotoForArticle, creativePhotoJpeg, linkCreativePhoto } = await import("@/creative/social");
    const { mockReviewFrom: mr } = await import("@/creative/review");
    const art = { title: "Cáp F120-KV15S2LZ cho hệ thống báo cháy", text: "Cáp tín hiệu chống cháy F120-KV15S2LZ dùng cho mạch báo cháy địa chỉ, đi trong thang cáp công trình." };
    const off = await creativePhotoForArticle(org, art, { actor });
    expect(off.meta).toBeNull();
    expect(off.note).toBeUndefined();
    await withOrg(ctx(), (c) => setFlag(c, org, actor, "social_posts", true));
    const none = await creativePhotoForArticle(org, { title: "Nhà máy KAVIX tại Hưng Yên", text: "Giới thiệu dây chuyền sản xuất." }, { actor });
    expect(none.meta).toBeNull();
    expect(none.note).toMatch(/không gắn mã sản phẩm/);
    const r = await creativePhotoForArticle(org, art, { actor, mock: (ch) => mr(ch, [], HIGH) });
    expect(r.note).toBeUndefined();
    expect(r.meta?.kind).toBe("creative");
    expect(r.meta?.sku).toBe("F120-KV15S2LZ");
    expect(r.meta?.ai?.ok).toBe(true);
    const jpeg = await withOrg(ctx(), (c) => creativePhotoJpeg(c, r.meta!));
    expect(jpeg.subarray(0, 2).toString("hex")).toBe("ffd8");
    await expect(withOrg(ctx(), (c) => creativePhotoJpeg(c, { ...r.meta!, sha256: "0".repeat(64) }))).rejects.toThrow(/không còn khớp/);
    const item = await withOrg(ctx(), async (c) => (await c.query("insert into kmc.content_items (org_id, channel, content_type, title, created_by) values ($1,'facebook','social_post','t','agent:A06') returning id", [org])).rows[0].id as string);
    expect(await withOrg(ctx(), (c) => linkCreativePhoto(c, org, r.meta!, item, "facebook"))).toBeNull();
    const n = await withOrg(ctx(), async (c) => (await c.query("select count(*)::int n from kmc.creative_asset_links where asset_id = $1 and content_item_id = $2", [r.meta!.asset_id, item])).rows[0].n);
    expect(n).toBe(1);
    // A14 không duyệt → không dùng ảnh Studio (bài giữ ảnh cũ)
    const low = await creativePhotoForArticle(org, art, { actor, mock: (ch) => mr(ch, [], { ...HIGH, total_score: 70, scores: { technical_accuracy: 12, brand_compliance: 10, visual_aesthetics: 10, marketing_effectiveness: 10, creativity: 6, content_relevance: 8, typography_layout: 8, image_quality: 4 } }) });
    expect(low.meta).toBeNull();
    expect(low.note).toMatch(/A14/);
    await withOrg(ctx(), (c) => setFlag(c, org, actor, "social_posts", false));
  });
});

describe("V4.3 P12 (CEO 16/12 23:47): ảnh đại diện bài website", () => {
  it("cờ tắt → không làm gì; bài chung không SKU vẫn có ảnh 1200×628 do A14 duyệt; lần sau dùng lại ảnh đã gắn", async () => {
    const { websiteFeaturedImage } = await import("@/creative/social");
    const { mockReviewFrom: mr } = await import("@/creative/review");
    const item = await withOrg(ctx(), async (c) => (await c.query("insert into kmc.content_items (org_id, channel, content_type, title, created_by) values ($1,'website','blog','Nhà máy KAVIX','agent:A04') returning id", [org])).rows[0].id as string);
    const art = { id: item, title: "Cáp chống cháy cho tòa nhà cao tầng", text: "Yêu cầu cáp tín hiệu chống cháy trong hệ thống báo cháy tòa nhà, lắp đặt trong thang cáp." };
    const off = await websiteFeaturedImage(org, art);
    expect(off.img).toBeNull();
    expect(off.note).toBeUndefined();
    await withOrg(ctx(), (c) => setFlag(c, org, actor, "social_posts", true));
    const r = await websiteFeaturedImage(org, art, { mock: (ch) => mr(ch, [], HIGH) });
    expect(r.note).toBeUndefined();
    expect(r.img?.generated).toBe(true);
    expect(r.img?.jpeg.subarray(0, 2).toString("hex")).toBe("ffd8");
    const meta = await sharp(r.img!.jpeg).metadata();
    expect([meta.width, meta.height]).toEqual([1200, 628]);
    const again = await websiteFeaturedImage(org, art, { mock: () => { throw new Error("không được gọi lại A14"); } });
    expect(again.img?.generated).toBe(false);
    expect(again.img?.asset_id).toBe(r.img!.asset_id);
    await withOrg(ctx(), (c) => setFlag(c, org, actor, "social_posts", false));
  });
});

describe("V4.3 P13 (CEO 18/12 'Làm cả hai'): công cụ A01 + ảnh không gắn mã", () => {
  it("validateDesign: không SKU, không claim → bỏ phụ đề/ý kỹ thuật, giữ tiêu đề", async () => {
    const { validateDesign, ruleBasedDesign, loadDesignContext } = await import("@/creative/designer");
    const loaded = await withOrg(ctx(), async (c) => loadDesignContext(c, { request: "Cáp RS-485 cho BMS", mode: "from_article", noProduct: true, settings: await creativeSettings(c) }));
    if (!loaded.ok) throw new Error("needs_input");
    const dctx = { ...loaded.ctx, product: null, sku: null, claims: [], facts_text: "" };
    const base = ruleBasedDesign(dctx);
    const out = { ...base, brief: { ...base.brief, headline: "Chọn cáp tín hiệu cho BMS", subheadline: "Xoắn đôi chống nhiễu vi sai", features: ["Đo A–B khi nghiệm thu"] },
      concepts: base.concepts.map((c) => ({ ...c, headline: "Chọn cáp tín hiệu cho BMS", subheadline: "Chống nhiễu vi sai", features: ["Xoắn đôi chống nhiễu"] })) };
    const v = validateDesign(out, dctx);
    expect(v.out.brief.headline).toBe("Chọn cáp tín hiệu cho BMS");
    expect(v.out.brief.features).toEqual([]);
    expect(v.out.brief.subheadline).toBe("");
    for (const c of v.out.concepts) { expect(c.features).toEqual([]); expect(c.subheadline).toBe(""); }
    expect(v.problems.join(" ")).toMatch(/không gắn mã sản phẩm/);
  });
  it("A01: có đủ 3 công cụ; anh_tao theo mã SP → A14 chấm, gắn vào bài; anh_xem/anh_thu_vien đọc được", async () => {
    const { toolCatalog } = await import("@/v4/a01_api");
    const names = toolCatalog(org).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["anh_tao", "anh_thu_vien", "anh_xem", "video_tao"]));
    const { creativeToolsForTest } = await import("@/creative/a01");
    const ev: { tool: string; status: string; detail: string }[] = [];
    const t = Object.fromEntries(creativeToolsForTest(org, ev as never).map((x) => [x.name, x]));
    expect(await t.anh_tao.run({ yeu_cau: "Banner F120", kenh: "khong_co" })).toMatchObject({ loi: expect.stringMatching(/Kênh không hợp lệ/) });
    const item = await withOrg(ctx(), async (c) => (await c.query("insert into kmc.content_items (org_id, channel, content_type, title, created_by) values ($1,'facebook','social_post','A01 đặt ảnh','agent:A01') returning id", [org])).rows[0].id as string);
    const r = await t.anh_tao.run({ yeu_cau: "Ảnh sản phẩm F120-KV15S2LZ cho bài Facebook", kenh: "facebook", ma_san_pham: "F120-KV15S2LZ", content_item_id: item }) as Record<string, unknown>;
    expect(r.doc_id).toBeTruthy();
    expect(typeof r.a14).toBe("string");
    expect(String(r.xem)).toContain("/creative?tab=edit&doc=");
    expect(ev[0]?.tool).toBe("anh_tao");
    const xem = await t.anh_xem.run({ doc_id: r.doc_id }) as { thiet_ke: { doc_id: string }[] };
    expect(xem.thiet_ke[0].doc_id).toBe(r.doc_id);
    expect(Array.isArray(await t.anh_thu_vien.run({ cau: "ảnh F120 đã duyệt" }))).toBe(true);
  });
});

describe("V4.3 P14 (CEO 18/12 'Làm cả hai'): kế hoạch sáng tạo tuần + Học Creative", () => {
  const MON = new Date("2026-12-21T01:30:00Z");   // thứ Hai 08:30 giờ VN
  it("tuần ISO + nhắc A01 thứ Hai; đề xuất → duyệt → video vào lịch → ảnh dựng theo ngày", async () => {
    const P = await import("@/creative/plan");
    const { mockReviewFrom: mr } = await import("@/creative/review");
    const { loadPlan } = await import("@/video/auto");
    expect(P.isoWeek(MON)).toEqual({ week: "2026-W52", monday: "2026-12-21", sunday: "2026-12-27" });
    expect(P.isoWeek(new Date("2026-12-27T16:30:00Z")).week).toBe("2026-W52");   // CN 23:30 VN
    expect(P.isoWeek(new Date("2026-12-27T17:30:00Z")).week).toBe("2026-W53");   // thứ Hai 28/12 00:30 VN (2026 có 53 tuần)
    expect(await withOrg(ctx(), (c) => P.needsWeeklyPlan(c, MON))).toBe("2026-W52");
    expect(await withOrg(ctx(), (c) => P.needsWeeklyPlan(c, new Date("2026-12-21T00:30:00Z")))).toBeNull();   // 07:30 VN chưa đến giờ
    const topics = [
      { tru: "nha_may", chu_de: "Một ngày ở dây chuyền bọc cách điện", goc: "Hậu trường: mỗi công đoạn để làm gì cho hệ thống báo cháy", ngay: "2026-12-22", video_template: "factory" },
      { tru: "an_toan", chu_de: "Vì sao cáp báo cháy phải chịu lửa", goc: "Câu chuyện thoát hiểm: tín hiệu còn chạy khi lửa bùng", ngay: "2026-12-24" },
    ];
    await expect(withOrg(ctx(), (c) => P.proposePlan(c, org, "agent:A01", [{ ...topics[0], ngay: "2026-12-30" }], MON))).rejects.toThrow(/trong tuần/);
    await expect(withOrg(ctx(), (c) => P.proposePlan(c, org, "agent:A01", [{ ...topics[0], tru: "khac" }], MON))).rejects.toThrow(/trụ/);
    const p = await withOrg(ctx(), (c) => P.proposePlan(c, org, "agent:A01", topics, MON));
    expect(p.status).toBe("proposal");
    expect(await withOrg(ctx(), (c) => P.needsWeeklyPlan(c, MON))).toBeNull();
    await expect(withOrg(ctx(), (c) => P.decidePlan(c, org, "agent:A01", "2026-W52", true))).rejects.toThrow(/AI không được duyệt/);
    const ok = await withOrg(ctx(), (c) => P.decidePlan(c, org, actor, "2026-W52", true, "ok"));
    expect(ok.status).toBe("approved");
    expect(ok.topics[0].video?.brief_id).toBeTruthy();
    expect(ok.topics[1].video).toBeNull();
    const vp = await withOrg(ctx(), loadPlan);
    expect(vp.some((b) => b.id === ok.topics[0].video?.brief_id && b.date === "2026-12-22")).toBe(true);
    await expect(withOrg(ctx(), (c) => P.proposePlan(c, org, "agent:A01", topics, MON))).rejects.toThrow(/đã được duyệt/);
    // Thứ Hai: chỉ chủ đề ngày 22 (≤ ngày mai) được dựng ảnh; chủ đề 24 chờ.
    expect(await P.creativePlanTick(org, MON, { mock: (ch) => mr(ch, [], HIGH) })).toBe(1);
    expect(await P.creativePlanTick(org, MON, { mock: (ch) => mr(ch, [], HIGH) })).toBe(0);
    const after = (await withOrg(ctx(), P.loadPlans)).find((x) => x.week === "2026-W52")!;
    expect(after.topics[0].image.status).toBe("xong");
    expect(after.topics[0].image.doc_id).toBeTruthy();
    expect(after.topics[1].image.status).toBe("cho");
  });
  it("Học Creative: cờ tắt → không chạy; bật → 1 lần/tuần vào thứ Hai", async () => {
    const P = await import("@/creative/plan");
    expect(await withOrg(ctx(), (c) => P.creativeLearningTick(c, org, MON))).toBe(0);
    await withOrg(ctx(), (c) => setFlag(c, org, actor, "learning", true));
    expect(await withOrg(ctx(), (c) => P.creativeLearningTick(c, org, new Date("2026-12-22T03:00:00Z")))).toBe(0);   // thứ Ba
    expect(await withOrg(ctx(), (c) => P.creativeLearningTick(c, org, MON))).toBe(1);
    expect(await withOrg(ctx(), (c) => P.creativeLearningTick(c, org, MON))).toBe(0);
    await withOrg(ctx(), (c) => setFlag(c, org, actor, "learning", false));
  });
  it("A01: ke_hoach_sang_tao đọc dữ liệu (trụ, kho ảnh, kế hoạch gần đây)", async () => {
    const { creativeToolsForTest } = await import("@/creative/a01");
    const t = Object.fromEntries(creativeToolsForTest(org).map((x) => [x.name, x]));
    const r = await t.ke_hoach_sang_tao.run({}) as Record<string, unknown>;
    expect(Object.keys(r.tru as object)).toEqual(["an_toan", "nha_may", "cong_trinh"]);
    expect(Array.isArray(r.kho_anh_that)).toBe(true);
    expect((r.ke_hoach_gan_day as unknown[]).length).toBeGreaterThan(0);
  });
});

describe("Video Worker: canh cổng HTTPS (18/12 lỗi 'Không kết nối được Video Worker')", () => {
  it("mất kết nối → audit đổi trạng thái + báo CEO 1 lần/ngày; có lại → audit ok", async () => {
    const { probeVideoWorker } = await import("@/video/probe");
    await withOrg(ctx(), (c) => c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'video_studio','{"worker_public_url":"https://w.test:10443"}','approved','t')
      on conflict (org_id, key) do update set value = kmc.org_settings.value || excluded.value`, [org]));
    const down = (async () => { throw new Error("connect ECONNREFUSED"); }) as unknown as typeof fetch;
    const up = (async () => new Response("ok", { status: 200 })) as unknown as typeof fetch;
    expect(await withOrg({ orgId: org, actor: "system:video", role: "kmc_worker" }, (c) => probeVideoWorker(c, org, down))).toBe(1);
    expect(await withOrg({ orgId: org, actor: "system:video", role: "kmc_worker" }, (c) => probeVideoWorker(c, org, down))).toBe(1);
    const q = (sql: string) => asDefiner(async (c) => Number((await c.query(sql)).rows[0].n));
    expect(await q("select count(*) n from kmc.audit_logs where action = 'video.worker_probe'")).toBe(1);
    expect(await q("select count(*) n from kmc.notifications where dedupe_key like 'video-worker-down:%'")).toBe(await q("select count(*) n from kmc.users where status = 'active' and role = 'ceo'"));
    expect(await withOrg({ orgId: org, actor: "system:video", role: "kmc_worker" }, (c) => probeVideoWorker(c, org, up))).toBe(0);
    expect(await q("select count(*) n from kmc.audit_logs where action = 'video.worker_probe' and detail->>'ok' = 'true'")).toBe(1);
  });
});
