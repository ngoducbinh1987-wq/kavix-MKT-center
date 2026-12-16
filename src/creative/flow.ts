/* V4.3 — luồng tạo ảnh đầu-cuối dùng chung cho giao diện, hàng loạt và backlog:
   yêu cầu → bối cảnh (MES/thư viện/brand) → A13 brief + 3 concept → (nền AI nếu được phép) → dựng + Product Lock + kiểm tra code → phiên bản 1.
   Gọi AI chỉ ngoài giao dịch DB; mọi bước có chi phí đều fail closed. */
import { withOrg } from "@/lib/db";
import { AppError } from "@/lib/util";
import { creativeSettings, type CreativeSettings } from "./settings";
import { loadDesignContext, runDesigner, Brief, Concept, type DesignResult } from "./designer";
import { createDesign, saveVersion } from "./store";
import { putBytes } from "./storage";
import { generateBackground, imageProviderStatus, imageUsageToday } from "./providers";
import { ensureBackgroundsChecked } from "./bg_check";
import { styleOf } from "./styles";
import { FORMATS, DesignDoc, type Mode } from "./types";
import { buildDoc } from "./templates";
import { loadBrandKit, brandColors } from "./brand";

type Ctx = { orgId: string; actor: string; role: "kmc_web" | "kmc_worker" };

/** Template có ô nền ảnh được phép thay bằng nền AI mô phỏng. Ảnh nhà máy/công trình thật (factory-photo-band, application-inset) KHÔNG dùng nền AI. */
export const AI_BG_TEMPLATES = new Set(["product-hero-dark", "dealer-recruit", "brand-statement"]);

export function parseFormat(f: string): { w: number; h: number } {
  const known = (FORMATS as Record<string, { w: number; h: number }>)[f];
  if (known) return { w: known.w, h: known.h };
  const m = /^(\d{3,4})x(\d{3,4})$/.exec(f.trim());
  if (!m) throw new AppError("BAD_FORMAT", `Khổ ảnh "${f}" không hợp lệ (vd 1080x1350)`);
  const w = Number(m[1]), h = Number(m[2]);
  if (w < 320 || h < 320 || w > 4096 || h > 4096 || Math.max(w / h, h / w) > 4) throw new AppError("BAD_FORMAT", "Khổ tùy chỉnh phải trong 320–4096 px, tỉ lệ ≤ 4:1");
  return { w, h };
}

export interface StartInput {
  request: string; mode: Mode; sku?: string | null; channel?: string | null; article?: string | null; noProduct?: boolean;
  format: string; concepts?: "best" | "all" | number; contentItemId?: string | null; batchId?: string | null;
}
export interface StartResult {
  status: "needs_input" | "created"; brief_id: string;
  needs_input?: { reason: string; options: { code: string; name: string }[] };
  designs: { doc_id: string; version: number; asset_id: string; concept: number; blocking: boolean }[];
  engine: DesignResult["engine"] | null; reason: string | null; problems: string[]; cost_vnd: number;
  ai_background: { used: boolean; note: string | null };
}

export async function startDesign(ctx: Ctx, i: StartInput, o: { settings?: CreativeSettings } = {}): Promise<StartResult> {
  if (!i.request?.trim()) throw new AppError("BAD_INPUT", "Thiếu yêu cầu thiết kế");
  if (i.request.length > 4000) throw new AppError("BAD_INPUT", "Yêu cầu quá dài (tối đa 4000 ký tự)");
  const size = parseFormat(i.format);
  const s = o.settings ?? (await withOrg(ctx, creativeSettings));
  if (!s.enabled) throw new AppError("CREATIVE_OFF", "Creative Studio đang tắt — bật ở tab Tài nguyên thương hiệu > Cờ tính năng");
  // Ảnh nền thật phải qua kiểm "không chữ in sẵn" (A13 nhìn ảnh, 1 lần/tư liệu, có cache). Lỗi kiểm → không dùng nền thật (an toàn).
  const bgc = await ensureBackgroundsChecked(ctx.orgId, s).catch(() => ({ cost_vnd: 0 }));
  const loaded = await withOrg(ctx, (c) => loadDesignContext(c, { request: i.request, mode: i.mode, sku: i.sku ?? null, channel: i.channel ?? null, article: i.article ?? null, noProduct: i.noProduct, settings: s }));
  if (!loaded.ok) {
    const briefId = await withOrg(ctx, async (c) => (await c.query(
      "insert into kmc.creative_briefs (org_id, mode, request, status, needs_input, channel, content_item_id) values ($1,$2,$3,'needs_input',$4,$5,$6) returning id",
      [ctx.orgId, i.mode, i.request, JSON.stringify(loaded.needs_input), i.channel ?? null, i.contentItemId ?? null])).rows[0].id as string);
    return { status: "needs_input", brief_id: briefId, needs_input: loaded.needs_input, designs: [], engine: null, reason: null, problems: [], cost_vnd: 0, ai_background: { used: false, note: null } };
  }
  const dctx = loaded.ctx;
  const d = await runDesigner(ctx.orgId, dctx, s);                       // ngoài giao dịch (có thể gọi Claude)
  const pick = i.concepts === "all" ? d.out.concepts.map((_, k) => k) : typeof i.concepts === "number" ? [Math.min(Math.max(0, i.concepts), d.out.concepts.length - 1)] : [Math.min(d.out.chosen, d.out.concepts.length - 1)];

  // Nền AI (tùy chọn): chỉ khi cờ + nhà cung cấp + giá đã xác minh; template có ô nền; phong cách cho phép (bg_prompt); không có ảnh nền thật.
  let aiBg: { asset_id: string; provider: string; model: string } | null = null; let bgNote: string | null = null; let cost = d.cost_vnd + bgc.cost_vnd;
  const first = d.out.concepts[pick[0]];
  const wantsAi = !dctx.background && AI_BG_TEMPLATES.has(first.template_id) && !!(first.bg_prompt || styleOf(first.style_id).bg_prompt);
  if (wantsAi) {
    const st = imageProviderStatus(s, "generate", await withOrg(ctx, imageUsageToday));
    if (!st.ready) bgNote = `Nền phẳng (không tạo nền AI: ${st.reasons.join("; ")})`;
    else {
      try {
        const img = await generateBackground(ctx.orgId, s, { prompt: first.bg_prompt || styleOf(first.style_id).bg_prompt, width: size.w, height: size.h }, { purpose: "creative:background" });
        cost += img.cost_vnd;
        aiBg = await withOrg(ctx, async (c) => {
          const stored = await putBytes(c, ctx.orgId, img.png, "image/png", s.storage, s.db_storage_cap_mb);
          const ex = (await c.query("select id from kmc.media_assets where sha256 = $1", [stored.sha256])).rows[0]?.id as string | undefined;
          const id = ex ?? ((await c.query(
            `insert into kmc.media_assets (org_id, kind, title, sha256, mime_type, size_bytes, storage, storage_path, source, rights, approved, subject, width, height, status, category, origin, provider, model, review_status, description)
             values ($1,'image',$2,$3,$4,$5,$6,$7,'ai','ai_generated',false,'other',$8,$9,'ready','product_creative','ai_simulated',$10,$11,'none',$12) returning id`,
            [ctx.orgId, `Nền AI ${styleOf(first.style_id).name}`.slice(0, 80), stored.sha256, stored.mime_type, stored.size_bytes, stored.storage, stored.storage_path, size.w, size.h, img.provider, img.model,
             "Nền mô phỏng do AI tạo (không có sản phẩm/chữ). Chỉ dùng làm nền cho ảnh ghép sản phẩm thật."])).rows[0].id as string);
          return { asset_id: id, provider: img.provider, model: img.model };
        });
        bgNote = `Nền AI mô phỏng (${img.provider}, ${img.cost_vnd.toLocaleString("vi-VN")} đ)`;
      } catch (e) { bgNote = `Nền phẳng (tạo nền AI lỗi: ${(e as Error).message.slice(0, 160)})`; }
    }
  }

  return withOrg(ctx, async (c) => {
    const briefId = (await c.query(
      `insert into kmc.creative_briefs (org_id, mode, request, brief, concepts, chosen_concept, sku, channel, content_item_id, status, cost_vnd)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'producing',$10) returning id`,
      [ctx.orgId, i.mode, i.request, JSON.stringify({ ...d.out.brief, engine: d.engine, reason: d.reason, chosen_reason: d.out.chosen_reason, problems: d.problems }), JSON.stringify(d.out.concepts), pick[0], dctx.sku, dctx.channel, i.contentItemId ?? null, cost])).rows[0].id as string;
    const designs: StartResult["designs"] = [];
    for (const k of pick) {
      const r = await createDesign(c, ctx.orgId, { ctx: dctx, brief: d.out.brief, concept: d.out.concepts[k], conceptIndex: k, briefId, width: size.w, height: size.h, skills: d.skill_versions, batchId: i.batchId ?? null, model: d.model,
        aiBackground: k === pick[0] && aiBg && AI_BG_TEMPLATES.has(d.out.concepts[k].template_id) ? aiBg : null });
      designs.push({ doc_id: r.doc_id, version: r.version, asset_id: r.asset_id, concept: k, blocking: r.checks.blocking });
    }
    await c.query("update kmc.creative_briefs set status = 'done' where id = $1", [briefId]);
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'creative.create','creative_brief',$3,$4)",
      [ctx.orgId, ctx.actor, briefId, JSON.stringify({ mode: i.mode, sku: dctx.sku, engine: d.engine, designs: designs.length, cost_vnd: cost, ai_background: !!aiBg })]);
    return { status: "created" as const, brief_id: briefId, designs, engine: d.engine, reason: d.reason, problems: d.problems, cost_vnd: cost, ai_background: { used: !!aiBg, note: bgNote } };
  });
}

/** Chạy lô đã xác nhận: mỗi mục là 1 job; lỗi 1 mục không làm hỏng mục khác (failure isolation). */
export async function processBatch(ctx: Ctx, batchId: string, o: { maxItems?: number; worker?: string } = {}): Promise<{ done: number; failed: number; needs_input: number; remaining: number }> {
  const s = await withOrg(ctx, creativeSettings);
  if (!s.enabled || !s.batch) throw new AppError("CREATIVE_BATCH_OFF", "Cờ 'Sản xuất hàng loạt' đang tắt");
  const worker = o.worker ?? `web:${ctx.actor}`;
  let done = 0, failed = 0, needs = 0;
  for (let n = 0; n < (o.maxItems ?? 10); n++) {
    const job = await withOrg(ctx, async (c) => (await c.query(
      `with j as (select id from kmc.creative_jobs where batch_id = $1 and status = 'queued' and job_type = 'batch_item'
                   and not exists (select 1 from kmc.control_flags f where f.org_id = kmc.current_org() and f.scope in ('all','creative') and f.active)
                   order by priority, created_at for update skip locked limit 1)
       update kmc.creative_jobs t set status = 'running', attempts = t.attempts + 1, lease_owner = $2, lease_expires_at = now() + interval '5 minutes'
         from j where t.id = j.id returning t.*`, [batchId, worker])).rows[0]);
    if (!job) break;
    try {
      const p = job.params as { request: string; sku?: string | null; format: string; channel?: string | null; mode?: Mode };
      const r = await startDesign(ctx, { request: p.request, sku: p.sku ?? null, format: p.format, channel: p.channel ?? null, mode: p.mode ?? "ad_design", batchId }, { settings: s });
      if (r.status === "needs_input") needs++; else done++;
      await withOrg(ctx, (c) => c.query(
        `update kmc.creative_jobs set status = 'succeeded', result = $3, actual_cost_vnd = actual_cost_vnd + $4, doc_id = $5, lease_owner = null, lease_expires_at = null
          where id = $1 and lease_owner = $2`, [job.id, worker, JSON.stringify({ status: r.status, brief_id: r.brief_id, designs: r.designs, needs_input: r.needs_input ?? null }), r.cost_vnd, r.designs[0]?.doc_id ?? null]));
    } catch (e) {
      failed++;
      await withOrg(ctx, (c) => c.query(
        `update kmc.creative_jobs set status = case when attempts >= max_attempts then 'failed' else 'queued' end, error = $3, lease_owner = null, lease_expires_at = null
          where id = $1 and lease_owner = $2`, [job.id, worker, (e as Error).message.slice(0, 500)]));
    }
  }
  const remaining = await withOrg(ctx, async (c) => Number((await c.query("select count(*) n from kmc.creative_jobs where batch_id = $1 and status in ('queued','running')", [batchId])).rows[0].n));
  return { done, failed, needs_input: needs, remaining };
}

/** Tạo biến thể: dùng lại brief + concept đã lưu (KHÔNG gọi lại AI) → dựng ở khổ khác hoặc concept khác. Bối cảnh (MES, ảnh gốc) nạp lại để đảm bảo dữ liệu mới nhất. */
export async function variantsFromDoc(ctx: Ctx, docId: string, o: { formats: string[]; concept?: number | null }): Promise<{ doc_id: string; version: number; format: string }[]> {
  const sizes = o.formats.slice(0, 6).map((f) => ({ f, ...parseFormat(f) }));
  if (!sizes.length) throw new AppError("BAD_INPUT", "Chọn ít nhất 1 khổ ảnh");
  const s = await withOrg(ctx, creativeSettings);
  if (!s.enabled) throw new AppError("CREATIVE_OFF", "Creative Studio đang tắt");
  return withOrg(ctx, async (c) => {
    const d = (await c.query(
      `select d.brief_id, d.sku, d.channel, d.batch_id, b.mode, b.request, b.brief, b.concepts, b.chosen_concept from kmc.creative_docs d join kmc.creative_briefs b on b.id = d.brief_id where d.id = $1`, [docId])).rows[0];
    if (!d) throw new AppError("DOC_NOT_FOUND", "Thiết kế không có brief (tạo từ tab Tạo ảnh để dùng biến thể)");
    const loaded = await loadDesignContext(c, { request: d.request, mode: d.mode === "batch" ? "ad_design" : d.mode, sku: d.sku, channel: d.channel, settings: s });
    if (!loaded.ok) throw new AppError("NEEDS_INPUT", loaded.needs_input.reason);
    const brief = Brief.parse(d.brief), concepts = (d.concepts as unknown[]).map((x) => Concept.parse(x));
    const k = Math.min(Math.max(0, o.concept ?? d.chosen_concept ?? 0), concepts.length - 1);
    const out: { doc_id: string; version: number; format: string }[] = [];
    for (const z of sizes) {
      const r = await createDesign(c, ctx.orgId, { ctx: loaded.ctx, brief, concept: concepts[k], conceptIndex: k, briefId: d.brief_id, width: z.w, height: z.h, skills: Object.fromEntries(loaded.ctx.skills.map((x) => [x.id, x.version])) });
      out.push({ doc_id: r.doc_id, version: r.version, format: z.f });
    }
    return out;
  });
}

/** Mode 02 — chỉnh sửa ảnh có sẵn: tạo tài liệu lớp từ ảnh thư viện (ảnh gốc KHÔNG bị ghi đè; mọi chỉnh sửa là phiên bản mới). */
export async function docFromAsset(ctx: Ctx, assetId: string, o: { headline?: string | null; cta?: string | null; maxEdge?: number } = {}): Promise<{ doc_id: string; version: number }> {
  const s = await withOrg(ctx, creativeSettings);
  if (!s.enabled) throw new AppError("CREATIVE_OFF", "Creative Studio đang tắt");
  return withOrg(ctx, async (c) => {
    const a = (await c.query("select id, title, width, height, source, product_codes from kmc.media_assets where id = $1 and kind = 'image' and status <> 'archived'", [assetId])).rows[0];
    if (!a || !a.width || !a.height) throw new AppError("NOT_FOUND", "Không tìm thấy ảnh");
    const k = Math.min(1, (o.maxEdge ?? 2048) / Math.max(a.width, a.height));
    const W = Math.max(320, Math.round(a.width * k)), H = Math.max(320, Math.round(a.height * k));
    const col = brandColors(await loadBrandKit(c), a.product_codes?.[0] ?? null);
    const doc = DesignDoc.parse(buildDoc("photo-edit", W, H, { headline: o.headline ?? "", cta: o.cta ?? null, background_asset_id: a.id }, { brand: { dark: col.dark, accent: col.accent }, sku: a.product_codes?.[0] ?? null }));
    const docId = (await c.query("insert into kmc.creative_docs (org_id, title, template_id, style_id, sku, width, height, source_asset_id) values ($1,$2,'photo-edit',$3,$4,$5,$6,$7) returning id",
      [ctx.orgId, `Sửa: ${a.title}`.slice(0, 80), doc.style_id, a.product_codes?.[0] ?? null, W, H, a.id])).rows[0].id as string;
    const v = await saveVersion(c, ctx.orgId, docId, doc, { note: `Tạo từ ảnh thư viện "${a.title}"`.slice(0, 200), skills: { "creative-image-processing": "1.0.0", "kavix-brand-design": "1.0.0" } });
    return { doc_id: docId, version: v.version };
  });
}
