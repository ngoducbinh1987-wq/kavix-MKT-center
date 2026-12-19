/* KMC Video Worker — chạy trên VPS trong Docker (không chạy trên Vercel).
   Không có mật khẩu DB, không có khóa AI: chỉ VIDEO_WORKER_TOKEN để gọi API KMC; GOOGLE_TTS_API_KEY / AZURE_TTS_KEY / FPT_TTS_API_KEY (tùy chọn) cho giọng đọc.
   Vòng lặp: nhận việc → phân tích tư liệu (FFmpeg) hoặc render (HyperFrames) → đo → báo kết quả. Có lease/heartbeat, thử lại giới hạn,
   tiếp tục từ bước đã xong (cache theo spec_hash), dừng khi KMC bật dừng khẩn cấp. Tiến trình con chạy với môi trường tối thiểu. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { compileProject, loadKit } from "../compose";
import { StoryboardSchema, totalDuration, type Storyboard } from "../storyboard";
import { summarizeCheck, type RenderMetrics } from "../qa";
import { writeProject, runtimeFromEnv } from "./project";
import { blackAndFreeze, gradeFor, loudness, measure, normalizeAudio, probe, run, sceneCuts, segmentShots, shotQuality, thumbnail } from "./ff";
import { azureTts, fptTts, googleTts, monthlyBudget, placeClips, wordTimes } from "./tts";
import { startFileServer } from "./server";

const env = process.env;
const KMC = (env.KMC_URL ?? "").replace(/\/$/, "");
const TOKEN = env.VIDEO_WORKER_TOKEN ?? "";
const DATA = env.VIDEO_DATA_DIR ?? "/data";
const HF = env.HYPERFRAMES_BIN ?? "hyperframes";
const WORKER = env.WORKER_ID ?? `vps-${process.pid}`;
const TTS_KEY = env.FPT_TTS_API_KEY ?? "";
const AZ_KEY = env.AZURE_TTS_KEY ?? "", AZ_REGION = (env.AZURE_TTS_REGION ?? "").trim().toLowerCase();
const AZ_VOICE = env.AZURE_TTS_VOICE || "vi-VN-HoaiMyNeural";
const AZ_CAP = Number(env.AZURE_TTS_MONTHLY_CHAR_CAP ?? "400000"); // F0 cho 500.000/tháng; chừa biên an toàn
const G_KEY = env.GOOGLE_TTS_API_KEY ?? "", G_VOICE = env.GOOGLE_TTS_VOICE || "vi-VN-Chirp3-HD-Aoede";
const G_CAP = Number(env.GOOGLE_TTS_MONTHLY_CHAR_CAP ?? "500000"); // free 1 triệu/tháng, vượt là tính tiền → trần một nửa
type Speak = (text: string, out: string) => Promise<{ chars: number }>;
/** Chọn nhà cung cấp: Google Chirp 3 HD → Azure F0 → FPT (khóa cũ) → không lời. */
function speaker(): Speak | null {
  if (G_KEY) return (t, o) => googleTts(t, o, { key: G_KEY, voice: G_VOICE });
  if (AZ_KEY && AZ_REGION) return (t, o) => azureTts(t, o, { key: AZ_KEY, region: AZ_REGION, voice: AZ_VOICE });
  if (TTS_KEY) return (t, o) => fptTts(t, o, { apiKey: TTS_KEY });
  return null;
}
const TTS_VND_PER_KCHAR = Number(env.FPT_TTS_VND_PER_1000_CHARS ?? "0"); // gói free = 0; gói trả phí: 500.000 đ / 1,5 triệu ký tự ≈ 333
// Tiến trình con chỉ nhận biến không bí mật: tắt telemetry + đường dẫn trình duyệt (không chuyển token/khóa).
const PASS = ["PUPPETEER_EXECUTABLE_PATH", "CHROME_PATH", "CHROME_BIN", "PRODUCER_HEADLESS_SHELL_PATH", "XDG_CACHE_HOME"];
const HF_ENV: Record<string, string> = { HYPERFRAMES_NO_TELEMETRY: "1", DO_NOT_TRACK: "1", ...Object.fromEntries(PASS.filter((k) => env[k]).map((k) => [k, env[k]!])) };

export async function api<T = Record<string, unknown>>(action: string, body: unknown): Promise<T> {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(`${KMC}/api/video/worker/${action}`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
      if (r.status >= 500) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (!r.ok) throw Object.assign(new Error(`${action}: ${r.status} ${JSON.stringify(j).slice(0, 300)}`), { fatal: true });
      return j as T;
    } catch (e) {
      if ((e as { fatal?: boolean }).fatal || i === 3) throw e;
      await new Promise((res) => setTimeout(res, 2000 * 2 ** i));
    }
  }
  throw new Error("unreachable");
}

const sha256File = (f: string) => new Promise<string>((res, rej) => { const h = crypto.createHash("sha256"); fs.createReadStream(f).on("data", (d) => h.update(d)).on("end", () => res(h.digest("hex"))).on("error", rej); });
const media = (p: string) => path.join(DATA, p);

// ---------------------------------------------------------------- phân tích tư liệu
interface AnalyzeJob { job: { id: string }; asset: { id: string; kind: "video" | "image"; sha256: string; storage_path: string; tags: string[] }; analyzer_version: number }

export async function analyze(j: AnalyzeJob) {
  const file = media(j.asset.storage_path);
  if (!fs.existsSync(file)) throw Object.assign(new Error(`Không thấy tệp ${j.asset.storage_path} trên worker`), { retryable: false });
  if ((await sha256File(file)) !== j.asset.sha256) throw Object.assign(new Error("Tệp trên đĩa khác mã băm đã đăng ký"), { retryable: false });
  const isImage = j.asset.kind === "image";
  const pr = await probe(file);
  const segs = isImage ? [{ start: 0, end: 0 }] : segmentShots(pr.duration, await sceneCuts(file));
  const shots = [];
  const thumbs: { idx: number; jpeg_b64: string }[] = [];
  fs.mkdirSync(path.join(DATA, "thumbs"), { recursive: true });
  for (const [idx, s] of segs.slice(0, 120).entries()) {
    const m = await measure(file, s.start, s.end, isImage);
    const q = shotQuality(m, pr.width, pr.height, isImage);
    const thumbRel = `thumbs/${j.asset.sha256.slice(0, 32)}-${idx}.jpg`;
    await thumbnail(file, isImage ? 0 : (s.start + s.end) / 2, path.join(DATA, thumbRel), isImage);
    shots.push({ idx, t_start: s.start, t_end: s.end, thumb_path: thumbRel, tags: [], metrics: { ...m, grade: gradeFor(m), problems: q.problems }, quality: q.score, usable: q.score >= 40 && (isImage || s.end - s.start >= 1.5) });
  }
  // Ảnh đại diện cho AI gắn thẻ (chỉ dùng khi CEO bật): tối đa 8 cảnh rải đều, 320 px.
  const pick = shots.filter((s) => s.usable).filter((_, i, a) => a.length <= 8 || i % Math.ceil(a.length / 8) === 0).slice(0, 8);
  for (const s of pick) {
    const small = path.join(DATA, "thumbs", `${j.asset.sha256.slice(0, 32)}-${s.idx}.s.jpg`);
    await run("ffmpeg", ["-y", "-i", path.join(DATA, s.thumb_path), "-vf", "scale=320:-2", "-q:v", "6", small], { timeoutMs: 30_000 });
    if (fs.existsSync(small) && fs.statSync(small).size < 60_000) thumbs.push({ idx: s.idx, jpeg_b64: fs.readFileSync(small).toString("base64") });
  }
  return api("analysis", { job_id: j.job.id, analyzer_version: j.analyzer_version, probe: pr, shots, thumbs });
}

// ---------------------------------------------------------------- render
interface RenderJob { job: { id: string; quality: "draft" | "standard" | "high"; spec_hash: string; storyboard: unknown; progress: Record<string, unknown> }; media: { asset_id: string; storage_path: string; project_path: string }[] }

/** Lời đọc: TTS từng cảnh → một track; phụ đề theo thời điểm từ. Không có khóa → không lời. */
async function voiceOver(sb: Storyboard, dir: string): Promise<{ sb: Storyboard; chars: number }> {
  const beats = sb.beats.filter((b) => b.voice.trim());
  const speak = speaker();
  if (!speak || !beats.length) return { sb, chars: 0 };
  const need = beats.reduce((n, b) => n + b.voice.trim().length, 0);
  const budget = monthlyBudget(path.join(DATA, "tts-usage.json"), G_KEY ? G_CAP : AZ_KEY ? AZ_CAP : Infinity);
  if (!budget.canSpend(need)) throw new Error(`Đã dùng ${budget.used()} ký tự giọng đọc tháng này, chạm trần ${G_KEY ? G_CAP : AZ_CAP} — dựng video không lời`);
  const clips: { file: string; at: number }[] = [];
  const words: { text: string; start: number; end: number }[] = [];
  let at = 0, chars = 0;
  fs.mkdirSync(path.join(dir, "tts"), { recursive: true });
  for (const b of sb.beats) {
    if (b.voice.trim()) {
      const f = path.join(dir, "tts", `${b.id}.mp3`);
      const c = (await speak(b.voice.trim(), f)).chars;
      chars += c; budget.add(c);
      const d = (await probe(f)).duration;
      const start = at + 0.25;
      clips.push({ file: f, at: start });
      words.push(...wordTimes(b.voice, start, Math.min(d, b.duration - 0.3)));
    }
    at += b.duration;
  }
  fs.mkdirSync(path.join(dir, "assets", "audio"), { recursive: true });
  await placeClips(clips, totalDuration(sb), path.join(dir, "assets", "audio", "voice.mp3"));
  return { sb: { ...sb, voice: { path: "assets/audio/voice.mp3", volume: 1 }, captions: words }, chars };
}

/** 6 khung hình (360 px) cho bước duyệt sáng tạo: 2 khung trong 3 giây đầu (hook) + 4 khung rải đều phần còn lại. */
export async function reviewFrames(file: string, dur: number, dir: string): Promise<{ at: number; jpeg_b64: string }[]> {
  if (!(dur > 1)) return [];
  const rest = Math.max(0.5, dur - 3);
  const ats = [0.6, Math.min(2.2, dur * 0.3), ...[1, 2, 3, 4].map((k) => Math.min(dur - 0.3, 3 + (rest * k) / 5))].map((x) => Math.round(x * 10) / 10);
  const out: { at: number; jpeg_b64: string }[] = [];
  fs.mkdirSync(dir, { recursive: true });
  for (const [i, at] of ats.entries()) {
    const f = path.join(dir, `review-${i}.jpg`);
    const r = await run("ffmpeg", ["-hide_banner", "-y", "-ss", String(at), "-i", file, "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "6", f], { timeoutMs: 60_000 });
    if (r.code === 0 && fs.existsSync(f) && fs.statSync(f).size < 60_000) out.push({ at, jpeg_b64: fs.readFileSync(f).toString("base64") });
  }
  return out;
}

export async function render(j: RenderJob, heartbeat: (p: Record<string, unknown>) => Promise<boolean>) {
  const t0 = Date.now();
  let sb = StoryboardSchema.parse(j.job.storyboard);
  const outRel = `renders/${j.job.spec_hash.slice(0, 32)}-${j.job.quality}.mp4`;
  const outFile = path.join(DATA, outRel);
  const dir = path.join(DATA, "work", j.job.id);
  fs.mkdirSync(dir, { recursive: true });
  let voice: RenderMetrics["voice"];
  let chars = 0, check: RenderMetrics["check"] = { errors: 0, warnings: 0, safeZone: 0, textFloor: 0, contrast: 0 };
  const checkFile = path.join(DATA, "renders", `${j.job.spec_hash.slice(0, 32)}.check.json`);
  fs.mkdirSync(path.join(DATA, "renders"), { recursive: true });
  if (!fs.existsSync(outFile)) {                                     // cache: cùng spec_hash đã render → dùng lại
    // Giọng đọc lỗi (hết hạn mức miễn phí, sai khóa, chạm trần tháng) → vẫn dựng video không lời, không chặn, không phát sinh tiền.
    try { const v = await voiceOver(sb, dir); sb = v.sb; chars = v.chars; voice = sb.voice ? { ok: true, chars, words: sb.captions.length } : { ok: false, chars: 0, words: 0, note: speaker() ? "kịch bản không có lời" : "chưa cài khóa giọng đọc" }; }
    catch (e) { const note = String((e as Error).message).slice(0, 200); voice = { ok: false, chars: 0, words: 0, note }; await heartbeat({ step: "voice_skipped", reason: note }); }
    fs.writeFileSync(path.join(DATA, "renders", `${j.job.spec_hash.slice(0, 32)}.voice.json`), JSON.stringify(voice));
    await heartbeat({ step: "compose" });
    const cp = compileProject(sb, loadKit(env.VIDEO_KIT_DIR));
    const byPath = new Map(j.media.map((m) => [m.project_path, media(m.storage_path)]));
    const rt = runtimeFromEnv();
    await writeProject(dir, cp, rt, async (rel) => {
      if (rel === "assets/brand/logo.png") return path.join(env.VIDEO_RUNTIME_DIR ?? "/opt/kmc-video/runtime", "brand", "logo.png");
      if (rel.startsWith("assets/audio/") && fs.existsSync(path.join(dir, rel))) return path.join(dir, rel);
      const f = byPath.get(rel);
      if (!f || !fs.existsSync(f)) throw Object.assign(new Error(`Thiếu tư liệu ${rel}`), { retryable: false });
      return f;
    });
    // Không cho tài nguyên ngoài (Creative Mode): mọi src/href phải là đường dẫn trong dự án.
    for (const [rel, txt] of Object.entries(cp.files)) if (/\b(src|href)\s*=\s*["']?(https?:)?\/\//i.test(txt) || /url\(\s*["']?https?:/i.test(txt)) throw Object.assign(new Error(`Tệp ${rel} gọi tài nguyên ngoài`), { retryable: false });
    const chk = await run(HF, ["check", "--json"], { cwd: dir, env: HF_ENV, timeoutMs: 180_000 });
    let firstError = "";
    try {
      const rep = JSON.parse(chk.stdout.slice(chk.stdout.indexOf("{"))) as Record<string, { findings?: { severity?: string; code?: string; selector?: string; time?: number }[] }>;
      check = summarizeCheck(rep);
      const f = Object.values(rep).flatMap((s) => (s && Array.isArray(s.findings) ? s.findings : [])).find((x) => x.severity === "error");
      if (f) firstError = ` (${f.code ?? "?"} ${f.selector ?? ""}${typeof f.time === "number" ? ` lúc ${f.time.toFixed(1)} s` : ""})`;
    } catch { check = { ...check, errors: 1 }; firstError = " (không đọc được báo cáo check)"; }
    if (check.errors) throw Object.assign(new Error(`HyperFrames check: ${check.errors} lỗi${firstError}`.slice(0, 280)), { retryable: false });
    fs.writeFileSync(checkFile, JSON.stringify(check));
    if (!(await heartbeat({ step: "render", check }))) throw Object.assign(new Error("Dừng theo lệnh KMC"), { retryable: false });
    const raw = path.join(dir, "raw.mp4");
    const r = await run(HF, ["render", "--output", raw, "--quality", j.job.quality, "--fps", String(sb.fps)], { cwd: dir, env: HF_ENV, timeoutMs: 20 * 60_000 });
    if (r.code !== 0 || !fs.existsSync(raw)) throw new Error(`render lỗi: ${(r.stderr || r.stdout).slice(-400)}`);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    if ((await probe(raw)).hasAudio) await normalizeAudio(raw, outFile + ".tmp.mp4"); else fs.copyFileSync(raw, outFile + ".tmp.mp4");
    fs.renameSync(outFile + ".tmp.mp4", outFile);
    await thumbnail(outFile, Math.min(2, totalDuration(sb) / 2), outFile.replace(/\.mp4$/, ".jpg"), false);
  } else if (fs.existsSync(checkFile)) {
    check = JSON.parse(fs.readFileSync(checkFile, "utf8"));
    const vf = path.join(DATA, "renders", `${j.job.spec_hash.slice(0, 32)}.voice.json`);
    if (fs.existsSync(vf)) voice = JSON.parse(fs.readFileSync(vf, "utf8"));
  }
  const frames = await reviewFrames(outFile, totalDuration(sb), dir).catch(() => []);
  await heartbeat({ step: "measure" });
  const pr = await probe(outFile);
  const metrics: RenderMetrics = {
    probe: { width: pr.width, height: pr.height, fps: pr.fps, duration: pr.duration, vcodec: pr.vcodec, acodec: pr.acodec, bytes: pr.bytes },
    loudness: pr.hasAudio ? await loudness(outFile) : null, ...(await blackAndFreeze(outFile)), check, render_ms: Date.now() - t0, ...(voice ? { voice } : {}),
  };
  fs.rmSync(dir, { recursive: true, force: true });
  return api("complete", { frames, job_id: j.job.id, output_path: outRel, output_sha256: await sha256File(outFile), output_bytes: pr.bytes, thumb_path: outRel.replace(/\.mp4$/, ".jpg"),
    cost_vnd: Math.round((chars / 1000) * TTS_VND_PER_KCHAR), metrics });
}

// ---------------------------------------------------------------- vòng lặp
export async function tick(): Promise<boolean> {
  const got = await api<{ job: null | { id: string; kind: string } } & Record<string, unknown>>("claim", { worker: WORKER, kinds: ["analyze", "render"] });
  if (!got.job) return false;
  const id = got.job.id;
  const hb = async (progress: Record<string, unknown>) => (await api<{ ok: boolean }>("heartbeat", { job_id: id, progress }).catch(() => ({ ok: true }))).ok;
  const timer = setInterval(() => void hb({}), 120_000);
  try {
    if (got.job.kind === "analyze") await analyze(got as unknown as AnalyzeJob); else await render(got as unknown as RenderJob, hb);
  } catch (e) {
    const retryable = (e as { retryable?: boolean }).retryable !== false;
    console.error(`[worker] ${got.job.kind} ${id} lỗi:`, String(e).slice(0, 500));
    await api("fail", { job_id: id, error: String((e as Error).message ?? e).slice(0, 1900), retryable }).catch(() => {});
  } finally { clearInterval(timer); }
  return true;
}

export async function main() {
  if (!KMC || TOKEN.length < 32) throw new Error("Thiếu KMC_URL hoặc VIDEO_WORKER_TOKEN (≥ 32 ký tự)");
  startFileServer({ dataDir: DATA, secret: TOKEN, port: Number(env.PORT ?? 8787), onAsset: (a) => api("asset", a) });
  let stop = false;
  process.on("SIGTERM", () => { stop = true; });
  while (!stop) {
    const busy = await tick().catch((e) => { console.error("[worker]", String(e).slice(0, 300)); return false; });
    if (!busy) await new Promise((r) => setTimeout(r, 15_000));
  }
}

if (process.argv[1]?.endsWith("main.ts") || process.argv[1]?.endsWith("main.js")) void main();
