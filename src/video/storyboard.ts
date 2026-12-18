/* KMC AI Video Studio — dữ liệu một video (storyboard) và các tỷ lệ khung hình.
   Storyboard là "nguồn sự thật" của một video: đổi chữ, cảnh quay, giọng đọc, tỷ lệ… chỉ là đổi dữ liệu này,
   trình biên dịch (compose.ts) dựng lại dự án HyperFrames mà không cần AI viết lại mã. */
import { z } from "zod";

export const ASPECTS = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
} as const;
export type Aspect = keyof typeof ASPECTS;
export const AspectSchema = z.enum(["16:9", "9:16", "1:1"]);

/** Cảnh đồ họa có sẵn trong bộ kit (video/kit/compositions/<scene>.html). "none" = chỉ có hình. */
export const SCENES = ["card", "hook", "specs", "step", "result", "cta", "none"] as const;
export type SceneKind = (typeof SCENES)[number];

export const MOTIONS = ["zoom_in", "zoom_out", "pan_left", "pan_right", "none"] as const;

/** Hiệu ứng âm thanh có sẵn (Pixabay Content License, dùng thương mại; HyperFrames media-use bundled sfx). */
export const SFX = ["whoosh", "whoosh-short", "impact-bass-1", "pop", "chime", "riser", "click-soft"] as const;

export const MediaRefSchema = z.object({
  /** Mã tư liệu trong Media Library (kmc.media_assets.id) — bắt buộc khi chạy thật để kiểm quyền sử dụng. */
  asset_id: z.string().optional(),
  shot_id: z.string().optional(),
  /** Đường dẫn trong dự án sau khi worker tải về: assets/media/<sha>.<ext> */
  path: z.string().regex(/^assets\/media\/[\w.-]+$/),
  kind: z.enum(["video", "image"]),
  /** Giây bắt đầu trong tệp gốc (cắt cảnh) */
  start: z.number().min(0).default(0),
  motion: z.enum(MOTIONS).default("zoom_in"),
  /** Chỉnh màu theo HyperFrames data-color-grading (đã kiểm giới hạn) */
  grade: z.object({
    preset: z.enum(["neutral", "clean-studio", "warm-daylight", "deep-contrast", "soft-boost"]).default("clean-studio"),
    intensity: z.number().min(0).max(1).default(0.5),
    exposure: z.number().min(-0.5).max(0.5).default(0),
    contrast: z.number().min(-0.3).max(0.3).default(0),
  }).optional(),
  /** Vị trí khung khi cắt cover (0 = trái/trên, 50 = giữa, 100 = phải/dưới) — dùng khi đổi tỷ lệ 16:9 → 9:16 */
  focus_x: z.number().min(0).max(100).default(50),
  focus_y: z.number().min(0).max(100).default(50),
  /** Kích thước gốc (px) — để biết cắt cover mất bao nhiêu hình khi đổi tỷ lệ */
  src_w: z.number().int().positive().optional(),
  src_h: z.number().int().positive().optional(),
  /** cover = lấp đầy (cắt); blur = hình gốc giữ nguyên tỷ lệ trên nền mờ của chính nó (khi tỷ lệ gốc lệch xa khung) */
  fit: z.enum(["cover", "blur"]).default("cover"),
  /** AI nhìn ảnh báo có chữ/logo in sẵn lớn */
  burned_text: z.boolean().optional(),
});
export type MediaRef = z.infer<typeof MediaRefSchema>;

export const BeatSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,24}$/),
  /** Vai trò trong kịch bản (hook, product, spec, step, proof, cta...) — để QA và tối ưu sau đăng */
  role: z.string().max(24),
  scene: z.enum(SCENES),
  vars: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
  duration: z.number().min(1).max(30),
  media: MediaRefSchema.optional(),
  /** Cảnh quay thứ hai trong cùng cảnh (v2: cắt nhanh 1,5–2,5 s/cảnh quay). Bắt đầu tại cut_at (giây tính từ đầu cảnh). */
  media2: MediaRefSchema.optional(),
  cut_at: z.number().min(0.8).max(29).optional(),
  /** Lời thuyết minh của cảnh (đọc bằng TTS hoặc thu sẵn); để trống = không lời */
  voice: z.string().max(400).default(""),
  sfx: z.enum(SFX).optional(),
  /** Mã claim đã duyệt mà chữ/lời của cảnh dựa vào (bắt buộc nếu có số liệu kỹ thuật) */
  claim_codes: z.array(z.string()).default([]),
});
export type Beat = z.infer<typeof BeatSchema>;

export const WordSchema = z.object({ text: z.string(), start: z.number(), end: z.number() });
export type Word = z.infer<typeof WordSchema>;

export const StoryboardSchema = z.object({
  version: z.literal(1).default(1),
  template_id: z.string(),
  template_version: z.number().int(),
  title: z.string().max(120),
  aspect: AspectSchema,
  fps: z.union([z.literal(25), z.literal(30)]).default(30),
  beats: z.array(BeatSchema).min(1).max(20),
  /** Lời thuyết minh đã tổng hợp: một tệp cho cả video (worker tạo bằng FPT.AI TTS hoặc tệp thu sẵn) */
  voice: z.object({ path: z.string().regex(/^assets\/audio\/[\w.-]+$/), volume: z.number().min(0).max(2).default(1) }).optional(),
  /** Nhạc nền: từ Thư viện (asset_id) hoặc bài mặc định trong bộ dựng (bed = kmc-bed-N, CEO cung cấp 18/12). */
  music: z.object({ path: z.string().regex(/^assets\/audio\/[\w.-]+$/), asset_id: z.string().optional(), bed: z.string().regex(/^kmc-bed-\d$/).optional(), volume: z.number().min(0).max(1).default(0.18) }).optional(),
  /** Phụ đề theo từng từ (Whisper hoặc thời điểm TTS). Rỗng = không phụ đề */
  captions: z.array(WordSchema).default([]),
  logo: z.object({ path: z.string().regex(/^assets\/brand\/[\w.-]+$/) }).default({ path: "assets/brand/logo.png" }),
  /** Hotline Kavix (CEO 15/12/2026): hiện cố định dưới logo góc trên phải và ở cảnh kết. Hệ thống gán từ cài đặt, AI không sửa. */
  hotline: z.string().max(40).optional(),
  /** Biến thể A/B (A, B, C...) — cùng storyboard gốc, khác hook/CTA/nhịp */
  variant: z.string().regex(/^[A-Z]$/).default("A"),
});
export type Storyboard = z.infer<typeof StoryboardSchema>;

export const totalDuration = (sb: Pick<Storyboard, "beats">) => Math.round(sb.beats.reduce((s, b) => s + b.duration, 0) * 1000) / 1000;

/** Mọi cảnh quay một storyboard dùng (cảnh chính + cảnh cắt thứ hai) — để kiểm quyền, tải tệp, đếm lượt dùng. */
export const beatMedia = (b: Pick<Beat, "media" | "media2">): MediaRef[] => [b.media, b.media2].filter((m): m is MediaRef => !!m);
/** asset_id tư liệu của storyboard (cảnh quay + nhạc nền). */
export const storyboardAssetIds = (sb: Pick<Storyboard, "beats" | "music">): string[] =>
  [...new Set([...sb.beats.flatMap((b) => beatMedia(b).map((m) => m.asset_id)), sb.music?.asset_id].filter((x): x is string => !!x))];

/** Phần diện tích hình gốc còn lại khi cắt cover vào khung (1 = không mất gì). Không rõ kích thước gốc → 1. */
export function coverKeep(srcW: number | undefined, srcH: number | undefined, w: number, h: number): number {
  if (!srcW || !srcH) return 1;
  const a = srcW / srcH, f = w / h;
  return Math.min(a / f, f / a);
}
/** Dưới mức này cắt cover làm mất quá nhiều hình (16:9 → 9:16 chỉ còn 32%) → dựng kiểu nền mờ. */
export const MIN_COVER_KEEP = 0.6;

/** Số bài nhạc nền mặc định đóng trong worker (deploy/video/music/kmc-bed-1..N.mp3). */
export const KIT_BEDS = 5;
export const kitBed = (n: number) => { const b = `kmc-bed-${(((n % KIT_BEDS) + KIT_BEDS) % KIT_BEDS) + 1}`; return { path: `assets/audio/${b}.mp3`, bed: b }; };
