/* Creative Studio — lưu trữ & quy trình: brief → tài liệu lớp → phiên bản (dựng + kiểm code + Product Lock) → thư viện (media_assets)
   → kiểm duyệt (code → GPT A14 → tự sửa tối đa 2 lần → người) → dùng cho bài viết. Mọi thay đổi = phiên bản mới; ảnh gốc không bị ghi đè. */
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { AppError } from "@/lib/util";
import { killSwitchActive } from "@/core/control";
import { loadFacts } from "@/video/store";
import { DesignDoc, CATEGORY_LABEL, FORMATS, type Mode } from "./types";
import { buildDoc, TEMPLATE_BY_ID } from "./templates";
import { STYLE_BY_ID } from "./styles";
import { renderDoc, type AssetLoader } from "./render";
import { verifyProducts, overallFidelity, type FidelityResult } from "./fidelity";
import { runCodeChecks, type CheckResult } from "./checks";
import { dhash, exportImage } from "./imaging";
import { getBytes, putBytes } from "./storage";
import sharp from "sharp";
import { brandBrief, brandColors, loadBrandKit } from "./brand";
import { creativeSettings, type CreativeSettings } from "./settings";
import { SKILL_BY_ID } from "./skills";
import { applyOps, parseVietnameseCommand, type EditOpT } from "./edit";
import { callArtDirector, type FinalReview, type GptReviewT } from "./review";
import { contentFor, type BriefT, type ConceptT, type DesignContext } from "./designer";
import { diversityCheck } from "./diversity";

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

export const TEMPLATE_CATEGORY: Record<string, string> = {
  "photo-edit": "original",
  "product-hero-dark": "product_creative", "product-hero-light": "product_creative", "product-studio-white": "product", "tech-spec-card": "technical",
  "cross-section-infographic": "technical", "feature-trio": "campaign", "comparison-table": "technical", "dealer-recruit": "sales", "brand-statement": "branding",
  "factory-photo-band": "branding", "application-inset": "application", "education-tip": "education", "selection-guide": "technical", "promo-approved": "campaign", "cta-banner": "campaign",
};

/** Đọc byte tư liệu theo id (RLS theo tổ chức). */
export function loaderFor(c: PoolClient): AssetLoader {
  const cache = new Map<string, Buffer>();
  return async (id: string) => {
    if (cache.has(id)) return cache.get(id)!;
    const a = (await c.query("select id, storage, storage_path, sha256, mime_type from kmc.media_assets where id = $1", [id])).rows[0];
    if (!a) throw new AppError("ASSET_NOT_FOUND", `Không tìm thấy tư liệu ${id}`);
    const b = await getBytes(c, a);
    cache.set(id, b);
    return b;
  };
}

/** Dữ kiện để kiểm số liệu: MES + claim đã duyệt + liên hệ. null = ảnh không gắn SKU. */
export async function factsFor(c: PoolClient, sku: string | null): Promise<{ text: string | null; hotline: string | null }> {
  const hotline = (await c.query("select value->>'hotline' h from kmc.org_settings where key = 'video_studio'")).rows[0]?.h ?? null;
  if (!sku) return { text: null, hotline };
  const f = await loadFacts(c, sku);
  return { text: [f.specText, ...f.facts.map((x) => x.statement), f.contact].join("\n"), hotline };
}

export interface SavedVersion { version_id: string; version: number; asset_id: string; sha256: string; checks: CheckResult; fidelity: FidelityResult[]; warnings: string[] }

/** Dựng + kiểm + lưu một phiên bản mới (không bao giờ sửa phiên bản cũ). */
export async function saveVersion(c: PoolClient, orgId: string, docId: string, doc: DesignDoc, o: { note: string; parent?: number | null; skills?: Record<string, string>; provider?: string | null; model?: string | null; aiBackground?: boolean; settings?: CreativeSettings }): Promise<SavedVersion> {
  const ks = await killSwitchActive(c, "creative");
  if (ks.active) throw new AppError("KILL_SWITCH", `Dừng khẩn cấp đang bật (${ks.scope}): ${ks.reason ?? ""}`);
  const s = o.settings ?? await creativeSettings(c);
  const d = (await c.query("select * from kmc.creative_docs where id = $1 for update", [docId])).rows[0];
  if (!d) throw new AppError("DOC_NOT_FOUND", "Không tìm thấy thiết kế");
  const parsed = DesignDoc.parse(doc);
  const load = loaderFor(c);
  const r = await renderDoc(parsed, load);
  const refs = (await c.query("select id, asset_id, sku, version from kmc.product_references where status = 'approved'")).rows as { id: string; asset_id: string; sku: string; version: number }[];
  const fidelity = await verifyProducts(r.png, r.report.products, (p) => refs.some((x) => x.sku === p.sku && x.asset_id === p.asset_id), { max_mean_diff: s.fidelity_max_diff });
  const kit = await loadBrandKit(c);
  const f = await factsFor(c, parsed.meta.sku ?? d.sku ?? null);
  const fmt = Object.values(FORMATS).find((x) => x.w === parsed.width && x.h === parsed.height) ?? null;
  const checks = await runCodeChecks({ png: r.png, doc: parsed, report: r.report, fidelity, facts: f.text, allowedNumbers: [f.hotline ?? "", `${parsed.width}`, `${parsed.height}`],
    expectedFormat: fmt ? { w: fmt.w, h: fmt.h } : null, logo: { min_width_px: kit?.spec.logo.min_width_px ?? 140, clear_space_ratio: kit?.spec.logo.clear_space_ratio ?? 0.25 }, brandOfficial: brandColors(kit, parsed.meta.sku ?? d.sku ?? null).official });
  const stored = await putBytes(c, orgId, r.png, "image/png", s.storage, s.db_storage_cap_mb);
  const version = Number(d.current_version) + 1;
  const tpl = parsed.template_id ? TEMPLATE_BY_ID[parsed.template_id] : null;
  const st = parsed.style_id ? STYLE_BY_ID[parsed.style_id] : null;
  const category = (parsed.template_id && TEMPLATE_CATEGORY[parsed.template_id]) || "product_creative";
  const hasProduct = r.report.products.length > 0, technical = parsed.layers.some((l) => l.type === "diagram" || l.type === "table");
  const origin = o.aiBackground ? "ai_simulated" : hasProduct ? "composite_real_product" : technical ? "technical" : d.source_asset_id ? "edited" : "composite_real_product";
  const headline = parsed.layers.find((l) => l.type === "text" && l.role === "headline");
  const title = `${d.title} · v${version}`;
  const sku = parsed.meta.sku ?? d.sku ?? null;
  const keywords = [sku, tpl?.name, st?.name, d.channel, CATEGORY_LABEL[category as keyof typeof CATEGORY_LABEL]].filter(Boolean) as string[];
  const desc = headline && headline.type === "text" ? headline.text : d.title;
  const search = strip([title, desc, keywords.join(" "), parsed.width >= parsed.height * 1.3 ? "ngang" : parsed.height >= parsed.width * 1.2 ? "doc" : "vuong",
    st?.palette.dark ? "nen toi dark" : "nen sang", `${parsed.width}x${parsed.height}`].join(" "));
  const prev = d.current_version > 0 ? (await c.query("select render_asset_id from kmc.creative_versions where doc_id = $1 and version = $2", [docId, d.current_version])).rows[0]?.render_asset_id : null;
  // Ảnh giống hệt (cùng sha256) đã có trong thư viện → dùng lại (chống trùng tuyệt đối), không tạo bản ghi mới.
  const same = (await c.query("select id from kmc.media_assets where sha256 = $1", [stored.sha256])).rows[0]?.id as string | undefined;
  const asset = same ?? (await c.query(
    `insert into kmc.media_assets (org_id, kind, title, sha256, mime_type, size_bytes, storage, storage_path, source, source_ref, rights, approved, subject, product_codes, tags, summary,
        width, height, status, category, origin, description, keywords, style_id, concept_id, template_id, provider, model, skill_versions, prompt_version, review_status, phash,
        parent_asset_id, original_asset_id, creative_doc_id, search_text)
     values ($1,'image',$2,$3,$4,$5,$6,$7,'creative',$8,$9,false,$10,$11,$12,$13,$14,$15,'ready',$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,'creative-designer-v1','none',$26,$27,$28,$29,$30) returning id`,
    [orgId, title, stored.sha256, stored.mime_type, stored.size_bytes, stored.storage, stored.storage_path, `creative_doc:${docId}:v${version}`, o.aiBackground ? "ai_generated" : "owned",
      hasProduct ? "product" : technical ? "product" : "brand", sku ? [sku] : [], keywords, desc, parsed.width, parsed.height, category, origin, desc, keywords, parsed.style_id, parsed.meta.concept_id ?? null,
      parsed.template_id, o.provider ?? null, o.model ?? null, JSON.stringify(o.skills ?? {}), checks.phash, prev ?? null, d.source_asset_id ?? null, docId, search])).rows[0].id as string;
  const v = (await c.query(
    `insert into kmc.creative_versions (org_id, doc_id, version, parent_version, doc, render_asset_id, sha256, phash, checks, fidelity, note, skill_versions)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [orgId, docId, version, o.parent ?? (d.current_version || null), JSON.stringify(parsed), asset, stored.sha256, checks.phash, JSON.stringify({ ...checks, render_ms: r.report.render_ms }),
      JSON.stringify({ overall: overallFidelity(fidelity), items: fidelity }), o.note.slice(0, 500), JSON.stringify(o.skills ?? {})])).rows[0].id as string;
  await c.query("update kmc.creative_docs set current_version = $2, status = 'draft' where id = $1", [docId, version]);
  return { version_id: v, version, asset_id: asset, sha256: stored.sha256, checks, fidelity, warnings: r.report.warnings };
}

/** Tạo thiết kế từ concept ở một khổ (template tự tính lại bố cục theo tỉ lệ). */
export async function createDesign(c: PoolClient, orgId: string, i: { ctx: DesignContext; brief: BriefT; concept: ConceptT; conceptIndex: number; briefId: string | null; width: number; height: number; skills: Record<string, string>; batchId?: string | null; model?: string | null; aiBackground?: { asset_id: string; provider: string; model: string } | null }) {
  const kit = await loadBrandKit(c);
  const col = brandColors(kit, i.ctx.sku);
  const content = contentFor(i.ctx, i.brief, i.concept);
  if (i.aiBackground) { content.background_asset_id = i.aiBackground.asset_id; content.background_is_ai = true; }
  const doc = DesignDoc.parse(buildDoc(i.concept.template_id, i.width, i.height, content, { styleId: i.concept.style_id, brand: { dark: col.dark, accent: col.accent }, sku: i.ctx.sku, channel: i.ctx.channel, conceptId: `C${i.conceptIndex + 1}`, briefId: i.briefId, safeArea: kit?.spec.safe_area_ratio }));
  const title = `${i.concept.headline || i.brief.headline}`.slice(0, 80);
  const docId = (await c.query(
    `insert into kmc.creative_docs (org_id, title, brief_id, template_id, style_id, sku, channel, width, height, batch_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
    [orgId, title, i.briefId, doc.template_id, doc.style_id, i.ctx.sku, i.ctx.channel, i.width, i.height, i.batchId ?? null])).rows[0].id as string;
  const v = await saveVersion(c, orgId, docId, doc, { note: `Tạo từ concept ${i.conceptIndex + 1}: ${i.concept.name}${i.aiBackground ? " (nền AI mô phỏng)" : ""}`, skills: i.skills, model: i.aiBackground?.model ?? i.model ?? null, provider: i.aiBackground?.provider ?? null, aiBackground: !!i.aiBackground });
  return { doc_id: docId, ...v };
}

export async function latest(c: PoolClient, docId: string) {
  const r = (await c.query(
    `select v.*, d.title, d.status doc_status, d.auto_revisions, d.brief_id, d.sku, d.channel, a.sha256 asset_sha, a.review_status
       from kmc.creative_docs d join kmc.creative_versions v on v.doc_id = d.id and v.version = d.current_version left join kmc.media_assets a on a.id = v.render_asset_id
      where d.id = $1`, [docId])).rows[0];
  if (!r) throw new AppError("DOC_NOT_FOUND", "Không tìm thấy thiết kế");
  return r;
}

type EditInput = { command?: string; ops?: EditOpT[]; selection?: { x: number; y: number; w: number; h: number } | null; actorNote?: string };

/** Lập kế hoạch sửa (không lưu): hiểu lệnh, áp thao tác (PRODUCT LOCK), tìm ảnh nền thật trong thư viện nếu cần. */
async function planEdit(c: PoolClient, cur: { doc: unknown }, i: EditInput) {
  const parsed = i.command ? parseVietnameseCommand(i.command) : { ops: i.ops ?? [], understood: [] as string[], unknown: [] as string[], needs_selection: false, selection_only: false };
  if (parsed.selection_only && !i.selection) throw new AppError("NEEDS_SELECTION", "Lệnh 'chỉ sửa vùng đã chọn' cần chọn vùng trên ảnh trước");
  const kit = await loadBrandKit(c);
  const ops = [...parsed.ops, ...(i.command ? i.ops ?? [] : [])];
  if (!ops.length) return { ok: false as const, parsed, reason: parsed.unknown.length ? `Chưa hiểu lệnh: ${parsed.unknown.join(" | ")}` : "Không có thay đổi", refused: [] as string[] };
  const res = applyOps(DesignDoc.parse(cur.doc), ops, { selection: i.selection ?? null, minLogoPx: kit?.spec.logo.min_width_px ?? 140,
    resolveStyle: (styleId, d) => ({ ...d, style_id: styleId, layers: restyle(d, styleId) }) });
  let doc = res.doc;
  if (res.background_query) {
    const bg = (await c.query(
      `select id from kmc.media_assets where kind = 'image' and approved and status <> 'archived' and rights in ('owned','licensed')
         and (category = $1 or subject = $2) order by usage_count, created_at desc limit 1`, [res.background_query === "factory" ? "factory" : "application", res.background_query === "factory" ? "factory" : "project"])).rows[0];
    if (!bg) res.refused.push(`Thư viện chưa có ảnh ${res.background_query === "factory" ? "nhà máy" : "công trình"} thật đã duyệt — tải lên ở tab Thư viện`);
    else doc = applyOps(doc, [{ op: "background", kind: "image", asset_id: bg.id }]).doc;
  }
  if (res.ai_prompt) res.refused.push("Nền AI: dùng nút 'Tạo nền AI' (cần cờ Tạo ảnh AI + ngân sách) — chưa áp dụng");
  if (!res.applied.length || JSON.stringify(doc) === JSON.stringify(cur.doc)) return { ok: false as const, parsed, reason: res.refused.join("; ") || "Không có thay đổi", refused: res.refused };
  return { ok: true as const, parsed, doc, applied: res.applied, refused: res.refused };
}

/** Sửa theo lệnh tiếng Việt / thao tác có cấu trúc → phiên bản mới. Lệnh không hiểu được trả về để người dùng diễn đạt lại (hoặc AI dự phòng ở tầng gọi). */
export async function editDesign(c: PoolClient, orgId: string, docId: string, i: EditInput) {
  const cur = await latest(c, docId);
  const p = await planEdit(c, cur, i);
  if (!p.ok) return p;
  const note = `${i.actorNote ?? "Sửa"}: ${[...p.parsed.understood, ...p.applied].join("; ")}`.slice(0, 500);
  const v = await saveVersion(c, orgId, docId, p.doc, { note, parent: cur.version, skills: { ...(cur.skill_versions ?? {}), "creative-image-processing": SKILL_BY_ID["creative-image-processing"].version } });
  return { ok: true as const, parsed: p.parsed, applied: p.applied, refused: p.refused, ...v };
}

/** Xem trước bản sửa (không lưu, không tạo phiên bản): ảnh WebP nhẹ + báo cáo kiểm tra nhanh. */
export async function previewEdit(c: PoolClient, docId: string, i: EditInput): Promise<{ ok: boolean; image: Buffer | null; applied: string[]; refused: string[]; reason?: string; warnings: string[]; doc: DesignDoc | null }> {
  const cur = await latest(c, docId);
  const p = await planEdit(c, cur, i);
  if (!p.ok) return { ok: false, image: null, applied: [], refused: p.refused, reason: p.reason, warnings: [], doc: null };
  const r = await renderDoc(p.doc, loaderFor(c));
  const image = await sharp(r.png).webp({ quality: 82 }).toBuffer();
  return { ok: true, image, applied: p.applied, refused: p.refused, warnings: r.report.warnings, doc: p.doc };
}

/** Đổi phong cách: giữ nội dung (chữ, sản phẩm, vị trí), đổi màu nền/chữ theo bảng màu phong cách mới. */
function restyle(d: DesignDoc, styleId: string): DesignDoc["layers"] {
  const s = STYLE_BY_ID[styleId];
  return d.layers.map((l) => {
    if (l.type === "background" && l.kind !== "image") return { ...l, kind: "gradient", gradient: { from: s.palette.bg, to: s.palette.bg2, angle: 135 } };
    if (l.type === "text" && !l.bg) return { ...l, color: l.role === "subheadline" || l.role === "caption" ? s.palette.muted : s.palette.ink };
    if (l.type === "logo") return { ...l, panel: s.palette.dark };
    if (l.type === "table") return { ...l, color: s.palette.ink, label_color: s.palette.muted, line: s.palette.line };
    if (l.type === "diagram") return { ...l, label_color: s.palette.ink };
    return l;
  });
}

/** Khôi phục phiên bản cũ = tạo phiên bản MỚI có nội dung của bản cũ (lịch sử giữ nguyên). */
export async function restoreVersion(c: PoolClient, orgId: string, docId: string, version: number) {
  const old = (await c.query("select doc, skill_versions from kmc.creative_versions where doc_id = $1 and version = $2", [docId, version])).rows[0];
  if (!old) throw new AppError("VERSION_NOT_FOUND", `Không có phiên bản v${version}`);
  return saveVersion(c, orgId, docId, DesignDoc.parse(old.doc), { note: `Khôi phục nội dung v${version}`, skills: old.skill_versions });
}

// ---------------------------------------------------------------- kiểm duyệt
export interface ReviewOutcome { decision: string; review_id: string; total: number | null; reviewer: "code" | "openai"; notes: string[]; cost_vnd: number; mode?: string; final?: FinalReview; auto_revised?: number }

async function insertReview(orgId: string, actor: string, row: Record<string, unknown>): Promise<string> {
  return withOrg({ orgId, actor, role: "kmc_worker" }, async (c) => (await c.query(
    `insert into kmc.creative_reviews (org_id, doc_id, version_id, asset_id, reviewer, model, round, scores, total_score, hard_fail, decision, human_review_required, result,
        file_sha256, brand_guideline_version, product_reference_version, review_policy_version, brief_id, cost_vnd)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) returning id`,
    [orgId, row.doc_id, row.version_id, row.asset_id, row.reviewer, row.model ?? null, row.round ?? 1, JSON.stringify(row.scores ?? {}), row.total ?? null, row.hard_fail ?? false, row.decision,
      row.human ?? false, JSON.stringify(row.result ?? {}), row.sha, row.brand_v, row.ref_v, row.policy_v, row.brief_id ?? null, row.cost ?? 0])).rows[0].id);
}

const STATUS_OF: Record<string, { media: string; doc: string }> = {
  APPROVED: { media: "approved", doc: "approved" }, REVISION_REQUIRED: { media: "revision_required", doc: "revision_required" }, REJECTED: { media: "rejected", doc: "rejected" },
  HUMAN_REVIEW_REQUIRED: { media: "human_review_required", doc: "human_review_required" }, PENDING_GPT_REVIEW: { media: "pending_gpt_review", doc: "in_review" },
};

/** Gửi kiểm duyệt phiên bản hiện tại: kiểm code → GPT A14 → (REVISION_REQUIRED) tự sửa tối đa 2 lần → người.
    mock: chỉ dùng trong kiểm thử/benchmark mock. */
export async function submitForReview(orgId: string, userActor: string, docId: string, o: { mock?: (checks: CheckResult) => GptReviewT; maxRounds?: number } = {}): Promise<ReviewOutcome> {
  const ctx = { orgId, actor: userActor, role: "kmc_web" as const };
  let lastOutcome: ReviewOutcome | null = null;
  let autoRev = 0;
  for (let round = 1; round <= 3; round++) {
    const st = await withOrg(ctx, async (c) => {
      const cur = await latest(c, docId);
      const s = await creativeSettings(c);
      const kit = await loadBrandKit(c);
      const refs = (await c.query("select sku, max(version) v from kmc.product_references where status = 'approved' and sku = $1 group by sku", [cur.sku])).rows[0];
      const brief = cur.brief_id ? (await c.query("select request, brief, channel from kmc.creative_briefs where id = $1", [cur.brief_id])).rows[0] : null;
      const facts = await factsFor(c, cur.sku);
      const img = await loaderFor(c)(cur.render_asset_id);
      const refRow = cur.sku ? (await c.query("select asset_id from kmc.product_references where sku = $1 and status = 'approved' order by version desc limit 1", [cur.sku])).rows[0] : null;
      const refImg = refRow ? await loaderFor(c)(refRow.asset_id) : null;
      const article = brief?.brief?.article ?? null;
      return { cur, s, kit, refV: cur.sku ? (refs ? `${cur.sku}:ref-v${refs.v}` : `${cur.sku}:chua-duyet`) : "none", brief, facts, img, refImg, article };
    });
    const { cur, s, kit } = st;
    const checks = cur.checks as CheckResult;
    const fidelity = (cur.fidelity?.items ?? []) as FidelityResult[];
    const base = { doc_id: docId, version_id: cur.id, asset_id: cur.render_asset_id, sha: cur.sha256, brand_v: kit?.label ?? "none", ref_v: st.refV, policy_v: s.review_policy_version, brief_id: cur.brief_id, round };
    const setStatus = (decision: string) => withOrg(ctx, async (c) => {
      const m = STATUS_OF[decision];
      // 'approved' chỉ đặt được khi trigger thấy kết quả GPT hợp lệ trên đúng tệp.
      await c.query("update kmc.media_assets set review_status = $2, approved = $3 where id = $1", [cur.render_asset_id, m.media, decision === "APPROVED"]);
      await c.query("update kmc.creative_docs set status = $2 where id = $1", [docId, m.doc]);
    });
    // 1) Kiểm bằng code: lỗi chặn → không tốn tiền GPT.
    if (checks.blocking) {
      const fails = checks.items.filter((x) => x.status === "fail");
      const id = await insertReview(orgId, "agent:A13", { ...base, reviewer: "code", decision: "REJECTED", result: { code_fail: fails }, human: false });
      await setStatus("REJECTED");
      lastOutcome = { decision: "REJECTED", review_id: id, total: null, reviewer: "code", notes: fails.map((f) => `${f.label}: ${f.detail}`), cost_vnd: 0, auto_revised: autoRev };
      // Tự sửa lỗi đo được (tràn chữ/logo nhỏ) nếu còn lượt.
      if (cur.auto_revisions < s.max_auto_revisions && round <= (o.maxRounds ?? 3)) {
        const fixed = await autoFixFromChecks(orgId, userActor, docId, fails.map((f) => f.id));
        if (fixed) { autoRev++; continue; }
      }
      return lastOutcome;
    }
    // 2) GPT A14 — chỉ khi cờ bật; không thì chờ.
    if (!s.enabled || !s.gpt_review) {
      const id = await insertReview(orgId, "agent:A13", { ...base, reviewer: "code", decision: "PENDING_GPT_REVIEW", result: { reason: "Cờ 'GPT kiểm duyệt' đang tắt" } });
      await setStatus("PENDING_GPT_REVIEW");
      return { decision: "PENDING_GPT_REVIEW", review_id: id, total: null, reviewer: "code", notes: ["Cờ 'GPT kiểm duyệt' đang tắt — ảnh chờ GPT, chưa được dùng cho đăng tự động"], cost_vnd: 0 };
    }
    const call = await callArtDirector({ orgId, image: st.img, reference: st.refImg, brief: JSON.stringify(st.brief?.brief ?? {}).slice(0, 3000), brand: brandBrief(kit, st.facts.hotline), facts: st.facts.text ?? "",
      article: st.article, channel: cur.channel, asset_id: cur.render_asset_id, version: cur.version, checks, fidelity, maxCostVnd: s.review_max_cost_vnd, mock: o.mock ? () => o.mock!(checks) : undefined });
    if (!call.ok) {
      const id = await insertReview(orgId, "agent:A13", { ...base, reviewer: "code", decision: "PENDING_GPT_REVIEW", result: { reason: call.reason } });
      await setStatus("PENDING_GPT_REVIEW");
      return { decision: "PENDING_GPT_REVIEW", review_id: id, total: null, reviewer: "code", notes: [`GPT chưa kiểm được: ${call.reason}`], cost_vnd: 0 };
    }
    const f = call.final;
    const id = await insertReview(orgId, "agent:A14", { ...base, reviewer: "openai", model: call.model, scores: f.scores, total: f.total, hard_fail: f.hard_fail, decision: f.decision, human: f.human_review_required,
      result: { ...f.result, backend_notes: f.notes, vague_dropped: f.vague_dropped, mode: call.mode }, cost: call.cost_vnd });
    await setStatus(f.decision);
    await withOrg({ orgId, actor: "agent:A14", role: "kmc_worker" }, (c) => c.query(
      `insert into kmc.creative_feedback (org_id, source, pattern_type, asset_id, version_id, style_id, template_id, concept_id, note, evidence, data_confidence)
       values ($1,'gpt_review',$2,$3,$4,$5,$6,$7,$8,$9,'medium')`,
      [orgId, f.decision === "APPROVED" ? "successful" : f.hard_fail ? "technical_error" : "failed", cur.render_asset_id, cur.id, cur.doc?.style_id ?? null, cur.doc?.template_id ?? null, cur.doc?.meta?.concept_id ?? null,
        `${f.decision} ${f.total}/100${f.issues.length ? ": " + f.issues.map((x) => x.description).slice(0, 3).join("; ") : ""}`.slice(0, 900), JSON.stringify({ scores: f.scores, review_id: id })]));
    lastOutcome = { decision: f.decision, review_id: id, total: f.total, reviewer: "openai", notes: f.notes, cost_vnd: call.cost_vnd, mode: call.mode, final: f, auto_revised: autoRev };
    // 3) Cần sửa → Designer sửa theo chỉ dẫn (tối đa 2 lần/thiết kế) → GPT chấm lại.
    if (f.decision === "REVISION_REQUIRED") {
      if (cur.auto_revisions >= s.max_auto_revisions) {
        await setStatus("HUMAN_REVIEW_REQUIRED");
        lastOutcome.decision = "HUMAN_REVIEW_REQUIRED"; lastOutcome.notes = [...f.notes, `Đã sửa tự động ${cur.auto_revisions} lần — chuyển người duyệt`];
        return lastOutcome;
      }
      const ok = await autoRevise(orgId, userActor, docId, [...f.result.revision_instructions, ...f.issues.map((x) => x.fix)]);
      if (ok) { autoRev++; continue; }
      await setStatus("HUMAN_REVIEW_REQUIRED");
      lastOutcome.decision = "HUMAN_REVIEW_REQUIRED"; lastOutcome.notes = [...f.notes, "Không áp được chỉ dẫn sửa bằng quy tắc — chuyển người duyệt"];
    }
    return lastOutcome;
  }
  return lastOutcome!;
}

async function bumpRevision(orgId: string, actor: string, docId: string) {
  await withOrg({ orgId, actor, role: "kmc_web" }, (c) => c.query("update kmc.creative_docs set auto_revisions = auto_revisions + 1 where id = $1 and auto_revisions < 2", [docId]));
}

/** Tự sửa lỗi đo được bằng code (không AI): tràn chữ → giảm cỡ 15%; logo nhỏ → về tối thiểu. */
async function autoFixFromChecks(orgId: string, actor: string, docId: string, failIds: string[]): Promise<boolean> {
  const ops: EditOpT[] = [];
  if (failIds.includes("overflow")) ops.push({ op: "text_size", target: "text", factor: 0.85 });
  if (failIds.includes("logo")) ops.push({ op: "scale", target: "logo", factor: 1.2 });
  if (!ops.length) return false;
  const r = await withOrg({ orgId, actor, role: "kmc_web" }, (c) => editDesign(c, orgId, docId, { ops, actorNote: "Tự sửa theo kiểm tra code" }));
  if (r.ok) await bumpRevision(orgId, actor, docId);
  return r.ok;
}

/** Áp chỉ dẫn sửa của GPT: hiểu lệnh tiếng Việt bằng quy tắc; lệnh không hiểu → bỏ qua (không đoán). */
async function autoRevise(orgId: string, actor: string, docId: string, instructions: string[]): Promise<boolean> {
  const cmd = instructions.filter(Boolean).join(". ");
  if (!cmd) return false;
  const r = await withOrg({ orgId, actor, role: "kmc_web" }, (c) => editDesign(c, orgId, docId, { command: cmd, actorNote: "Designer sửa theo GPT" })).catch(() => ({ ok: false as const }));
  if (r.ok) await bumpRevision(orgId, actor, docId);
  return r.ok;
}

/** Người (Marketing/CEO) quyết định. Duyệt chỉ được khi GPT ≥ 90 trên đúng tệp (trigger DB kiểm). */
export async function humanDecision(c: PoolClient, orgId: string, docId: string, decision: "APPROVED" | "REJECTED" | "REVISION_REQUIRED", note: string, source: "ceo" | "marketing" = "ceo") {
  const cur = await latest(c, docId);
  const s = await creativeSettings(c);
  const kit = await loadBrandKit(c);
  await c.query(
    `insert into kmc.creative_reviews (org_id, doc_id, version_id, asset_id, reviewer, decision, result, file_sha256, brand_guideline_version, product_reference_version, review_policy_version, brief_id)
     values ($1,$2,$3,$4,'human',$5,$6,$7,$8,$9,$10,$11)`,
    [orgId, docId, cur.id, cur.render_asset_id, decision, JSON.stringify({ note }), cur.sha256, kit?.label ?? "none", cur.sku ?? "none", s.review_policy_version, cur.brief_id]);
  const m = STATUS_OF[decision];
  await c.query("update kmc.media_assets set review_status = $2, approved = $3 where id = $1", [cur.render_asset_id, m.media, decision === "APPROVED"]);
  await c.query("update kmc.creative_docs set status = $2 where id = $1", [docId, m.doc]);
  await c.query(`insert into kmc.creative_feedback (org_id, source, pattern_type, asset_id, version_id, style_id, template_id, concept_id, note, data_confidence)
     values ($1,$9,$2,$3,$4,$5,$6,$7,$8,'medium')`,
    [orgId, decision === "APPROVED" ? "successful" : "human", cur.render_asset_id, cur.id, cur.doc?.style_id ?? null, cur.doc?.template_id ?? null, cur.doc?.meta?.concept_id ?? null, `${decision}: ${note || "(không ghi chú)"}`.slice(0, 900), source]);
}

/** Dùng ảnh cho bài viết: CHỈ ảnh đã duyệt (GPT ≥ 90 [+ người]) mới được gắn vào bài/đăng tự động. Không đổi quyền đăng hiện có. */
export async function useForContent(c: PoolClient, orgId: string, assetId: string, contentItemId: string | null, channel: string) {
  const a = (await c.query("select id, review_status, approved, title, template_id, concept_id, source, rights from kmc.media_assets where id = $1", [assetId])).rows[0];
  if (!a) throw new AppError("ASSET_NOT_FOUND", "Không tìm thấy ảnh");
  const realOk = ["upload", "drive", "repo", "brand_asset"].includes(a.source) && ["owned", "licensed"].includes(a.rights);   // ảnh thật: người xác nhận quyền + duyệt
  if (!a.approved || (a.review_status !== "approved" && !realOk)) throw new AppError("ASSET_NOT_APPROVED", "Ảnh chưa được duyệt (GPT ≥ 90 điểm và người duyệt khi cần) — không dùng cho bài đăng");
  const dv = await diversityCheck(c, await creativeSettings(c), { assetId, channel });
  if (!dv.ok) throw new AppError("DIVERSITY", `Không dùng ảnh này: ${dv.violations.join("; ")}`);
  await c.query(`insert into kmc.creative_asset_links (org_id, asset_id, content_item_id, channel, purpose, headline, template_id, concept_id) values ($1,$2,$3,$4,'post',$5,$6,$7)`,
    [orgId, assetId, contentItemId, channel, a.title, a.template_id, a.concept_id]);
  await c.query("update kmc.media_assets set usage_count = usage_count + 1, last_used_at = now() where id = $1", [assetId]);
}

/** Nguồn ảnh cho đăng tự động: chỉ ảnh đã duyệt, đúng quyền, chưa lưu trữ. */
export async function approvedImagesForPublishing(c: PoolClient, o: { sku?: string | null; category?: string | null; limit?: number } = {}) {
  return (await c.query(
    `select id, title, sha256, storage, storage_path, width, height, category, template_id, concept_id, gpt_score, usage_count, last_used_at from kmc.media_assets
      where kind = 'image' and approved and status <> 'archived' and rights in ('owned','licensed','ai_generated')
        and (review_status = 'approved' or (source in ('upload','drive','repo','brand_asset') and rights in ('owned','licensed')))
        and ($1::text is null or $1 = any(product_codes)) and ($2::text is null or category = $2)
      order by usage_count, last_used_at nulls first limit $3`, [o.sku ?? null, o.category ?? null, o.limit ?? 20])).rows;
}

export function modeLabelSafe(m: string): Mode { return m as Mode; }
export { exportImage, dhash };
