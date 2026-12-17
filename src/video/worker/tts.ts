/* Giọng đọc tiếng Việt. Thứ tự: Google Chirp 3: HD (CEO chọn 17/12/2026) → Azure AI Speech gói Free F0 (CEO chọn 16/12/2026: FPT.AI Console ngừng nhận đăng ký TTS từ 06/07/2026).
   F0: 0,5 triệu ký tự/tháng, 20 lượt/60 giây; hết hạn mức Azure trả 429, không tính tiền. Worker còn tự đặt trần ký tự/tháng thấp hơn.
   FPT.AI TTS v5 giữ làm đường cũ cho khóa đã có. Khóa chỉ nằm trên VPS (worker.env).
   Fail closed: không có khóa → video không lời (chữ trên hình thay phụ đề). */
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

export interface AzureTtsOptions { key: string; region: string; voice?: string; rate?: string }
const xmlEsc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
export const azureSsml = (text: string, voice = "vi-VN-HoaiMyNeural", rate = "0%") =>
  `<speak version='1.0' xml:lang='vi-VN'><voice name='${xmlEsc(voice)}'><prosody rate='${xmlEsc(rate)}'>${xmlEsc(text)}</prosody></voice></speak>`;

/** Gói F0 cho 20 lượt/60 giây: giãn cách ≥ 3,2 giây giữa các lượt gọi trong tiến trình. */
let lastAzure = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Một câu → tệp mp3 (Azure Speech REST, khóa tài nguyên). 429 = quá nhịp hoặc hết hạn mức tháng → chờ, thử tối đa 3 lần rồi báo lỗi. */
export async function azureTts(text: string, out: string, o: AzureTtsOptions, f: typeof fetch = fetch): Promise<{ chars: number }> {
  if (!/^[a-z0-9]+$/.test(o.region)) throw new Error("AZURE_TTS_REGION không hợp lệ");
  for (let i = 0; i < 3; i++) {
    const wait = lastAzure + 3200 - Date.now();
    if (wait > 0) await sleep(wait);
    lastAzure = Date.now();
    let r: Response;
    try {
      r = await f(`https://${o.region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: "POST", signal: AbortSignal.timeout(30_000), body: azureSsml(text, o.voice, o.rate),
        headers: { "Ocp-Apim-Subscription-Key": o.key, "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3", "User-Agent": "kmc-video-worker" },
      });
    } catch (e) { if (i === 2) throw e; await sleep(2000 * 2 ** i); continue; }
    if (r.ok) {
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 1000) throw new Error("Azure TTS trả tệp rỗng");
      fs.writeFileSync(out, buf);
      return { chars: text.length };
    }
    if (r.status === 429 || r.status >= 500) { if (i < 2) { await sleep(Number(r.headers.get("retry-after") ?? 0) * 1000 || 10_000 * (i + 1)); continue; } }
    throw new Error(`Azure TTS lỗi ${r.status}${r.status === 401 ? " (sai khóa hoặc vùng)" : r.status === 429 ? " (hết hạn mức F0 hoặc quá nhịp)" : ""}`);
  }
  throw new Error("Azure TTS: hết lượt thử");
}

export interface GoogleTtsOptions { key: string; voice?: string; rate?: number }
/** Google Cloud TTS, giọng Chirp 3: HD tiếng Việt (CEO chọn 17/12/2026). Miễn phí 1 triệu ký tự/tháng; VƯỢT LÀ TÍNH TIỀN (30 USD/1 triệu)
    → worker tự đặt trần thấp hơn (monthlyBudget). 429/5xx thử tối đa 3 lần; lỗi khác báo ngay. */
export async function googleTts(text: string, out: string, o: GoogleTtsOptions, f: typeof fetch = fetch): Promise<{ chars: number }> {
  const voice = o.voice || "vi-VN-Chirp3-HD-Aoede";
  if (!/^vi-VN-Chirp3-HD-[A-Za-z]+$/.test(voice)) throw new Error("GOOGLE_TTS_VOICE phải là giọng vi-VN-Chirp3-HD-*");
  const body = JSON.stringify({ input: { text }, voice: { languageCode: "vi-VN", name: voice }, audioConfig: { audioEncoding: "MP3", speakingRate: o.rate ?? 1 } });
  for (let i = 0; i < 3; i++) {
    let r: Response;
    try {
      r = await f("https://texttospeech.googleapis.com/v1/text:synthesize", { method: "POST", signal: AbortSignal.timeout(30_000), body, headers: { "X-Goog-Api-Key": o.key, "Content-Type": "application/json" } });
    } catch (e) { if (i === 2) throw e; await sleep(2000 * 2 ** i); continue; }
    if (r.ok) {
      const j = (await r.json().catch(() => ({}))) as { audioContent?: string };
      const buf = Buffer.from(j.audioContent ?? "", "base64");
      if (buf.length < 1000) throw new Error("Google TTS trả tệp rỗng");
      fs.writeFileSync(out, buf);
      return { chars: text.length };
    }
    if ((r.status === 429 || r.status >= 500) && i < 2) { await sleep(5000 * (i + 1)); continue; }
    const msg = ((await r.json().catch(() => ({}))) as { error?: { message?: string } }).error?.message ?? "";
    throw new Error(`Google TTS lỗi ${r.status}${r.status === 403 ? " (khóa chưa bật Text-to-Speech API hoặc chưa gắn thanh toán)" : ""}: ${msg.slice(0, 150)}`);
  }
  throw new Error("Google TTS: hết lượt thử");
}

/** Trần ký tự/tháng do worker tự đếm (tệp trong /data), để không chạm hạn mức miễn phí. Vượt trần → không gọi, video không lời. */
export function monthlyBudget(file: string, cap: number, now = new Date()) {
  const month = now.toISOString().slice(0, 7);
  const read = (): number => { try { const j = JSON.parse(fs.readFileSync(file, "utf8")); return j.month === month ? Number(j.chars) || 0 : 0; } catch { return 0; } };
  return {
    used: read,
    canSpend: (n: number) => read() + n <= cap,
    add: (n: number) => { fs.writeFileSync(file, JSON.stringify({ month, chars: read() + n })); },
  };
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
