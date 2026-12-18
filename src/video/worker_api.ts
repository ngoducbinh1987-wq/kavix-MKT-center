/* API cho Video Worker (VPS). Worker KHÔNG có mật khẩu DB: chỉ gọi các hành động này bằng VIDEO_WORKER_TOKEN.
   Dữ liệu từ worker được kiểm schema; kết quả QA cuối do KMC tự chấm (worker chỉ gửi số đo). */
import { z } from "zod";
import { withOrg } from "@/lib/db";
import { AppError } from "@/lib/util";
import { SHOT_TAGS } from "./templates";
import { StoryboardSchema, storyboardAssetIds } from "./storyboard";
import { tagWithVision } from "./vision";
import { reviewCreative, type CreativeResult } from "./review";
import { AUDIO_KINDS, completeRender, enqueueAnalyze, videoSettings, extOf, failJob, registerAsset, saveAnalysis, ANALYZER_VERSION } from "./store";

const ACTOR = "system:video-worker";
const ctx = (orgId: string) => ({ orgId, actor: ACTOR, role: "kmc_worker" as const });
const Sha = z.string().regex(/^[0-9a-f]{64}$/);

const Claim = z.object({ worker: z.string().min(1).max(60), kinds: z.array(z.enum(["analyze", "render"])).min(1).default(["analyze", "render"]), lease_seconds: z.number().int().min(60).max(3600).default(900) });
const Heartbeat = z.object({ job_id: z.string().uuid(), progress: z.record(z.string(), z.unknown()).default({}), lease_seconds: z.number().int().min(60).max(3600).default(900) });
const Fail = z.object({ job_id: z.string().uuid(), error: z.string().max(2000), retryable: z.boolean().default(true) });
const Asset = z.object({
  kind: z.enum(["video", "image", "audio", "logo", "music"]), title: z.string().min(1).max(200), sha256: Sha, mime_type: z.string().max(80), size_bytes: z.number().int().positive(),
  storage_path: z.string().regex(/^media\/[0-9a-f]{64}\.[a-z0-9]{2,5}$/), source: z.enum(["upload", "drive", "repo", "brand_asset", "tts"]), source_ref: z.string().max(300).nullish(),
  rights: z.enum(["owned", "licensed", "needs_review", "ai_generated", "forbidden"]).default("needs_review"), rights_note: z.string().max(300).nullish(), approved: z.boolean().default(false),
  subject: z.enum(["factory", "product", "test", "project", "people", "event", "brand", "other"]).nullish(), product_codes: z.array(z.string().max(40)).max(10).default([]),
  tags: z.array(z.string().max(40)).max(20).default([]), uploaded_by: z.string().max(80).optional(),
});
const Metric = z.number().finite();
const Analysis = z.object({
  job_id: z.string().uuid(), analyzer_version: z.number().int().min(1),
  probe: z.record(z.string(), z.unknown()), summary: z.string().max(500).nullish(), subject: Asset.shape.subject, tags: z.array(z.string()).max(30).default([]),
  product_codes: z.array(z.string().max(40)).max(10).default([]), cost_vnd: z.number().min(0).max(5000).default(0),
  shots: z.array(z.object({ idx: z.number().int().min(0), t_start: Metric, t_end: Metric, thumb_path: z.string().max(200).nullish(), tags: z.array(z.string()).max(20).default([]),
    description: z.string().max(400).nullish(), metrics: z.record(z.string(), z.unknown()).default({}), quality: z.number().min(0).max(100), usable: z.boolean() })).max(200),
  /** Ảnh thu nhỏ đại diện (≤ 8, JPEG ≤ 60 KB) để AI gắn thẻ khi CEO bật vision_tagging */
  thumbs: z.array(z.object({ idx: z.number().int().min(0), jpeg_b64: z.string().max(82_000) })).max(8).default([]),
});
const Complete = z.object({
  job_id: z.string().uuid(),
  /** Khung hình bản đã render (≤ 6, JPEG ≤ 60 KB) cho bước duyệt sáng tạo (A14) */
  frames: z.array(z.object({ at: z.number().min(0).max(600), jpeg_b64: z.string().max(82_000) })).max(6).default([]), output_path: z.string().regex(/^renders\/[\w.-]+\.mp4$/), output_sha256: Sha, output_bytes: z.number().int().positive(), thumb_path: z.string().max(200).nullish(),
  cost_vnd: z.number().min(0).max(100000).default(0),
  metrics: z.object({
    probe: z.object({ width: z.number(), height: z.number(), fps: z.number(), duration: z.number(), vcodec: z.string(), acodec: z.string().nullable(), bytes: z.number() }),
    loudness: z.object({ i: Metric, tp: Metric }).nullable(),
    black: z.array(z.object({ start: Metric, end: Metric })).max(200), freeze: z.array(z.object({ start: Metric, end: Metric })).max(200),
    check: z.object({ errors: z.number().int(), warnings: z.number().int(), safeZone: z.number().int(), textFloor: z.number().int(), contrast: z.number().int() }),
    render_ms: z.number().int().min(0),
    voice: z.object({ ok: z.boolean(), chars: z.number().int().min(0), words: z.number().int().min(0), note: z.string().max(300).optional() }).optional(),
  }),
});

export async function workerAction(orgId: string, action: string, body: unknown): Promise<unknown> {
  switch (action) {
    case "claim": {
      const p = Claim.parse(body);
      return withOrg(ctx(orgId), async (c) => {
        await c.query("select kmc.video_reap_leases()");
        const job = (await c.query("select * from kmc.video_claim_job($1,$2,$3)", [p.worker, p.lease_seconds, p.kinds])).rows[0];
        if (!job) return { job: null };
        if (job.kind === "analyze") {
          const a = (await c.query("select id, kind, title, sha256, mime_type, storage_path, product_codes, tags, subject from kmc.media_assets where id = $1", [job.asset_id])).rows[0];
          await c.query("update kmc.media_assets set status = 'analyzing' where id = $1", [a.id]);
          return { job: { id: job.id, kind: "analyze", attempts: job.attempts, progress: job.progress }, asset: a, analyzer_version: ANALYZER_VERSION, allowed_tags: SHOT_TAGS };
        }
        const ids = storyboardAssetIds(StoryboardSchema.parse(job.storyboard));
        const media = ids.length ? (await c.query("select id, kind, sha256, mime_type, storage_path from kmc.media_assets where id = any($1::uuid[])", [ids])).rows
          .map((m) => ({ asset_id: m.id, storage_path: m.storage_path, project_path: `${AUDIO_KINDS.has(m.kind) ? "assets/audio" : "assets/media"}/${m.sha256.slice(0, 32)}${extOf(m.storage_path, m.mime_type)}` })) : [];
        return { job: { id: job.id, kind: "render", attempts: job.attempts, progress: job.progress, quality: job.quality, spec_hash: job.spec_hash, storyboard: job.storyboard }, media };
      });
    }
    case "heartbeat": {
      const p = Heartbeat.parse(body);
      return withOrg(ctx(orgId), async (c) => {
        const r = await c.query(
          `update kmc.video_jobs set progress = progress || $2, lease_expires_at = now() + make_interval(secs => $3) where id = $1 and status = 'running'
             and not exists (select 1 from kmc.control_flags f where f.scope in ('all','video') and f.active) returning id`, [p.job_id, JSON.stringify(p.progress), p.lease_seconds]);
        return { ok: !!r.rowCount, stop: !r.rowCount }; // stop = dừng khẩn cấp hoặc việc đã bị hủy
      });
    }
    case "fail": { const p = Fail.parse(body); await withOrg(ctx(orgId), (c) => failJob(c, p.job_id, p.error, p.retryable)); return { ok: true }; }
    case "asset": {
      const p = Asset.parse(body);
      return withOrg(ctx(orgId), (c) => registerAsset(c, orgId, p.uploaded_by ? `user:${p.uploaded_by}` : ACTOR, p));
    }
    case "reanalyze": {
      const p = z.object({ asset_id: z.string().uuid() }).parse(body);
      return withOrg(ctx(orgId), async (c) => ({ job: await enqueueAnalyze(c, orgId, ACTOR, p.asset_id) }));
    }
    case "analysis": {
      const p = Analysis.parse(body);
      const assetId = await withOrg(ctx(orgId), async (c) => { await saveAnalysis(c, p.job_id, p, SHOT_TAGS); return (await c.query("select asset_id from kmc.video_jobs where id = $1", [p.job_id])).rows[0].asset_id as string; });
      const vision = p.thumbs.length ? await tagWithVision(orgId, assetId, p.thumbs).catch((e) => ({ ok: false, reason: String(e).slice(0, 200) })) : { ok: false, reason: "không có ảnh" };
      return { ok: true, vision };
    }
    case "complete": {
      const p = Complete.parse(body);
      // Duyệt sáng tạo (AI, ngoài giao dịch DB) trước khi chấm + gửi duyệt; lỗi AI không chặn.
      const pre = await withOrg(ctx(orgId), async (c) => ({
        job: (await c.query("select storyboard, created_by from kmc.video_jobs where id = $1 and kind = 'render' and status = 'running'", [p.job_id])).rows[0],
        on: (await videoSettings(c)).creative_review,
      }));
      const creative = pre.job ? await reviewCreative(orgId, StoryboardSchema.parse(pre.job.storyboard), p.frames, { enabled: pre.on })
        .catch((e): CreativeResult => ({ status: "skipped", reason: String(e).slice(0, 200) })) : undefined;
      return withOrg(ctx(orgId), (c) => completeRender(c, p.job_id, { ...p, creative }));
    }
    default: throw new AppError("NOT_FOUND", "Hành động không tồn tại", 404);
  }
}
