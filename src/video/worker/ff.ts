/* FFmpeg/ffprobe cho Video Worker: đo tư liệu và video đã render. Không gọi AI, không mạng. */
import { spawn } from "node:child_process";

export interface RunResult { code: number; stdout: string; stderr: string; ms: number }

/** Chạy lệnh con với môi trường tối thiểu (không chuyển token/biến bí mật xuống tiến trình con), có giới hạn thời gian. */
export function run(cmd: string, args: string[], opts: { cwd?: string; timeoutMs?: number; env?: Record<string, string> } = {}): Promise<RunResult> {
  const started = Date.now();
  const env: Record<string, string> = { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", HOME: process.env.HOME ?? "/tmp", LANG: "C.UTF-8", ...opts.env };
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: opts.cwd, env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d: Buffer) => { if (stdout.length < 20_000_000) stdout += d; });
    p.stderr.on("data", (d: Buffer) => { if (stderr.length < 2_000_000) stderr += d; });
    const t = setTimeout(() => p.kill("SIGKILL"), opts.timeoutMs ?? 10 * 60_000);
    p.on("close", (code) => { clearTimeout(t); resolve({ code: code ?? -1, stdout, stderr, ms: Date.now() - started }); });
    p.on("error", (e) => { clearTimeout(t); resolve({ code: -1, stdout, stderr: String(e), ms: Date.now() - started }); });
  });
}

export interface Probe { duration: number; width: number; height: number; fps: number; vcodec: string; acodec: string | null; bytes: number; hasAudio: boolean }

export async function probe(file: string): Promise<Probe> {
  const r = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration,size:stream=codec_type,codec_name,width,height,avg_frame_rate", "-of", "json", file], { timeoutMs: 60_000 });
  if (r.code !== 0) throw new Error(`ffprobe lỗi: ${r.stderr.slice(0, 300)}`);
  const j = JSON.parse(r.stdout) as { format: { duration?: string; size?: string }; streams: { codec_type: string; codec_name: string; width?: number; height?: number; avg_frame_rate?: string }[] };
  const v = j.streams.find((s) => s.codec_type === "video");
  const a = j.streams.find((s) => s.codec_type === "audio");
  const [n, d] = (v?.avg_frame_rate ?? "0/1").split("/").map(Number);
  return {
    duration: Number(j.format.duration ?? 0), width: v?.width ?? 0, height: v?.height ?? 0, fps: d ? Math.round((n / d) * 1000) / 1000 : 0,
    vcodec: v?.codec_name ?? "", acodec: a?.codec_name ?? null, bytes: Number(j.format.size ?? 0), hasAudio: !!a,
  };
}

/** Điểm cắt cảnh (scene change) — giây. */
export async function sceneCuts(file: string, threshold = 0.32): Promise<number[]> {
  const r = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-an", "-vf", `scale=320:-2,select='gt(scene,${threshold})',showinfo`, "-f", "null", "-"], { timeoutMs: 10 * 60_000 });
  return [...r.stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1])).filter((x) => Number.isFinite(x));
}

/** Chia tư liệu thành cảnh quay: theo điểm cắt, bỏ đoạn < 1,2 s, chia đoạn dài thành khúc ≤ 8 s. */
export function segmentShots(duration: number, cuts: number[], minLen = 1.2, maxLen = 8): { start: number; end: number }[] {
  const bounds = [0, ...cuts.filter((c) => c > 0 && c < duration).sort((a, b) => a - b), duration];
  const out: { start: number; end: number }[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const s = bounds[i], e = bounds[i + 1];
    if (e - s < minLen) continue;
    const parts = Math.ceil((e - s) / maxLen);
    const step = (e - s) / parts;
    for (let k = 0; k < parts; k++) out.push({ start: r3(s + k * step), end: r3(s + (k + 1) * step) });
  }
  if (!out.length && duration > 0) out.push({ start: 0, end: r3(duration) });
  return out;
}
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Số đo một đoạn: độ sáng (YAVG 0–255), tương phản (YMAX−YMIN), độ nhòe (blurdetect 0–?), chuyển động (YDIF trung bình). */
export interface ShotMetrics { brightness: number; contrast: number; blur: number; motion: number; saturation: number }

export async function measure(file: string, start: number, end: number, isImage: boolean): Promise<ShotMetrics> {
  const dur = Math.max(0.5, Math.min(3, end - start));
  const ss = isImage ? [] : ["-ss", String(start + Math.max(0, (end - start - dur) / 2))];
  const r = await run("ffmpeg", ["-hide_banner", "-nostats", ...ss, "-i", file, ...(isImage ? [] : ["-t", String(dur)]), "-an",
    "-vf", "scale=640:-2,signalstats,blurdetect,metadata=print:file=-", "-f", "null", "-"], { timeoutMs: 120_000 });
  const vals = (key: string) => [...r.stdout.matchAll(new RegExp(`${key}=([\\d.]+)`, "g"))].map((m) => Number(m[1]));
  const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  const ymax = avg(vals("lavfi.signalstats.YMAX")), ymin = avg(vals("lavfi.signalstats.YMIN"));
  return {
    brightness: Math.round(avg(vals("lavfi.signalstats.YAVG"))),
    contrast: Math.round(ymax - ymin),
    blur: Math.round(avg(vals("lavfi.blur")) * 100) / 100,
    motion: Math.round(avg(vals("lavfi.signalstats.YDIF").slice(1)) * 100) / 100,
    saturation: Math.round(avg(vals("lavfi.signalstats.SATAVG"))),
  };
}

/** Điểm chất lượng 0–100 của một cảnh quay, chỉ từ số đo (không AI). */
export function shotQuality(m: ShotMetrics, width: number, height: number, isImage: boolean): { score: number; problems: string[] } {
  const problems: string[] = [];
  let s = 100;
  const shortSide = Math.min(width, height);
  if (shortSide < 720) { s -= 35; problems.push(`độ phân giải thấp (${width}×${height})`); } else if (shortSide < 1080) { s -= 10; problems.push("dưới Full HD"); }
  if (m.brightness < 45) { s -= 25; problems.push("quá tối"); } else if (m.brightness < 70) { s -= 8; problems.push("hơi tối"); }
  if (m.brightness > 215) { s -= 20; problems.push("cháy sáng"); }
  if (m.contrast < 90) { s -= 10; problems.push("hình bệt, thiếu tương phản"); }
  if (m.blur > 9) { s -= 25; problems.push("mờ/nhòe"); } else if (m.blur > 6) { s -= 10; problems.push("hơi nhòe"); }
  if (!isImage && m.motion > 22) { s -= 15; problems.push("rung/chuyển động mạnh"); }
  return { score: Math.max(0, Math.min(100, s)), problems };
}

/** Chỉnh sáng nhẹ có giới hạn cho HyperFrames data-color-grading (exposure −0,5..0,5). */
export function gradeFor(m: ShotMetrics): { exposure: number; contrast: number } {
  const exposure = m.brightness < 100 ? Math.min(0.35, (110 - m.brightness) / 220) : m.brightness > 180 ? -Math.min(0.3, (m.brightness - 170) / 250) : 0;
  const contrast = m.contrast < 140 ? 0.08 : 0;
  return { exposure: Math.round(exposure * 100) / 100, contrast };
}

export async function thumbnail(file: string, at: number, out: string, isImage: boolean): Promise<void> {
  const r = await run("ffmpeg", ["-hide_banner", "-y", ...(isImage ? [] : ["-ss", String(at)]), "-i", file, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", out], { timeoutMs: 60_000 });
  if (r.code !== 0) throw new Error(`Không tạo được ảnh thu nhỏ: ${r.stderr.slice(-300)}`);
}

export async function loudness(file: string): Promise<{ i: number; tp: number } | null> {
  const r = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"], { timeoutMs: 5 * 60_000 });
  if (/does not contain any stream|matches no streams/i.test(r.stderr)) return null;
  const summary = r.stderr.slice(r.stderr.lastIndexOf("Summary:"));
  const i = summary.match(/I:\s+(-?[\d.]+|-inf) LUFS/);
  const tp = summary.match(/Peak:\s+(-?[\d.]+|-inf) dBFS/);
  if (!i) return null;
  const iv = i[1] === "-inf" ? -Infinity : Number(i[1]);
  if (!Number.isFinite(iv) || iv < -70) return null;
  return { i: iv, tp: tp ? (tp[1] === "-inf" ? -99 : Number(tp[1])) : 0 };
}

export async function blackAndFreeze(file: string): Promise<{ black: { start: number; end: number }[]; freeze: { start: number; end: number }[] }> {
  const r = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-an", "-vf", "scale=480:-2,blackdetect=d=0.3:pix_th=0.08,freezedetect=n=0.003:d=1", "-f", "null", "-"], { timeoutMs: 10 * 60_000 });
  const black = [...r.stderr.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((m) => ({ start: Number(m[1]), end: Number(m[2]) }));
  const fs = [...r.stderr.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const fe = [...r.stderr.matchAll(/freeze_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  return { black, freeze: fs.map((s, k) => ({ start: s, end: fe[k] ?? s })) };
}

/** Chuẩn hóa độ to lời đọc/nhạc về −16 LUFS, đỉnh −1,5 dBTP (loudnorm 1 lượt). */
export async function normalizeAudio(input: string, output: string): Promise<void> {
  const r = await run("ffmpeg", ["-hide_banner", "-y", "-i", input, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000", "-ac", "2", output], { timeoutMs: 5 * 60_000 });
  if (r.code !== 0) throw new Error(`Không chuẩn hóa được âm thanh: ${r.stderr.slice(-300)}`);
}
