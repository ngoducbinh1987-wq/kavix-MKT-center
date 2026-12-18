/* Bộ tiêu chí nghiệm thu video (100 điểm). Đo bằng số liệu thật từ FFmpeg/ffprobe và `hyperframes check` trên worker,
   cộng kiểm tra nội dung (số liệu chỉ từ claim đã duyệt) và quyền tư liệu. Một lỗi "chặn" → trượt, dù tổng điểm cao. */
import { ASPECTS, MIN_COVER_KEEP, coverKeep, totalDuration, type Storyboard } from "./storyboard";
import type { VideoTemplate } from "./templates";

export interface RenderMetrics {
  probe: { width: number; height: number; fps: number; duration: number; vcodec: string; acodec: string | null; bytes: number };
  /** EBU R128 (ffmpeg ebur128): integrated LUFS, true peak dBTP. null = không có tiếng */
  loudness: { i: number; tp: number } | null;
  black: { start: number; end: number }[];
  freeze: { start: number; end: number }[];
  check: { errors: number; warnings: number; safeZone: number; textFloor: number; contrast: number };
  render_ms: number;
  /** Giọng đọc worker thực sự lồng (storyboard trong KMC không chứa giọng — worker thêm lúc dựng). */
  voice?: { ok: boolean; chars: number; words: number; note?: string };
}

export interface QaContext {
  template: VideoTemplate;
  /** Số trong chữ/lời không có trong claim đã duyệt (numbersNotInFacts) */
  unverifiedNumbers: string[];
  /** Lỗi QA nội dung (từ tuyệt đối, tiêu chuẩn không có claim…) của bản kịch bản */
  contentFails: string[];
  /** Tư liệu dùng trong video không có quyền (rights ∉ owned/licensed hoặc chưa duyệt) */
  rightsProblems: string[];
  /** Cảnh có needs_claims nhưng không gắn claim */
  missingClaims: string[];
  realShots: number;
}

export interface QaItem { key: string; label: string; max: number; got: number; note?: string; blocking?: boolean }
export interface QaResult { score: number; pass: boolean; items: QaItem[]; blockers: string[] }

const within = (v: number, lo: number, hi: number) => v >= lo && v <= hi;

export function scoreVideo(sb: Storyboard, m: RenderMetrics, ctx: QaContext, minScore = 90): QaResult {
  const items: QaItem[] = [];
  const add = (key: string, label: string, max: number, got: number, note?: string, blocking = false) => items.push({ key, label, max, got: Math.max(0, Math.min(max, Math.round(got * 10) / 10)), note, blocking });
  const want = ASPECTS[sb.aspect];
  const dur = totalDuration(sb);
  const hasVoice = !!sb.voice || !!m.voice?.ok;

  // 1. Hình ảnh kỹ thuật (25)
  const resOk = m.probe.width === want.width && m.probe.height === want.height;
  add("resolution", `Độ phân giải ${want.width}×${want.height} (Full HD)`, 10, resOk ? 10 : 0, `${m.probe.width}×${m.probe.height}`, !resOk);
  add("fps", "Khung hình/giây 25 hoặc 30", 4, within(m.probe.fps, 24.9, 30.1) ? 4 : 0, String(m.probe.fps));
  add("codec", "H.264 + AAC (đăng được Meta/TikTok/YouTube)", 3, (m.probe.vcodec === "h264" ? 2 : 0) + (m.probe.acodec === "aac" || !m.probe.acodec ? 1 : 0), `${m.probe.vcodec}/${m.probe.acodec ?? "-"}`);
  const blackLong = m.black.filter((b) => b.end - b.start > 0.5 && b.start > 0.1).length;
  add("black", "Không có đoạn đen ngoài ý muốn > 0,5 s", 4, blackLong ? 0 : 4, blackLong ? `${blackLong} đoạn` : undefined);
  const freezeLong = m.freeze.filter((f) => f.end - f.start > 1.5).length;
  add("freeze", "Không đứng hình > 1,5 s trên cảnh video", 4, sb.beats.some((b) => b.media?.kind === "video") ? (freezeLong ? 1 : 4) : 4, freezeLong ? `${freezeLong} đoạn` : undefined);

  // 2. Âm thanh (15)
  if (m.loudness) {
    add("loudness", "Độ to −16 ± 2 LUFS (chuẩn mạng xã hội)", 8, within(m.loudness.i, -18, -14) ? 8 : within(m.loudness.i, -21, -11) ? 4 : 1, `${m.loudness.i.toFixed(1)} LUFS`);
    add("peak", "Đỉnh thật ≤ −1 dBTP (không vỡ tiếng)", 4, m.loudness.tp <= -1 ? 4 : m.loudness.tp <= 0 ? 2 : 0, `${m.loudness.tp.toFixed(1)} dBTP`);
    // CEO 18/12: bắt buộc có nhạc nền.
    add("voice", "Có nhạc nền (và lời thuyết minh nếu có)", 3, sb.music ? (hasVoice ? 3 : 2) : 0, !sb.music ? "thiếu nhạc nền" : m.voice && !m.voice.ok ? `không lời: ${m.voice.note ?? "giọng đọc lỗi"}` : undefined, !sb.music);
  } else {
    add("loudness", "Độ to −16 ± 2 LUFS (chuẩn mạng xã hội)", 8, 0, "không có tiếng");
    add("peak", "Đỉnh thật ≤ −1 dBTP", 4, 4);
    add("voice", "Có nhạc nền (và lời thuyết minh nếu có)", 3, 0, "video câm", true);
  }

  // 3. Phụ đề (10)
  if (hasVoice) {
    const words = sb.captions.length || (m.voice?.words ?? 0);
    const covered = sb.captions.length ? Math.min(1, (sb.captions[words - 1].end - sb.captions[0].start) / Math.max(1, dur * 0.6)) : words ? 1 : 0;
    add("captions", "Phụ đề tiếng Việt khớp lời đọc", 10, words ? 6 + 4 * covered : 0, words ? `${words} từ` : "thiếu phụ đề");
  } else {
    // Không lời: chữ trên hình đóng vai phụ đề (xem cả khi tắt tiếng).
    const textBeats = sb.beats.filter((b) => b.scene !== "none").length / sb.beats.length;
    add("captions", "Xem được khi tắt tiếng (chữ trên hình)", 10, 10 * textBeats);
  }

  // 4. Bố cục & nhận diện (20)
  // CEO 18/12: hình không được cắt mất phần lớn (clip ngang trong khung dọc) và không dùng cảnh có chữ in sẵn. Vi phạm = chặn.
  const frame = ASPECTS[sb.aspect];
  const bad: string[] = [];
  for (const b of sb.beats) for (const mr of [b.media, b.media2]) {
    if (!mr) continue;
    if (mr.burned_text) bad.push(`${b.id}: cảnh có chữ in sẵn`);
    else if (mr.fit !== "blur" && coverKeep(mr.src_w, mr.src_h, frame.width, frame.height) < MIN_COVER_KEEP) bad.push(`${b.id}: cắt mất ${Math.round((1 - coverKeep(mr.src_w, mr.src_h, frame.width, frame.height)) * 100)}% hình`);
  }
  add("framing", "Khung hình đúng tỷ lệ, không cắt mất hình, không chữ in sẵn", 2, bad.length ? 0 : 2, bad.join("; ") || undefined, bad.length > 0);
  add("hf_check", "HyperFrames check: 0 lỗi", 6, m.check.errors ? 0 : 6, `${m.check.errors} lỗi, ${m.check.warnings} cảnh báo`, m.check.errors > 0);
  add("safe_zone", "Chữ trong vùng an toàn nền tảng", 4, Math.max(0, 4 - m.check.safeZone));
  add("text_floor", "Cỡ chữ đọc được trên điện thoại", 3, Math.max(0, 3 - m.check.textFloor - m.check.contrast));
  // CEO 15/12/2026: logo góc trên phải + hotline suốt video + cảnh kết có số điện thoại. Thiếu = chặn.
  const cta = sb.beats.find((b) => b.scene === "cta");
  const brandOk = !!sb.hotline && !!cta && String(cta.vars.contact ?? "").includes(sb.hotline);
  add("brand", "Logo KAVIX góc trên phải + hotline suốt video + số điện thoại ở cảnh kết", 5, brandOk ? 5 : 0, brandOk ? undefined : "thiếu hotline/cảnh kết", !brandOk);

  // 5. Nội dung & độ chính xác (20)
  const factsOk = ctx.unverifiedNumbers.length === 0;
  add("facts", "Số liệu chỉ từ claim/MES đã duyệt", 10, factsOk ? 10 : 0, factsOk ? undefined : `Số chưa xác minh: ${ctx.unverifiedNumbers.join(", ")}`, !factsOk);
  add("content_rules", "Không từ tuyệt đối, tiêu chuẩn phải có claim", 4, ctx.contentFails.length ? 0 : 4, ctx.contentFails.join("; ") || undefined, ctx.contentFails.length > 0);
  add("claims", "Cảnh thông số/thử nghiệm gắn claim", 3, ctx.missingClaims.length ? 0 : 3, ctx.missingClaims.join(", ") || undefined, ctx.missingClaims.length > 0);
  const [lo, hi] = ctx.template.target_sec;
  add("length", `Thời lượng ${lo}–${hi} s`, 3, within(dur, lo, hi) ? 3 : within(dur, lo * 0.8, hi * 1.2) ? 1.5 : 0, `${dur} s`);

  // 6. Tư liệu & quyền (10)
  const rightsOk = ctx.rightsProblems.length === 0;
  add("rights", "Tư liệu, nhạc, giọng đọc có quyền sử dụng", 6, rightsOk ? 6 : 0, ctx.rightsProblems.join("; ") || undefined, !rightsOk);
  // Cảnh không có hình thật (nền trơn) làm video "trống": tính tỷ lệ cảnh nội dung có cảnh quay (trừ CTA).
  const content = sb.beats.filter((b) => b.scene !== "cta");
  const covered = content.length ? content.filter((b) => b.media).length / content.length : 1;
  // CEO 18/12: cảnh nền tối (không hình) = chặn.
  const empty = content.filter((b) => !b.media).map((b) => b.id);
  add("real_shots", `Ít nhất ${ctx.template.min_real_shots} cảnh quay thật, mọi cảnh nội dung có hình`, 4,
    4 * Math.min(1, ctx.realShots / ctx.template.min_real_shots) * covered, empty.length ? `Cảnh nền tối (không hình): ${empty.join(", ")}` : `${ctx.realShots} cảnh thật, 100% cảnh có hình`, empty.length > 0);

  const score = Math.round(items.reduce((s, i) => s + i.got, 0));
  const blockers = items.filter((i) => i.blocking).map((i) => `${i.label}${i.note ? `: ${i.note}` : ""}`);
  return { score, pass: score >= minScore && blockers.length === 0, items, blockers };
}

/** Đọc kết quả `hyperframes check --json` thành số đếm cần cho chấm điểm. */
export function summarizeCheck(j: Record<string, unknown>): RenderMetrics["check"] {
  const sec = (k: string) => (j[k] ?? {}) as { errorCount?: number; warningCount?: number; findings?: { code?: string; severity?: string }[] };
  const all = ["lint", "runtime", "layout", "contrast", "craft", "audio", "motion"].map(sec);
  const findings = all.flatMap((s) => s.findings ?? []);
  return {
    errors: all.reduce((n, s) => n + (s.errorCount ?? 0), 0),
    warnings: all.reduce((n, s) => n + (s.warningCount ?? 0), 0),
    safeZone: findings.filter((f) => f.code === "outside_safe_zone").length,
    textFloor: findings.filter((f) => f.code === "text_below_floor").length,
    contrast: findings.filter((f) => /contrast/.test(f.code ?? "") && f.severity !== "info").length,
  };
}
