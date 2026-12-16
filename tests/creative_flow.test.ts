/* V4.3 — luồng đầu-cuối trên DB kiểm thử: cờ, tạo ảnh (1 hoặc 3 concept), SKU mơ hồ, tìm kiếm tiếng Việt, đa dạng (chống lặp 30 ngày),
   backlog từ kế hoạch nội dung (không trùng), lô hàng loạt (lỗi từng mục độc lập), Playbook (chỉ người duyệt). Không gọi AI thật (AI_MODE=mock). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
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
