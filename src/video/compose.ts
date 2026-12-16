/* Trình biên dịch storyboard → dự án HyperFrames (index.html + compositions/*). Thuần dữ liệu, tất định:
   cùng storyboard + cùng phiên bản kit = cùng tệp = cùng mã băm → không render lại khi không cần.
   Không viết lại tính năng HyperFrames: chỉ sinh HTML đúng hợp đồng của nó (clip, data-start/duration, biến, timeline). */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { ASPECTS, StoryboardSchema, totalDuration, type Beat, type MediaRef, type SceneKind, type Storyboard } from "./storyboard";
import { captionsComposition, esc, groupWords } from "./captions";

/** Tăng khi đổi kit/compiler để buộc render lại (mã băm thay đổi). */
export const KIT_VERSION = 2;

export interface Kit { base: string; scenes: Partial<Record<SceneKind, string>> }

export const KIT_DIR = path.join(process.cwd(), "video", "kit");

export function loadKit(dir = KIT_DIR): Kit {
  const base = fs.readFileSync(path.join(dir, "base.css"), "utf8");
  const scenes: Kit["scenes"] = {};
  for (const f of fs.readdirSync(path.join(dir, "compositions"))) {
    if (f.endsWith(".html")) scenes[f.replace(/\.html$/, "") as SceneKind] = fs.readFileSync(path.join(dir, "compositions", f), "utf8");
  }
  return { base, scenes };
}

export interface CompiledProject {
  files: Record<string, string>;
  /** Tệp tĩnh worker phải chép vào dự án (đường dẫn trong dự án) */
  needs: { media: MediaRef[]; sfx: string[]; audio: string[]; logo: string };
  duration: number;
  width: number;
  height: number;
  /** Mã băm của toàn bộ đầu vào render (không gồm byte tư liệu — đã nằm trong tên tệp sha) */
  specHash: string;
}

const attrJson = (v: unknown) => esc(JSON.stringify(v));
/** Độ dài thật của sfx đóng gói (ffprobe); slot không dài hơn tệp. */
export const SFX_SEC: Record<string, number> = { whoosh: 0.57, "whoosh-short": 0.57, "impact-bass-1": 2.11, pop: 0.72, chime: 2.54, riser: 3, "click-soft": 0.36 };
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function sceneFile(kit: Kit, scene: SceneKind, w: number, h: number): string {
  const src = kit.scenes[scene];
  if (!src) throw new Error(`Thiếu cảnh ${scene} trong bộ kit`);
  return src.replace("/*@KIT_BASE*/", kit.base).replace('data-width="1920" data-height="1080"', `data-width="${w}" data-height="${h}"`);
}

function mediaTag(b: Beat, m: MediaRef, start: number, w: number, h: number, z: number): string {
  const id = `m-${b.id}`;
  const grade = m.grade ? ` data-color-grading='${attrJson({ preset: m.grade.preset, intensity: m.grade.intensity, adjust: { exposure: m.grade.exposure, contrast: m.grade.contrast } })}'` : "";
  const style = `position:absolute;left:0;top:0;width:${w}px;height:${h}px;object-fit:cover;object-position:${m.focus_x}% ${m.focus_y}%;z-index:${z}`;
  const timing = `class="clip" data-start="${r3(start)}" data-duration="${r3(b.duration)}" data-track-index="0"`;
  if (m.kind === "video") return `      <video id="${id}" ${timing} src="${m.path}" data-media-start="${r3(m.start)}" muted playsinline style="${style}"${grade}></video>`;
  return `      <img id="${id}" ${timing} src="${m.path}" alt="" style="${style}"${grade} />`;
}

function motionTween(b: Beat, m: MediaRef, start: number): string {
  const sel = `"#m-${b.id}"`;
  const d = r3(b.duration);
  switch (m.motion) {
    case "zoom_in": return `      tl.fromTo(${sel}, { scale: 1 }, { scale: 1.08, duration: ${d}, ease: "none" }, ${r3(start)});`;
    case "zoom_out": return `      tl.fromTo(${sel}, { scale: 1.08 }, { scale: 1, duration: ${d}, ease: "none" }, ${r3(start)});`;
    case "pan_left": return `      tl.fromTo(${sel}, { scale: 1.1, xPercent: 3 }, { scale: 1.1, xPercent: -3, duration: ${d}, ease: "none" }, ${r3(start)});`;
    case "pan_right": return `      tl.fromTo(${sel}, { scale: 1.1, xPercent: -3 }, { scale: 1.1, xPercent: 3, duration: ${d}, ease: "none" }, ${r3(start)});`;
    default: return "";
  }
}

export function compileProject(input: Storyboard, kit: Kit): CompiledProject {
  const sb = StoryboardSchema.parse(input);
  const { width: w, height: h } = ASPECTS[sb.aspect];
  const total = totalDuration(sb);
  const files: Record<string, string> = {};
  const media: MediaRef[] = [];
  const sfx = new Set<string>();
  const audio: string[] = [];
  const clips: string[] = [];
  const tweens: string[] = [];
  const usedScenes = new Set<SceneKind>();

  let t = 0;
  tweens.push(`      tl.set("#dip", { opacity: 0 }, 0);`);
  sb.beats.forEach((b, i) => {
    if (b.media) {
      media.push(b.media);
      clips.push(mediaTag(b, b.media, t, w, h, 1));
      const mt = motionTween(b, b.media, t);
      if (mt) tweens.push(mt);
    }
    if (b.scene !== "none") {
      usedScenes.add(b.scene);
      const vars = { ...b.vars, dur: b.duration };
      clips.push(`      <div id="s-${b.id}" data-composition-id="s-${b.id}" data-composition-src="compositions/${b.scene}.html" data-start="${r3(t)}" data-duration="${r3(b.duration)}" data-track-index="1" data-track-kind="graphics" data-width="${w}" data-height="${h}" style="z-index:5" data-variable-values='${attrJson(vars)}'></div>`);
    }
    if (b.sfx) {
      sfx.add(b.sfx);
      clips.push(`      <audio id="fx-${b.id}" class="clip" src="assets/sfx/${b.sfx}.mp3" data-start="${r3(t)}" data-duration="${r3(Math.min(b.duration, SFX_SEC[b.sfx] ?? 1))}" data-track-index="5" data-volume="0.45"></audio>`);
    }
    // Chuyển cảnh: nháy tối ngắn ở mỗi điểm cắt (không chồng clip để giữ đúng hợp đồng HyperFrames).
    if (i > 0) tweens.push(`      tl.fromTo("#dip", { opacity: 0.55 }, { opacity: 0, duration: 0.22, ease: "power2.out" }, ${r3(t)});`);
    t += b.duration;
  });

  const hasCta = sb.beats.some((b) => b.scene === "cta");
  const logoEnd = r3(sb.beats.slice(0, hasCta ? sb.beats.findIndex((b) => b.scene === "cta") : sb.beats.length).reduce((s, b) => s + b.duration, 0));
  if (logoEnd > 0) {
    // CEO 15/12/2026: logo KAVIX góc trên bên phải (mọi tỷ lệ) + hotline ngay dưới logo, suốt video tới cảnh kết.
    // Logo gốc (chữ đen + X xanh) luôn đặt trên nền trắng: không đổi màu nhận diện. Dọc: dưới thanh trên của Reels/TikTok, trên vùng chữ (21%).
    const m = Math.min(w, h);
    const lw = Math.round(m * 0.17);
    const right = sb.aspect === "9:16" ? "5%" : "3.5%";
    const top = sb.aspect === "9:16" ? Math.round(h * 0.075) : Math.round(h * 0.045);
    clips.push(`      <img id="logo-bug" class="clip" src="${sb.logo.path}" alt="KAVIX" data-start="0" data-duration="${logoEnd}" data-track-index="2" style="position:absolute;right:${right};top:${top}px;z-index:6;width:${lw}px;height:auto;background:#fff;border-radius:${Math.round(lw * 0.08)}px;padding:${Math.round(lw * 0.05)}px ${Math.round(lw * 0.09)}px" />`);
    if (sb.hotline) {
      const fs = Math.round(m * 0.034);
      const logoH = Math.round(lw * (234 / 832) + 2 * lw * 0.05);
      clips.push(`      <div id="hotline-bug" class="clip" data-start="0" data-duration="${logoEnd}" data-track-index="8" style="position:absolute;right:${right};top:${top + logoH + Math.round(m * 0.012)}px;z-index:6;background:#0a7d3b;color:#fff;font-family:'Be Vietnam Pro',sans-serif;font-weight:800;font-size:${fs}px;line-height:1.15;padding:${Math.round(fs * 0.28)}px ${Math.round(fs * 0.5)}px;border-radius:${Math.round(fs * 0.4)}px;white-space:nowrap">Hotline ${esc(sb.hotline)}</div>`);
    }
  }

  if (sb.captions.length) {
    const groups = groupWords(sb.captions);
    files["compositions/captions.html"] = captionsComposition(groups, sb.aspect, w, h, kit.base);
    clips.push(`      <div id="captions" data-composition-id="captions" data-composition-src="compositions/captions.html" data-start="0" data-duration="${total}" data-track-index="3" data-track-kind="captions" data-width="${w}" data-height="${h}" style="z-index:7"></div>`);
  }
  if (sb.voice) {
    audio.push(sb.voice.path);
    clips.push(`      <audio id="voice" class="clip" src="${sb.voice.path}" data-start="0" data-track-index="6" data-volume="${sb.voice.volume}"></audio>`);
  }
  if (sb.music) {
    audio.push(sb.music.path);
    clips.push(`      <audio id="music" class="clip" src="${sb.music.path}" data-start="0" data-duration="${total}" data-track-index="7" data-volume="${sb.music.volume}" data-fade-in="0.8" data-fade-out="1.5"></audio>`);
  }

  for (const s of usedScenes) files[`compositions/${s}.html`] = sceneFile(kit, s, w, h);

  files["index.html"] = `<!doctype html>
<html lang="vi">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${w}, height=${h}" />
    <title>${esc(sb.title)}</title>
    <script src="assets/gsap.min.js"></script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: ${w}px; height: ${h}px; overflow: hidden; background: #111; }
      #bg { position: absolute; inset: 0; background: #111; }
      #dip { position: absolute; inset: 0; background: #000; opacity: 0; z-index: 4; pointer-events: none; }
${kit.base.split("\n").filter((l) => l.startsWith("@font-face")).map((l) => `      ${l}`).join("\n")}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${w}" data-height="${h}" data-fps="${sb.fps}">
      <div id="bg"></div>
${clips.join("\n")}
      <div id="dip"></div>
    </div>
    <script>
      const tl = gsap.timeline({ paused: true });
${tweens.join("\n")}
      tl.seek(0);
      window.__timelines["main"] = tl;
    </script>
  </body>
</html>
`;
  files["hyperframes.json"] = JSON.stringify({ paths: { blocks: "compositions", components: "compositions/components", assets: "assets" }, media: { autoProxy: true } }, null, 2) + "\n";

  const specHash = createHash("sha256").update(JSON.stringify({ kit: KIT_VERSION, files: Object.entries(files).sort(([a], [b]) => a.localeCompare(b)) })).digest("hex");
  return { files, needs: { media, sfx: [...sfx], audio, logo: sb.logo.path }, duration: total, width: w, height: h, specHash };
}
