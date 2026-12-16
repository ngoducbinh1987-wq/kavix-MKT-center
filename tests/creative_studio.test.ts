/* V4.3 Creative Studio — luồng DB đầy đủ: bối cảnh (SKU từ MES) → Designer (3 concept) → thiết kế + phiên bản → sửa bằng lệnh tiếng Việt
   → kiểm duyệt (code → GPT A14 mock → tự sửa tối đa 2 lần → người) → dùng cho bài viết. Kiểm các chốt chặn DB (không tự duyệt, không xóa, bất biến).
   GPT ở đây là MOCK (AI_MODE=mock) — kiểm cơ chế, không đo chất lượng GPT thật. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, asDefiner } from "./helpers";
import { putBytes } from "@/creative/storage";
import { normalizeOriginal } from "@/creative/imaging";
import { loadDesignContext, runDesigner } from "@/creative/designer";
import { createDesign, editDesign, restoreVersion, submitForReview, humanDecision, useForContent, latest, approvedImagesForPublishing } from "@/creative/store";
import { creativeSettings } from "@/creative/settings";
import { mockReviewFrom } from "@/creative/review";
import { fixtureProduct, fixtureFactory } from "./fixtures/creative";

let org: string, user: string, actor: string;
const ctx = () => ({ orgId: org, actor, role: "kmc_web" as const });
const SPEC = { cores: 2, conductor_mat: "BC", insulation: "SIL", ins_thickness_mm: 0.6, shield: true, drain_wires: 15, sheath: "LSZH", sheath_thickness_mm: 0.75, sheath_color: "RAL 2004", core_colors: ["Trắng", "Nâu"] };
let prodAsset: string;
const HIGH = { scores: { technical_accuracy: 19, brand_compliance: 14, visual_aesthetics: 14, marketing_effectiveness: 14, creativity: 9, content_relevance: 9, typography_layout: 9, image_quality: 5 }, total_score: 93 };

async function addAsset(bytes: Buffer, o: { title: string; category: string; subject: string; codes?: string[]; approved?: boolean }) {
  return withOrg(ctx(), async (c) => {
    const n = await normalizeOriginal(bytes);
    const s = await putBytes(c, org, n.bytes, n.mime, "db", 150);
    return (await c.query(
      `insert into kmc.media_assets (org_id, kind, title, sha256, mime_type, size_bytes, storage, storage_path, source, rights, approved, subject, product_codes, width, height, status, category, origin)
       values ($1,'image',$2,$3,$4,$5,$6,$7,'upload','owned',$8,$9,$10,$11,$12,'ready',$13,'real_photo') returning id`,
      [org, o.title, s.sha256, s.mime_type, s.size_bytes, s.storage, s.storage_path, o.approved ?? true, o.subject, o.codes ?? [], n.width, n.height, o.category])).rows[0].id as string;
  });
}

beforeAll(async () => {
  org = await resetDb();
  user = await makeUser(org, "mkt@kavix.test", "admin");
  actor = `user:${user}`;
  await asDefiner(async (c) => {
    for (const [code, name] of [["F120-KV15S2LZ", "KAVIX F120 2x1.5 chống nhiễu"], ["F120-KV25S2LZ", "KAVIX F120 2x2.5 chống nhiễu"]])
      await c.query("insert into kmc.mes_products (org_id, code, brand, sales_name, spec_version, spec_status, released_at, spec, source_ref) values ($1,$2,'KAVIX',$3,1,'RELEASED',now(),$4,'test')", [org, code, name, JSON.stringify(SPEC)]);
    await c.query("insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'video_studio',$2,'approved','system:test') on conflict (org_id, key) do update set value = excluded.value", [org, JSON.stringify({ hotline: "0965 639 719" })]);
  });
  prodAsset = await addAsset(await fixtureProduct(), { title: "Đoạn cáp F120 2x1.5 (ảnh tổng hợp kiểm thử)", category: "product", subject: "product", codes: ["F120-KV15S2LZ"] });
  await addAsset(fixtureFactory(), { title: "Dây chuyền bọc cáp nhà máy BMT", category: "factory", subject: "factory" });
  await withOrg(ctx(), (c) => c.query("insert into kmc.product_references (org_id, sku, version, asset_id, mask_method, status, approved_by, approved_at) values ($1,'F120-KV15S2LZ',1,$2,'auto_uniform_bg','approved',$3,now())", [org, prodAsset, actor]));
}, 180000);
afterAll(async () => { delete process.env.AI_MODE; await closePool(); });

describe("V4.3 migration 0100", () => {
  it("có A13 (Claude) + A14 (OpenAI), 6 skill, cờ mặc định tắt, bộ nhận diện v1 nháp", async () => {
    const r = await withOrg(ctx(), async (c) => ({
      a: (await c.query("select agent_id, provider from kmc.agent_configs where agent_id in ('A13','A14') and is_current order by agent_id")).rows,
      sk: Number((await c.query("select count(*) n from kmc.skills_registry where skill_id like 'creative-%' or skill_id like 'kavix-%'")).rows[0].n),
      s: await creativeSettings(c),
      b: (await c.query("select version, status from kmc.creative_brand_versions")).rows,
    }));
    expect(r.a).toEqual([{ agent_id: "A13", provider: null }, { agent_id: "A14", provider: "openai" }]);
    expect(r.sk).toBe(6);
    expect([r.s.enabled, r.s.ai_generation, r.s.ai_editing, r.s.gpt_review, r.s.batch, r.s.learning]).toEqual([false, false, false, false, false, false]);
    expect(r.b).toEqual([{ version: 1, status: "draft" }]);
  });
});

describe("V4.3 Designer + thiết kế + phiên bản", () => {
  let docId: string;
  it("nhận SKU từ câu tiếng Việt; mơ hồ thì hỏi lại", async () => {
    await withOrg(ctx(), async (c) => {
      const s = await creativeSettings(c);
      const a = await loadDesignContext(c, { request: "Tạo ảnh quảng cáo cáp F120 2x1.5 cho Facebook", mode: "ad_design", settings: s });
      expect(a.ok && a.ctx.sku).toBe("F120-KV15S2LZ");
      expect(a.ok && a.ctx.channel).toBe("facebook");
      expect(a.ok && a.ctx.photo?.approved).toBe(true);
      const b = await loadDesignContext(c, { request: "Làm ảnh cáp F120", mode: "ad_design", settings: s });
      expect(b.ok).toBe(false);
      if (!b.ok) expect(b.needs_input.options.map((x) => x.code)).toEqual(["F120-KV15S2LZ", "F120-KV25S2LZ"]);
    });
  });

  it("Designer (cờ tắt → quy tắc, 0 đ): 3 concept khác template, không số ngoài MES", async () => {
    const r = await withOrg(ctx(), async (c) => {
      const s = await creativeSettings(c);
      const x = await loadDesignContext(c, { request: "Tạo ảnh quảng cáo cáp F120 2x1.5 cho Facebook", mode: "text_to_image", settings: s });
      if (!x.ok) throw new Error("ctx");
      return { d: await runDesigner(org, x.ctx, s), ctx: x.ctx };
    });
    expect(r.d.engine).toBe("rules");
    expect(r.d.cost_vnd).toBe(0);
    expect(r.d.out.concepts.length).toBe(3);
    expect(new Set(r.d.out.concepts.map((x) => x.template_id)).size).toBe(3);
    expect(r.d.skill_versions["kavix-product-fidelity"]).toBe("1.0.0");
    const created = await withOrg(ctx(), async (c) => {
      const b = (await c.query("insert into kmc.creative_briefs (org_id, mode, request, brief, concepts, chosen_concept, sku, channel, status) values ($1,'text_to_image',$2,$3,$4,0,$5,'facebook','producing') returning id",
        [org, r.ctx.request, JSON.stringify(r.d.out.brief), JSON.stringify(r.d.out.concepts), r.ctx.sku])).rows[0].id;
      return createDesign(c, org, { ctx: r.ctx, brief: r.d.out.brief, concept: r.d.out.concepts[0], conceptIndex: 0, briefId: b, width: 1080, height: 1350, skills: r.d.skill_versions });
    });
    docId = created.doc_id;
    expect(created.version).toBe(1);
    expect(created.checks.items.filter((x) => x.status === "fail")).toEqual([]);
    expect(created.fidelity[0]?.status).toBe("PASS");
    const a = await withOrg(ctx(), async (c) => (await c.query("select source, review_status, approved, category, origin, product_codes, phash, skill_versions from kmc.media_assets where id = $1", [created.asset_id])).rows[0]);
    expect(a).toMatchObject({ source: "creative", review_status: "none", approved: false, origin: "composite_real_product", product_codes: ["F120-KV15S2LZ"] });
    expect(a.skill_versions["creative-canvas-design"]).toBe("1.0.0");
  }, 60000);

  it("sửa bằng lệnh tiếng Việt → phiên bản mới; logo không nhỏ hơn tối thiểu; không đổi màu sản phẩm", async () => {
    const r1 = await withOrg(ctx(), (c) => editDesign(c, org, docId, { command: "Giảm kích thước logo 15%" }));
    expect(r1.ok).toBe(true);
    const r2 = await withOrg(ctx(), (c) => editDesign(c, org, docId, { command: "Cho sản phẩm sang bên phải và tiêu đề sang bên trái" }));
    expect(r2.ok && r2.applied.join(" ")).toMatch(/Căn/);
    const r3 = await withOrg(ctx(), (c) => editDesign(c, org, docId, { command: "Xóa toàn bộ chữ, giữ nguyên sản phẩm" }));
    expect(r3.ok).toBe(true);
    const cur = await withOrg(ctx(), (c) => latest(c, docId));
    expect(cur.version).toBe(4);
    expect(cur.doc.layers.filter((l: { type: string; visible: boolean }) => l.type === "text" && l.visible)).toEqual([]);
    expect(cur.doc.layers.find((l: { type: string }) => l.type === "logo").w).toBeGreaterThanOrEqual(140);
    expect(cur.fidelity.overall).toBe("PASS");
    const r4 = await withOrg(ctx(), (c) => editDesign(c, org, docId, { ops: [{ op: "set_color", target: "product", color: "#ff0000" }] }));
    expect(r4.ok).toBe(false);
    const sel = await withOrg(ctx(), (c) => editDesign(c, org, docId, { command: "Chỉ chỉnh sửa vùng tôi đã chọn" }).catch((e) => e.code));
    expect(sel).toBe("NEEDS_SELECTION");
    const rs = await withOrg(ctx(), (c) => restoreVersion(c, org, docId, 1));
    expect(rs.version).toBe(5);
    const v1 = await withOrg(ctx(), async (c) => (await c.query("select doc from kmc.creative_versions where doc_id = $1 and version = 1", [docId])).rows[0].doc);
    const v5 = await withOrg(ctx(), async (c) => (await c.query("select doc, sha256 from kmc.creative_versions where doc_id = $1 and version = 5", [docId])).rows[0]);
    expect(v5.doc).toEqual(v1);
  }, 90000);

  it("phiên bản bất biến; ảnh thư viện không xóa được", async () => {
    await expect(withOrg(ctx(), (c) => c.query("update kmc.creative_versions set doc = '{}' where doc_id = $1 and version = 1", [docId]))).rejects.toThrow(/IMMUTABLE/);
    await expect(withOrg(ctx(), (c) => c.query("delete from kmc.media_assets where id = $1", [prodAsset]))).rejects.toThrow(/NO_DELETE|permission denied/);
  });

  it("kiểm duyệt khi cờ GPT tắt → PENDING_GPT_REVIEW; người dùng không tự đặt 'approved' được", async () => {
    const o = await submitForReview(org, actor, docId);
    expect(o.decision).toBe("PENDING_GPT_REVIEW");
    const cur = await withOrg(ctx(), (c) => latest(c, docId));
    await expect(withOrg(ctx(), (c) => c.query("update kmc.media_assets set review_status = 'approved' where id = $1", [cur.render_asset_id]))).rejects.toThrow(/MEDIA_APPROVAL_NEEDS_GPT/);
    await expect(withOrg(ctx(), (c) => c.query("update kmc.media_assets set approved = true where id = $1", [cur.render_asset_id]))).rejects.toThrow(/MEDIA_APPROVAL_NEEDS_GPT/);
    await expect(withOrg(ctx(), (c) => humanDecision(c, org, docId, "APPROVED", "duyệt luôn"))).rejects.toThrow(/NEEDS_GPT/);
    await expect(withOrg(ctx(), (c) => useForContent(c, org, cur.render_asset_id, null, "facebook"))).rejects.toThrow(/chưa được duyệt/);
  }, 60000);

  it("Designer (A13) không ghi được kết quả GPT; chỉ A14", async () => {
    const cur = await withOrg(ctx(), (c) => latest(c, docId));
    const row = [org, docId, cur.id, cur.render_asset_id, cur.sha256];
    await expect(withOrg({ orgId: org, actor: "agent:A13", role: "kmc_worker" }, (c) => c.query(
      "insert into kmc.creative_reviews (org_id, doc_id, version_id, asset_id, reviewer, total_score, decision, file_sha256, brand_guideline_version, product_reference_version, review_policy_version) values ($1,$2,$3,$4,'openai',95,'APPROVED',$5,'b','r','1.0')", row))).rejects.toThrow(/DESIGNER_FORBIDDEN/);
    await expect(withOrg(ctx(), (c) => c.query(
      "insert into kmc.creative_reviews (org_id, doc_id, version_id, asset_id, reviewer, total_score, decision, file_sha256, brand_guideline_version, product_reference_version, review_policy_version) values ($1,$2,$3,$4,'openai',95,'APPROVED',$5,'b','r','1.0')", row))).rejects.toThrow(/OPENAI_ONLY_A14/);
  });
});

describe("V4.3 GPT Art Director (mock) + vòng sửa tối đa 2 lần", () => {
  async function freshDoc(): Promise<string> {
    return withOrg(ctx(), async (c) => {
      const s = await creativeSettings(c);
      const x = await loadDesignContext(c, { request: "Ảnh sản phẩm F120 2x1.5", mode: "ad_design", sku: "F120-KV15S2LZ", settings: s });
      if (!x.ok) throw new Error("ctx");
      const d = await runDesigner(org, x.ctx, s);
      return (await createDesign(c, org, { ctx: x.ctx, brief: d.out.brief, concept: d.out.concepts[0], conceptIndex: 0, briefId: null, width: 1080, height: 1080, skills: d.skill_versions })).doc_id;
    });
  }
  beforeAll(async () => {
    process.env.AI_MODE = "mock";
    await asDefiner((c) => c.query("update kmc.org_settings set value = value || '{\"enabled\":true,\"gpt_review\":true}' where key = 'creative_studio'"));
  });

  it("GPT ≥ 90, không lỗi, Product Lock PASS → APPROVED; ảnh vào nguồn đăng; dùng cho bài viết được", async () => {
    const id = await freshDoc();
    const o = await submitForReview(org, actor, id, { mock: (ch) => mockReviewFrom(ch, [], { ...HIGH, total_score: 99 }) });
    expect(o.reviewer).toBe("openai");
    expect(o.total).toBe(93);              // backend tính lại từ điểm thành phần, không tin 99 của model
    expect(o.decision).toBe("APPROVED");
    expect(o.notes.join(" ")).toMatch(/Tổng điểm model ghi 99/);
    const cur = await withOrg(ctx(), (c) => latest(c, id));
    expect(cur.review_status).toBe("approved");
    const pub = await withOrg(ctx(), (c) => approvedImagesForPublishing(c, { sku: "F120-KV15S2LZ" }));
    expect(pub.map((x) => x.id)).toContain(cur.render_asset_id);
    await withOrg(ctx(), (c) => useForContent(c, org, cur.render_asset_id, null, "facebook"));
    const u = await withOrg(ctx(), async (c) => (await c.query("select usage_count from kmc.media_assets where id = $1", [cur.render_asset_id])).rows[0].usage_count);
    expect(u).toBe(1);
  }, 60000);

  it("85 điểm + chỉ dẫn sửa → Designer tự sửa (phiên bản mới) tối đa 2 lần → chuyển người duyệt", async () => {
    const id = await freshDoc();
    const o = await submitForReview(org, actor, id, { mock: (ch) => mockReviewFrom(ch, [], {
      scores: { technical_accuracy: 18, brand_compliance: 13, visual_aesthetics: 12, marketing_effectiveness: 12, creativity: 8, content_relevance: 9, typography_layout: 8, image_quality: 5 }, total_score: 85,
      issues: [{ severity: "major", location: "Tiêu đề, góc trên trái", description: "Tiêu đề chiếm 3 dòng, lấn sản phẩm", cause: "Cỡ chữ lớn", fix: "Giảm cỡ tiêu đề 15%", acceptance_criteria: "Tiêu đề ≤ 2 dòng", reference: "typography_layout" },
        { severity: "minor", location: "toàn ảnh", description: "đẹp hơn", cause: "", fix: "làm đẹp hơn", acceptance_criteria: "", reference: "" }],
      revision_instructions: ["Giảm cỡ tiêu đề 15%"] }) });
    expect(o.decision).toBe("HUMAN_REVIEW_REQUIRED");
    expect(o.auto_revised).toBe(2);
    const r = await withOrg(ctx(), async (c) => ({
      d: (await c.query("select auto_revisions, current_version, status from kmc.creative_docs where id = $1", [id])).rows[0],
      rv: (await c.query("select reviewer, decision, total_score, result from kmc.creative_reviews where doc_id = $1 order by created_at", [id])).rows,
    }));
    expect(r.d).toMatchObject({ auto_revisions: 2, current_version: 3, status: "human_review_required" });
    expect(r.rv.filter((x) => x.reviewer === "openai").length).toBe(3);
    expect(r.rv[0].result.vague_dropped).toBe(1);   // nhận xét chung chung bị loại
  }, 90000);

  it("GPT ≥ 90 nhưng có điều không kiểm chứng được → HUMAN_REVIEW_REQUIRED → người duyệt → approved", async () => {
    const id = await freshDoc();
    const o = await submitForReview(org, actor, id, { mock: (ch) => mockReviewFrom(ch, [], { ...HIGH, unverified_claims: ["Chưa thấy chữ in trên vỏ để đối chiếu"] }) });
    expect(o.decision).toBe("HUMAN_REVIEW_REQUIRED");
    const cur = await withOrg(ctx(), (c) => latest(c, id));
    await expect(withOrg(ctx(), (c) => c.query("update kmc.media_assets set review_status = 'approved' where id = $1", [cur.render_asset_id]))).rejects.toThrow(/NEEDS_HUMAN/);
    await withOrg(ctx(), (c) => humanDecision(c, org, id, "APPROVED", "Đã đối chiếu mẫu thật"));
    const a = await withOrg(ctx(), async (c) => (await c.query("select review_status, approved, gpt_score from kmc.media_assets where id = $1", [cur.render_asset_id])).rows[0]);
    expect(a).toMatchObject({ review_status: "approved", approved: true });
    expect(a.gpt_score).toBeGreaterThanOrEqual(90);
  }, 60000);

  it("hard fail (sai kết cấu) → REJECTED dù điểm cao", async () => {
    const id = await freshDoc();
    const o = await submitForReview(org, actor, id, { mock: (ch) => mockReviewFrom(ch, [], { ...HIGH, hard_fail: true, hard_fail_reasons: ["Sai số lõi"] }) });
    expect(o.decision).toBe("REJECTED");
  }, 60000);

  it("dừng khẩn cấp 'creative' chặn tạo phiên bản", async () => {
    const id = await freshDoc();
    await asDefiner((c) => c.query("insert into kmc.control_flags (org_id, scope, active, reason, set_by) values ($1,'creative',true,'test','system:test')", [org]));
    await expect(withOrg(ctx(), (c) => editDesign(c, org, id, { command: "Giảm kích thước logo 10%" }))).rejects.toThrow(/Dừng khẩn cấp/);
    await asDefiner((c) => c.query("update kmc.control_flags set active = false where scope = 'creative'"));
  }, 60000);
});
