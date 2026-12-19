/* Video Studio — phần chạy trong KMC (Vercel): Media Library, tạo video (nội dung + phiên bản + việc render), nhận kết quả worker,
   chấm QA video, gửi duyệt CEO. Dùng lại content_items/content_versions/qa_checks/approvals/publications sẵn có. */
import type { PoolClient } from "pg";
import { AppError, canonicalJson, sha256 } from "@/lib/util";
import { addVersion, createContentItem, latestVersion, runContentQa } from "@/core/content";
import { executeAction, requestApproval } from "@/core/approvals";
import { killSwitchActive } from "@/core/control";
import { mesFacts, type MesProduct } from "@/agents/technical";
import { KIT_VERSION } from "./compose";
import { assembleStoryboard, brandBoard, checkScript, completeCta, checkStoryboard, hotlineContact, postCaption, specRows, type Fact, type VideoScript } from "./planner";
import { USABLE_RIGHTS, type ShotCandidate } from "./matcher";
import { scoreVideo, type QaResult, type RenderMetrics } from "./qa";
import { CREATIVE_MIN, type CreativeResult } from "./review";
import { StoryboardSchema, beatMedia, kitBed, storyboardAssetIds, type Aspect, type Storyboard } from "./storyboard";
import { TEMPLATES, type TemplateId } from "./templates";

export const ANALYZER_VERSION = 1;

export interface VideoSettings {
  auto_mode: boolean; daily_max_videos: number; max_cost_vnd_per_video: number; qa_min_score: number;
  tts: "off" | "fpt"; default_aspects: Aspect[]; cta_contact: string | null; cta_text: string | null;
  /** Hotline Kavix in trên mọi video (CEO 15/12/2026). Chưa có = không dựng video (fail closed). */
  hotline: string | null;
  /** Duyệt xong thì tự đăng video lên Fanpage (qua outbox, vẫn cần CEO duyệt từng video). Tắt = chỉ xuất tay. */
  publish_facebook: boolean;
  /** Lịch tự làm video khi auto_mode bật: thứ trong tuần (0=CN … 6=T7, giờ VN) và giờ bắt đầu. */
  auto_days: number[]; auto_hour: number;
  /** v2 (CEO 18/12/2026): A14 chấm độ hấp dẫn từng bản render (≤ 800 đ/bản). Tắt = chỉ QA kỹ thuật. */
  creative_review: boolean;
}
const DEFAULTS: VideoSettings = { auto_mode: false, daily_max_videos: 5, max_cost_vnd_per_video: 5000, qa_min_score: 90, tts: "off", default_aspects: ["9:16"], cta_contact: null, cta_text: null,
  hotline: null, publish_facebook: false, auto_days: [2, 4, 6], auto_hour: 8, creative_review: true };

export async function videoSettings(c: PoolClient): Promise<VideoSettings> {
  const r = await c.query("select value from kmc.org_settings where key = 'video_studio'");
  return { ...DEFAULTS, ...(r.rows[0]?.value ?? {}) };
}

/** Dữ kiện được phép nêu: claim đã duyệt còn hiệu lực + bảng thông số MES (nếu có mã sản phẩm). */
export async function loadFacts(c: PoolClient, productCode?: string | null) {
  const claims = (await c.query(
    `select cl.code, cl.statement, cl.claim_type from kmc.claims cl left join kmc.products p on p.id = cl.product_id
      where cl.status = 'approved' and (cl.valid_until is null or cl.valid_until >= current_date)
        and ($1::text is null or p.sku is null or p.sku = $1 or cl.code like '%' || $1 || '%')
      order by cl.code limit 60`, [productCode ?? null])).rows as Fact[];
  let specs: { rows: [string, string][]; source: string } | null = null;
  let specText = "";
  if (productCode) {
    const p = (await c.query("select * from kmc.mes_products where code = $1", [productCode])).rows[0] as MesProduct | undefined;
    if (p && p.spec_status === "RELEASED") {
      const rows = specRows(p);
      if (rows.length) specs = { rows, source: `Thông số thiết kế nhà máy BMT · mã ${p.code}` };
      specText = [...mesFacts(p), ...rows.map((r) => r.join(": ")), specs?.source ?? ""].join("\n");
    }
  }
  const s = await videoSettings(c);
  return { facts: claims, specs, specText, contact: [s.hotline ? `Hotline/Zalo ${s.hotline}` : "", s.cta_contact, s.cta_text].filter(Boolean).join(" ") };
}

/** Cảnh quay dùng được (tư liệu đã phân tích, có quyền, đã duyệt). path theo sha để worker tải đúng tệp. */
export async function loadShotPool(c: PoolClient): Promise<ShotCandidate[]> {
  const r = await c.query(
    `select s.id shot_id, a.id asset_id, a.kind, a.sha256, a.mime_type, a.storage_path, s.t_start::float t_start, s.t_end::float t_end,
            (select array(select distinct unnest(s.tags || a.tags))) tags, a.product_codes, s.quality, s.used_count, a.rights, a.approved, s.metrics, a.width, a.height
       from kmc.media_shots s join kmc.media_assets a on a.id = s.asset_id
      where a.status = 'ready' and s.usable and s.analysis_version = a.analysis_version and a.kind in ('video','image')`);
  return r.rows.map((x) => ({
    shot_id: x.shot_id, asset_id: x.asset_id, kind: x.kind, path: `assets/media/${x.sha256.slice(0, 32)}${extOf(x.storage_path, x.mime_type)}`,
    t_start: Number(x.t_start), t_end: Number(x.t_end), tags: x.tags ?? [], product_codes: x.product_codes ?? [], quality: x.quality, used_count: x.used_count,
    rights: x.rights, approved: x.approved, grade: x.metrics?.grade, focus_x: x.metrics?.focus_x, focus_y: x.metrics?.focus_y,
    src_w: x.width ?? undefined, src_h: x.height ?? undefined, // Chưa được AI kiểm chữ in sẵn (null) = coi như có chữ, không dùng (CEO 18/12: fail closed).
    burned_text: x.metrics?.burned_text !== false,
  }));
}

export const AUDIO_KINDS = new Set(["audio", "music"]);
/** Nhạc nền có quyền (v2): tư liệu âm thanh trong Thư viện đã duyệt, quyền owned/licensed, thẻ "nhac-nen" (hoặc loại music). Không có = không nhạc. */
export async function loadMusic(c: PoolClient): Promise<{ asset_id: string; path: string }[]> {
  const r = await c.query(
    `select id, sha256, mime_type, storage_path from kmc.media_assets
      where kind in ('audio','music') and approved and rights in ('owned','licensed') and status not in ('archived','failed')
        and (kind = 'music' or 'nhac-nen' = any(tags)) order by created_at limit 20`);
  return r.rows.map((m) => ({ asset_id: m.id, path: `assets/audio/${m.sha256.slice(0, 32)}${extOf(m.storage_path, m.mime_type)}` }));
}

export function extOf(p: string, mime: string): string {
  const m = p.match(/\.[a-z0-9]{2,5}$/i)?.[0]?.toLowerCase();
  if (m) return m;
  return ({ "video/mp4": ".mp4", "video/quicktime": ".mov", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "audio/mpeg": ".mp3", "audio/wav": ".wav" } as Record<string, string>)[mime] ?? ".bin";
}

export const specHashOf = (sb: Storyboard) => sha256(`kit:${KIT_VERSION}\n${canonicalJson(sb)}`);

/** Văn bản kịch bản để QA nội dung bằng bộ luật sẵn có (claim, từ tuyệt đối, tiêu chuẩn không có claim, mâu thuẫn MES). */
export function scriptText(sb: Storyboard): string {
  return sb.beats.map((b) => {
    const vars = Object.entries(b.vars).map(([k, v]) => (k === "rows" ? (JSON.parse(String(v)) as string[][]).map((r) => r.join(": ")).join("; ") : String(v))).join(" | ");
    return `[${b.role}] ${vars}${b.voice ? `\nLời: ${b.voice}` : ""}`;
  }).join("\n\n");
}

export interface CreateVideoInput {
  template_id: TemplateId;
  title?: string;
  channel?: "facebook" | "tiktok" | "youtube";
  product_code?: string | null;
  aspects?: Aspect[];
  variants?: number;
  mode: "auto" | "creative";
  quality?: "draft" | "standard" | "high";
  /** Auto Mode: kịch bản A01 viết (qua Gateway) → hệ thống ghép cảnh quay */
  script?: VideoScript;
  /** Creative Mode: storyboard đầy đủ do Claude Code thiết kế (vẫn qua cùng bộ kiểm) */
  storyboards?: unknown[];
  task_id?: string | null;
  campaign_id?: string | null;
}

export interface CreateVideoResult {
  status: "queued" | "blocked" | "qa_fail";
  problems: string[];
  warnings?: string[];
  item_id?: string; version_id?: string; jobs?: { id: string; aspect: string; variant: string; reused: boolean }[];
}

/** Tạo một video: kiểm kịch bản → dựng storyboard (mỗi tỷ lệ × biến thể) → nội dung + phiên bản → QA chữ → việc render. */
export async function createVideo(c: PoolClient, orgId: string, actor: string, inp: CreateVideoInput): Promise<CreateVideoResult> {
  const t = TEMPLATES[inp.template_id];
  if (!t) throw new AppError("VIDEO_TEMPLATE", `Template ${inp.template_id} không tồn tại`, 422);
  const ks = await killSwitchActive(c, "video");
  if (ks.active) return { status: "blocked", problems: [`Dừng khẩn cấp đang bật: ${ks.reason ?? ""}`] };
  const settings = await videoSettings(c);
  const hotline = (settings.hotline ?? "").trim();
  if (!hotline) return { status: "blocked", problems: ["Chưa cài hotline Kavix (video_studio.hotline) — video bắt buộc có hotline"] };
  const today = Number((await c.query(
    `select count(distinct content_item_id) n from kmc.video_jobs where kind = 'render' and created_at >= date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'`)).rows[0].n);
  if (today >= settings.daily_max_videos) return { status: "blocked", problems: [`Đã đủ ${settings.daily_max_videos} video hôm nay (giới hạn cài đặt)`] };

  const { facts, specs, specText, contact } = await loadFacts(c, inp.product_code);
  const opts = { contact, specText };
  const problems: string[] = [], warnings: string[] = [];
  const boards: Storyboard[] = [];
  if (inp.storyboards?.length) {
    for (const raw of inp.storyboards.slice(0, 6)) {
      const p = StoryboardSchema.safeParse(raw);
      if (!p.success) { problems.push(`Storyboard sai cấu trúc: ${p.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`); continue; }
      if (p.data.template_id !== t.id) { problems.push("Storyboard khác template"); continue; }
      problems.push(...checkStoryboard(p.data, facts, opts).problems);
      boards.push(p.data);
    }
  } else if (inp.script) {
    const fixed = completeCta(t, inp.script, { ctaText: settings.cta_text, contact: hotlineContact(hotline, settings.cta_contact) });
    const script = fixed.script;
    if (fixed.note) warnings.push(fixed.note);
    problems.push(...checkScript(t, script, facts, opts).problems);
    if (t.slots.some((s) => s.scene === "specs") && !specs) problems.push(`Không có spec MES đã phát hành cho ${inp.product_code ?? "(chưa chọn mã sản phẩm)"} — không dựng cảnh thông số`);
    if (!problems.length) {
      const pool = await loadShotPool(c);
      const aspects = (inp.aspects?.length ? inp.aspects : t.aspects.slice(0, 1)).filter((a) => t.aspects.includes(a));
      const nVar = Math.max(1, Math.min(3, inp.variants ?? 1));
      for (const aspect of aspects) for (let v = 0; v < nVar; v++) {
        const { storyboard, shortage } = assembleStoryboard(t, script, { aspect, variant: String.fromCharCode(65 + v), specs, shots: pool, productCodes: inp.product_code ? [inp.product_code] : [] });
        // Cảnh thiếu cảnh quay → nền thương hiệu (không dùng hình giả); đủ tối thiểu cảnh thật hay không do bước dưới kiểm.
        if (shortage.length && v === 0 && aspect === aspects[0]) warnings.push(`Chưa có cảnh quay đúng nội dung, đã dùng cảnh quay khác: ${shortage.join(", ")}`);
        boards.push(storyboard);
      }
    }
  } else problems.push("Thiếu kịch bản hoặc storyboard");
  // Nhạc nền có quyền (nếu Thư viện có): xoay theo biến thể, nhỏ dưới giọng đọc.
  const music = await loadMusic(c);
  // CEO 18/12: video nào cũng có nhạc nền. Ưu tiên nhạc trong Thư viện; không có thì dùng 5 bài mặc định (xoay theo ngày + bản).
  const day = Math.floor(Date.now() / 86_400_000);
  boards.forEach((sb, k) => {
    if (sb.music) return;
    const n = day + sb.variant.charCodeAt(0) - 65 + k;
    if (music.length) { const m = music[n % music.length]; boards[k] = { ...sb, music: { path: m.path, asset_id: m.asset_id, volume: 0.15 } }; }
    else boards[k] = { ...sb, music: { ...kitBed(n), volume: 0.15 } };
  });
  // Nhận diện bắt buộc: hotline dưới logo + số điện thoại ở cảnh kết (ghi đè, AI không tự viết số).
  for (let k = 0; k < boards.length; k++) {
    if (!boards[k].beats.some((b) => b.scene === "cta")) problems.push(`Bản ${boards[k].aspect}/${boards[k].variant}: thiếu cảnh kết (CTA) có hotline`);
    boards[k] = brandBoard(boards[k], hotline, settings.cta_contact);
  }

  // Tư liệu thật tối thiểu + quyền sử dụng
  for (const sb of boards) {
    const ids = storyboardAssetIds(sb);
    const rows = ids.length ? (await c.query("select id, rights, approved from kmc.media_assets where id = any($1::uuid[])", [ids])).rows : [];
    const bad = rows.filter((r) => !USABLE_RIGHTS.has(r.rights) || !r.approved);
    if (bad.length) problems.push(`${bad.length} tư liệu chưa có quyền/chưa duyệt`);
    if (rows.length !== ids.length || sb.beats.some((b) => beatMedia(b).some((m) => !m.asset_id))) problems.push("Có cảnh dùng tư liệu ngoài Thư viện");
    const real = sb.beats.filter((b) => b.media).length;
    if (real < t.min_real_shots) problems.push(`Bản ${sb.aspect}/${sb.variant}: ${real} cảnh quay thật < tối thiểu ${t.min_real_shots} (cảnh quay phải được AI kiểm chữ in sẵn mới được dùng)`);
  }
  if (problems.length || !boards.length) return { status: "blocked", problems: [...new Set(problems)] };

  const first = boards[0];
  const item = await createContentItem(c, orgId, { channel: inp.channel ?? "facebook", title: inp.title ?? first.title, task_id: inp.task_id ?? null, campaign_id: inp.campaign_id ?? null, created_by: actor, content_type: "video" });
  const codes = [...new Set(boards.flatMap((b) => b.beats.flatMap((x) => x.claim_codes)))];
  const claimIds = codes.length ? (await c.query("select id from kmc.claims where code = any($1) and status = 'approved'", [codes])).rows.map((r) => r.id) : [];
  const assetRefs = [...new Set(boards.flatMap((b) => storyboardAssetIds(b)))];
  const version = await addVersion(c, orgId, item.id, {
    title: inp.title ?? first.title, body: scriptText(first),
    meta: { video: { template_id: t.id, template_version: t.version, mode: inp.mode, product_code: inp.product_code ?? null,
      caption: postCaption({ caption: inp.script?.caption, title: inp.title ?? first.title, ctaText: settings.cta_text, hotline, web: settings.cta_contact }), renders: boards.map((b) => ({ aspect: b.aspect, variant: b.variant, spec_hash: specHashOf(b) })) }, sku: inp.product_code ?? null, cta: settings.cta_text ?? undefined },
    claim_ids: claimIds, asset_refs: assetRefs,
  }, actor);
  const qa = await runContentQa(c, orgId, version.id, actor);
  if (qa.verdict !== "pass") return { status: "qa_fail", problems: (qa.findings as { severity: string; message: string }[]).filter((f) => f.severity === "fail").map((f) => f.message), item_id: item.id, version_id: version.id };

  const jobs: CreateVideoResult["jobs"] = [];
  for (const sb of boards) {
    const h = specHashOf(sb);
    const prev = (await c.query("select id from kmc.video_jobs where version_id = $1 and spec_hash = $2 and kind = 'render' and status in ('queued','running','succeeded')", [version.id, h])).rows[0];
    const r = await c.query(
      `insert into kmc.video_jobs (org_id, kind, content_item_id, version_id, mode, template_id, aspect, variant, quality, storyboard, spec_hash, created_by)
       values ($1,'render',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict do nothing returning id`,
      [orgId, item.id, version.id, inp.mode, t.id, sb.aspect, sb.variant, inp.quality ?? "standard", JSON.stringify(sb), h, actor]);
    jobs.push({ id: r.rows[0]?.id ?? prev?.id, aspect: sb.aspect, variant: sb.variant, reused: !r.rowCount });
  }
  for (const id of assetRefs) await c.query("update kmc.media_shots set used_count = used_count + 1, last_used_at = now() where asset_id = $1 and id = any($2::uuid[])",
    [id, boards.flatMap((b) => b.beats.flatMap((x) => beatMedia(x)).filter((m) => m.asset_id === id).map((m) => m.shot_id)).filter(Boolean)]);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'video.create','content_item',$3,$4)",
    [orgId, actor, item.id, JSON.stringify({ template: t.id, mode: inp.mode, renders: jobs.length })]);
  return { status: "queued", problems: [], warnings, item_id: item.id, version_id: version.id, jobs };
}

// ------------------------------------------------------------------ Media Library

export interface AssetInput { kind: "video" | "image" | "audio" | "logo" | "music"; title: string; sha256: string; mime_type: string; size_bytes: number; storage_path: string;
  source: "upload" | "drive" | "repo" | "brand_asset" | "tts" | "render"; source_ref?: string | null; rights?: string; rights_note?: string | null; approved?: boolean;
  subject?: string | null; product_codes?: string[]; tags?: string[] }

/** Đăng ký tư liệu (trùng sha256 = cùng tệp, không tạo mới). Phân tích chỉ khi chưa có/đổi phiên bản bộ phân tích. */
export async function registerAsset(c: PoolClient, orgId: string, actor: string, a: AssetInput): Promise<{ id: string; created: boolean; analyze_job: string | null }> {
  const ins = await c.query(
    `insert into kmc.media_assets (org_id, kind, title, sha256, mime_type, size_bytes, storage_path, source, source_ref, rights, rights_note, approved, subject, product_codes, tags, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10,'needs_review'),$11,coalesce($12,false),$13,$14,$15,$16)
     on conflict (org_id, sha256) do nothing returning id`,
    [orgId, a.kind, a.title.slice(0, 200), a.sha256, a.mime_type, a.size_bytes, a.storage_path, a.source, a.source_ref ?? null, a.rights ?? null, a.rights_note ?? null, a.approved ?? null,
      a.subject ?? null, a.product_codes ?? [], a.tags ?? [], actor]);
  const id = ins.rows[0]?.id ?? (await c.query("select id from kmc.media_assets where sha256 = $1", [a.sha256])).rows[0].id;
  return { id, created: !!ins.rowCount, analyze_job: await enqueueAnalyze(c, orgId, actor, id) };
}

export async function enqueueAnalyze(c: PoolClient, orgId: string, actor: string, assetId: string, force = false): Promise<string | null> {
  const a = (await c.query("select kind, sha256, analyzed_sha256, analysis_version from kmc.media_assets where id = $1", [assetId])).rows[0];
  if (!a || !["video", "image"].includes(a.kind)) return null;
  if (!force && a.analyzed_sha256 === a.sha256 && a.analysis_version >= ANALYZER_VERSION) return null; // cache: không phân tích lại
  const r = await c.query(`insert into kmc.video_jobs (org_id, kind, asset_id, created_by) values ($1,'analyze',$2,$3) on conflict do nothing returning id`, [orgId, assetId, actor]);
  if (r.rowCount) await c.query("update kmc.media_assets set status = 'pending' where id = $1 and status <> 'archived'", [assetId]);
  return r.rows[0]?.id ?? null;
}

export interface ShotAnalysis { idx: number; t_start: number; t_end: number; thumb_path?: string | null; tags: string[]; description?: string | null; metrics: Record<string, unknown>; quality: number; usable: boolean }

/** Worker gửi kết quả phân tích (đo FFmpeg + gắn thẻ). Thẻ ngoài danh mục bị bỏ. */
export async function saveAnalysis(c: PoolClient, jobId: string, a: { probe: Record<string, unknown>; summary?: string | null; tags?: string[]; subject?: string | null; product_codes?: string[]; shots: ShotAnalysis[]; analyzer_version: number; cost_vnd?: number }, allowedTags: readonly string[]) {
  const job = (await c.query("select * from kmc.video_jobs where id = $1 and kind = 'analyze' and status = 'running'", [jobId])).rows[0];
  if (!job) throw new AppError("VIDEO_JOB", "Việc phân tích không ở trạng thái đang chạy", 409);
  const asset = (await c.query("select * from kmc.media_assets where id = $1", [job.asset_id])).rows[0];
  const ok = (tags: string[] | undefined) => [...new Set((tags ?? []).filter((t) => allowedTags.includes(t)))];
  for (const s of a.shots.slice(0, 200)) {
    await c.query(
      `insert into kmc.media_shots (org_id, asset_id, idx, t_start, t_end, thumb_path, tags, description, metrics, quality, usable, analysis_version)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       on conflict (asset_id, idx, analysis_version) do update set t_start = excluded.t_start, t_end = excluded.t_end, thumb_path = excluded.thumb_path, tags = excluded.tags,
         description = excluded.description, metrics = excluded.metrics, quality = excluded.quality, usable = excluded.usable`,
      [job.org_id, asset.id, s.idx, s.t_start, s.t_end, s.thumb_path ?? null, ok(s.tags), s.description?.slice(0, 400) ?? null, JSON.stringify(s.metrics), Math.round(Math.max(0, Math.min(100, s.quality))), s.usable, a.analyzer_version]);
  }
  const p = a.probe as { duration?: number; width?: number; height?: number; fps?: number; hasAudio?: boolean };
  await c.query(
    `update kmc.media_assets set status = 'ready', error = null, analysis = $2, analysis_version = $3, analyzed_sha256 = sha256, summary = coalesce($4, summary),
       tags = (select array(select distinct unnest(tags || $5::text[]))), subject = coalesce(subject, $6), product_codes = (select array(select distinct unnest(product_codes || $7::text[]))),
       duration_s = $8, width = $9, height = $10, fps = $11, has_audio = $12 where id = $1`,
    [asset.id, JSON.stringify({ probe: a.probe, shots: a.shots.length }), a.analyzer_version, a.summary?.slice(0, 500) ?? null, ok(a.tags), a.subject ?? null, a.product_codes ?? [],
      p.duration ?? null, p.width ?? null, p.height ?? null, p.fps ?? null, p.hasAudio ?? null]);
  await c.query("update kmc.video_jobs set status = 'succeeded', cost_vnd = $2, lease_owner = null, progress = progress || '{\"step\":\"done\"}' where id = $1", [jobId, a.cost_vnd ?? 0]);
}

// ------------------------------------------------------------------ kết quả render, QA, duyệt

export interface RenderResult { output_path: string; output_sha256: string; output_bytes: number; thumb_path?: string | null; metrics: RenderMetrics; cost_vnd?: number; creative?: CreativeResult }

export async function completeRender(c: PoolClient, jobId: string, r: RenderResult) {
  const job = (await c.query("select * from kmc.video_jobs where id = $1 and kind = 'render' and status = 'running'", [jobId])).rows[0];
  if (!job) throw new AppError("VIDEO_JOB", "Việc render không ở trạng thái đang chạy", 409);
  const sb = StoryboardSchema.parse(job.storyboard);
  const t = TEMPLATES[sb.template_id as TemplateId];
  const settings = await videoSettings(c);
  const productCode = (await c.query("select meta->'video'->>'product_code' pc from kmc.content_versions where id = $1", [job.version_id])).rows[0]?.pc ?? null;
  const { facts, specText, contact } = await loadFacts(c, productCode);
  const chk = checkStoryboard(sb, facts, { specText, contact });
  const textQa = (await c.query("select findings from kmc.qa_checks where artifact_ref = $1 and artifact_type = 'content_version' order by reviewed_at desc limit 1", [job.version_id])).rows[0];
  const contentFails = ((textQa?.findings ?? []) as { severity: string; message: string }[]).filter((f) => f.severity === "fail").map((f) => f.message);
  const ids = storyboardAssetIds(sb);
  const assets = ids.length ? (await c.query("select id, title, rights, approved from kmc.media_assets where id = any($1::uuid[])", [ids])).rows : [];
  const rightsProblems = assets.filter((a) => !USABLE_RIGHTS.has(a.rights) || !a.approved).map((a) => `${a.title}: ${a.rights}`);
  if (sb.music && !sb.music.asset_id && !sb.music.bed) rightsProblems.push("Nhạc nền không có trong Thư viện (không rõ quyền)");
  const qa = scoreVideo(sb, r.metrics, { template: t, unverifiedNumbers: chk.unverifiedNumbers, contentFails, rightsProblems, missingClaims: chk.missingClaims, realShots: sb.beats.filter((b) => b.media).length }, settings.qa_min_score);
  if (r.creative) {
    (qa as QaResult & { creative?: CreativeResult }).creative = r.creative;
    if (r.creative.status === "scored" && (r.creative.overall ?? 10) < CREATIVE_MIN) {
      qa.blockers.push(`Độ hấp dẫn ${r.creative.overall}/10 < ${CREATIVE_MIN} (A14): ${(r.creative.fixes ?? []).slice(0, 2).join("; ")}`);
      qa.pass = false;
    }
  }
  const cost = Number(r.cost_vnd ?? 0) + Number(r.creative?.cost_vnd ?? 0);
  if (cost > settings.max_cost_vnd_per_video) qa.blockers.push(`Chi phí ${cost} đ > trần ${settings.max_cost_vnd_per_video} đ/video`);
  await c.query(
    `update kmc.video_jobs set status = 'succeeded', output_path = $2, output_sha256 = $3, output_bytes = $4, thumb_path = $5, metrics = $6, qa = $7, qa_score = $8,
       cost_vnd = $9, render_ms = $10, lease_owner = null, error = null, progress = progress || '{"step":"done"}' where id = $1`,
    [jobId, r.output_path, r.output_sha256, r.output_bytes, r.thumb_path ?? null, JSON.stringify(r.metrics), JSON.stringify(qa), Math.round(qa.score), cost, r.metrics.render_ms]);
  await finalizeVersion(c, job.org_id, job.version_id);
  return qa;
}

export async function failJob(c: PoolClient, jobId: string, error: string, retryable: boolean) {
  await c.query(
    `update kmc.video_jobs set status = case when $3 and attempts < max_attempts then 'queued' else 'failed' end,
       next_run_at = now() + make_interval(mins => power(2, attempts)::int), error = $2, lease_owner = null where id = $1 and status = 'running'`,
    [jobId, error.slice(0, 2000), retryable]);
  const j = (await c.query("select kind, status, asset_id, org_id, version_id from kmc.video_jobs where id = $1", [jobId])).rows[0];
  if (j?.kind === "analyze" && j.status === "failed") await c.query("update kmc.media_assets set status = 'failed', error = $2 where id = $1", [j.asset_id, error.slice(0, 500)]);
  // Bản render hỏng hẳn là bản cuối của phiên bản → vẫn chốt phiên bản (các bản khác đạt thì gửi CEO duyệt).
  // Trước đây chỉ completeRender chốt → video tự động 19/12 có 4 bản đạt nhưng không ra phiếu duyệt vì bản 1:1 hỏng sau cùng.
  if (j?.kind === "render" && j.status === "failed" && j.version_id) await finalizeVersion(c, j.org_id, j.version_id);
}

/** Mọi bản render của phiên bản xong → ghi qa_check (gắn mã băm phiên bản) → đạt thì gửi CEO duyệt; không đạt thì báo lý do. */
const creativeOf = (j: { qa?: { creative?: CreativeResult } | null }): number | null => (j.qa?.creative?.status === "scored" ? j.qa.creative.overall ?? null : null);

export async function finalizeVersion(c: PoolClient, orgId: string, versionId: string) {
  const jobs = (await c.query("select id, aspect, variant, status, qa, qa_score, output_sha256, cost_vnd from kmc.video_jobs where version_id = $1 and kind = 'render' order by aspect, variant", [versionId])).rows;
  if (!jobs.length || jobs.some((j) => j.status === "queued" || j.status === "running")) return null;
  const v = (await c.query("select * from kmc.content_versions where id = $1", [versionId])).rows[0];
  const latest = await latestVersion(c, v.content_item_id);
  if (latest?.id !== versionId) return null;
  // Bản A/B là phương án thay thế nhau: đạt nếu ≥ 1 bản qua QA; chỉ bản đạt được trình duyệt, bản trượt ghi cảnh báo.
  const passed = jobs.filter((j) => j.status === "succeeded" && j.qa?.pass && !(j.qa?.blockers ?? []).length);
  const findings = jobs.flatMap((j) => j.status !== "succeeded" ? [{ rule: "V_RENDER", severity: passed.length ? "warn" : "fail", message: `Bản ${j.aspect}/${j.variant} render lỗi` }]
    : [...(j.qa?.blockers ?? []).map((b: string) => ({ rule: "V_BLOCK", severity: passed.length ? "warn" : "fail", message: `${j.aspect}/${j.variant}: ${b} (không trình duyệt bản này)` })),
       ...(!j.qa?.pass ? [{ rule: "V_SCORE", severity: passed.length ? "warn" : "fail", message: `${j.aspect}/${j.variant}: ${j.qa_score}/100 < ngưỡng (không trình duyệt bản này)` }] : [{ rule: "V_SCORE", severity: "info", message: `${j.aspect}/${j.variant}: ${j.qa_score}/100` }])]);
  const verdict = passed.length ? "pass" : "fail";
  const done = passed;
  await c.query(
    `insert into kmc.qa_checks (org_id, artifact_type, artifact_ref, hash, rule_version, verdict, findings, mode, created_by) values ($1,'video_render',$2,$3,$4,$5,$6,'rules','system:video-qa')`,
    [orgId, versionId, v.hash, `video-qa-v1-kit${KIT_VERSION}`, verdict, JSON.stringify(findings)]);
  await c.query("update kmc.content_items set status = $2 where id = $1 and status in ('draft','qa_pass','qa_fail','blocked')", [v.content_item_id, verdict === "pass" ? "qa_pass" : "qa_fail"]);
  if (verdict !== "pass") return { verdict, approval: null };
  const cost = done.reduce((s, j) => s + Number(j.cost_vnd), 0);
  const item = (await c.query("select channel from kmc.content_items where id = $1", [v.content_item_id])).rows[0] as { channel: string } | undefined;
  const ap = await requestApproval(c, {
    orgId, actionType: "publish_social", targetType: "content_item", targetId: v.content_item_id, hash: v.hash, requestedByAgent: "A01",
    scope: { kind: "video", renders: done.map((j) => ({ job_id: j.id, aspect: j.aspect, variant: j.variant, sha256: j.output_sha256, qa_score: j.qa_score, creative: creativeOf(j) })), cost_vnd: cost },
    summary: `Video "${v.title}": ${done.length} bản (${done.map((j) => `${j.aspect}/${j.variant} ${j.qa_score}đ${creativeOf(j) !== null ? `, hấp dẫn ${creativeOf(j)}/10` : ""}`).join(", ")}), chi phí ${cost} đ. ${(await videoSettings(c)).publish_facebook && item?.channel === "facebook" ? "Duyệt = tự đăng bản điểm cao nhất lên Fanpage (kèm bản tải về)." : "Duyệt = cho phép xuất bản (tải về đăng tay)."}`,
  });
  return { verdict, approval: ap.id };
}

/** CEO duyệt video: luôn ghi bản xuất tay (manual_export) để tải về; nếu bật publish_facebook và kênh Facebook thì
 *  xếp đăng bản điểm QA cao nhất lên Fanpage qua outbox (kiểm lại phê duyệt + mã băm + nút dừng ngay trước khi đăng). */
export async function approveVideo(c: PoolClient, orgId: string, actor: string, approvalId: string) {
  const ap = (await c.query("select * from kmc.approvals where id = $1", [approvalId])).rows[0];
  const v = await latestVersion(c, ap.target_id);
  if (!v || v.hash !== ap.artifact_hash) throw new AppError("SUPERSEDED", "Video đã đổi sau khi gửi duyệt", 409);
  const item = (await c.query("select channel from kmc.content_items where id = $1", [ap.target_id])).rows[0];
  const renders = (ap.scope?.renders ?? []) as { job_id: string; sha256: string; aspect: string; variant: string; qa_score: number; creative?: number | null }[];
  for (const r of renders) {
    await c.query(`insert into kmc.publications (org_id, content_item_id, version_id, channel, environment, approval_id, status, idempotency_key)
      values ($1,$2,$3,$4,'manual_export',$5,'approved',$6) on conflict do nothing`, [orgId, ap.target_id, v.id, item.channel, approvalId, `video:${r.job_id}:${r.sha256.slice(0, 16)}`]);
  }
  const settings = await videoSettings(c);
  let scheduled = false;
  const pref = (a: string) => ["9:16", "1:1", "16:9"].indexOf(a);
  // v2: xếp theo QA kỹ thuật + 3 × điểm hấp dẫn (A14) khi có.
  const rank = (r: { qa_score: number; creative?: number | null }) => r.qa_score + 3 * (r.creative ?? 0);
  const best = [...renders].sort((a, b) => rank(b) - rank(a) || pref(a.aspect) - pref(b.aspect) || a.variant.localeCompare(b.variant))[0];
  if (settings.publish_facebook && item.channel === "facebook" && best) {
    const key = `fbvideo:${ap.target_id}:${best.sha256.slice(0, 16)}`;
    await executeAction(c, orgId, actor, { action_type: "publish_social", target_id: ap.target_id, artifact_hash: v.hash, scope: { channel: "social", env: "production" },
      idempotency_key: key, approval_id: approvalId, payload: { kind: "video", version_id: v.id, job_id: best.job_id, sha256: best.sha256 } });
    await c.query(`insert into kmc.publications (org_id, content_item_id, version_id, channel, environment, approval_id, status, idempotency_key, scheduled_at)
      values ($1,$2,$3,'facebook','production',$4,'scheduled',$5,now()) on conflict (channel, idempotency_key) do nothing`, [orgId, ap.target_id, v.id, approvalId, key]);
    scheduled = true;
  }
  await c.query("update kmc.content_items set status = $2 where id = $1", [ap.target_id, scheduled ? "scheduled" : "approved"]);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'video.approve','content_item',$3,$4)",
    [orgId, actor, ap.target_id, JSON.stringify({ approval_id: approvalId, facebook: scheduled ? best.job_id : null })]);
}
