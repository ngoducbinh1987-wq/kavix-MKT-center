/* Giọng đọc tiếng Việt: FPT.AI TTS v5 (API chính thức, khóa FPT_TTS_API_KEY chỉ nằm trên VPS).
   Fail closed: không có khóa / cài đặt tts = 'off' → video không lời (chữ trên hình thay phụ đề).
   Chi phí theo ký tự: gói free 100.000 ký tự/tháng; worker đếm ký tự từng video và báo về KMC. */
import fs from "node:fs";
import { run } from "./ff";

export interface TtsOptions { apiKey: string; voice?: string; speed?: string; pricePerKChar?: number }

async function fetchRetry(url: string, init: RequestInit, tries = 3): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      if (r.status < 500) return r;
      last = new Error(`HTTP ${r.status}`);
    } catch (e) { last = e; }
    await new Promise((res) => setTimeout(res, 1000 * 2 ** i));
  }
  throw last;
}

/** Một câu → tệp mp3. FPT trả link tải; tệp có sau vài giây nên thử lại có giới hạn. */
export async function fptTts(text: string, out: string, o: TtsOptions): Promise<{ chars: number }> {
  const r = await fetchRetry("https://api.fpt.ai/hmi/tts/v5", { method: "POST", headers: { api_key: o.apiKey, voice: o.voice ?? "banmai", speed: o.speed ?? "0", format: "mp3" }, body: text });
  const j = (await r.json().catch(() => ({}))) as { error?: number; async?: string; message?: string };
  if (j.error !== 0 || !j.async) throw new Error(`FPT TTS lỗi: ${j.message ?? r.status}`);
  for (let i = 0; i < 20; i++) {
    await new Promise((res) => setTimeout(res, 1500));
    const a = await fetch(j.async, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (a?.ok) {
      const buf = Buffer.from(await a.arrayBuffer());
      if (buf.length > 1000) { fs.writeFileSync(out, buf); return { chars: text.length }; }
    }
  }
  throw new Error("FPT TTS: hết thời gian chờ tệp âm thanh");
}

/** Ghép lời từng cảnh vào đúng thời điểm cảnh bắt đầu → một track giọng đọc. */
export async function placeClips(clips: { file: string; at: number }[], total: number, out: string): Promise<void> {
  const args = ["-y"];
  clips.forEach((c) => args.push("-i", c.file));
  const parts = clips.map((c, i) => `[${i}:a]aresample=48000,adelay=${Math.round(c.at * 1000)}|${Math.round(c.at * 1000)}[a${i}]`);
  const mix = `${clips.map((_, i) => `[a${i}]`).join("")}amix=inputs=${clips.length}:normalize=0,apad,atrim=0:${total}[v]`;
  args.push("-filter_complex", [...parts, mix].join(";"), "-map", "[v]", "-c:a", "libmp3lame", "-q:a", "3", out);
  const r = await run("ffmpeg", args, { timeoutMs: 120_000 });
  if (r.code !== 0) throw new Error(`ghép giọng đọc lỗi: ${r.stderr.slice(-300)}`);
}

/** Thời điểm từng từ khi đã biết câu và độ dài tệp đọc (chia theo độ dài âm tiết) — không cần nhận dạng giọng nói. */
export function wordTimes(text: string, at: number, dur: number): { text: string; start: number; end: number }[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const w = words.map((x) => Math.max(1, x.replace(/[^\p{L}\p{N}]/gu, "").length) + 1.5 + (/[.,;:!?]$/.test(x) ? 3 : 0));
  const sum = w.reduce((a, b) => a + b, 0);
  let t = at;
  return words.map((x, i) => { const d = (dur * w[i]) / sum; const s = { text: x, start: Math.round(t * 1000) / 1000, end: Math.round((t + d * 0.92) * 1000) / 1000 }; t += d; return s; });
}
