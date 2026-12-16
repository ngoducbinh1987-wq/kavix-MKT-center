/* Phụ đề tiếng Việt: gom từ (Whisper / thời điểm TTS) thành từng cụm dễ đọc, rồi dựng thành một composition HyperFrames.
   Quy tắc theo HyperFrames captions.md: 3–6 từ/cụm, ngắt ở cuối câu hoặc khi nghỉ ≥150 ms, mỗi lúc chỉ một cụm, có "hard kill". */
import type { Aspect, Word } from "./storyboard";

export interface CaptionGroup { text: string; start: number; end: number }

const SENTENCE_END = /[.!?…:;]$/;
const CLAUSE_END = /[,]$/;

/** Bỏ từ rỗng/ký hiệu nhạc và câu "ảo giác" Whisper trong khoảng lặng cuối. */
export function cleanWords(words: Word[]): Word[] {
  return words
    .map((w) => ({ ...w, text: w.text.replace(/[♪�]/g, "").trim() }))
    .filter((w) => w.text.length > 0 && w.end > w.start)
    .sort((a, b) => a.start - b.start);
}

export function groupWords(words: Word[], maxWords = 6, maxChars = 34): CaptionGroup[] {
  const ws = cleanWords(words);
  const groups: CaptionGroup[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    groups.push({ text: cur.map((w) => w.text).join(" "), start: cur[0].start, end: cur[cur.length - 1].end });
    cur = [];
  };
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    const len = cur.reduce((s, x) => s + x.text.length + 1, 0) + w.text.length;
    if (cur.length && (cur.length >= maxWords || len > maxChars)) flush();
    cur.push(w);
    const next = ws[i + 1];
    const pause = next ? next.start - w.end : 1;
    if (SENTENCE_END.test(w.text) || pause >= 0.15 || (CLAUSE_END.test(w.text) && cur.length >= 3)) flush();
  }
  flush();
  // Không để một từ mồ côi ở cuối câu: gộp vào cụm trước nếu liền mạch.
  for (let i = groups.length - 1; i > 0; i--) {
    const g = groups[i], p = groups[i - 1];
    if (!g.text.includes(" ") && g.start - p.end < 0.15 && !SENTENCE_END.test(p.text) && p.text.length + g.text.length + 1 <= maxChars + 10) {
      groups.splice(i - 1, 2, { text: `${p.text} ${g.text}`, start: p.start, end: g.end });
    }
  }
  // Không chồng nhau, không mở đúng 0 s (trông như có sẵn), giữ tối thiểu 0,6 s cho mắt đọc.
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    g.start = Math.max(g.start, 0.15);
    const nextStart = groups[i + 1]?.start ?? Infinity;
    g.end = Math.min(Math.max(g.end, g.start + 0.6), nextStart - 0.02);
    if (g.end <= g.start) g.end = g.start + 0.3;
  }
  return groups.map((g) => ({ ...g, start: round(g.start), end: round(g.end) }));
}

const round = (n: number) => Math.round(n * 1000) / 1000;

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Composition phụ đề (một host data-track-kind="captions" giữ mọi cụm). */
export function captionsComposition(groups: CaptionGroup[], aspect: Aspect, width: number, height: number, base: string): string {
  const bottom = aspect === "9:16" ? "36%" : "10%";
  const side = aspect === "9:16" ? "left: 12%; right: 28%;" : "left: 10%; right: 10%;";
  const items = groups.map((g, i) => `      <div class="cap" id="cap-${i}"><span>${esc(g.text)}</span></div>`).join("\n");
  const tweens = groups.map((g, i) =>
    `      tl.fromTo("#cap-${i}", { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.12, ease: "power2.out" }, ${g.start});\n` +
    `      tl.to("#cap-${i}", { opacity: 0, duration: 0.1, ease: "power2.in" }, ${Math.max(g.start + 0.15, round(g.end - 0.1))});\n` +
    `      tl.set("#cap-${i}", { opacity: 0, visibility: "hidden" }, ${g.end});`).join("\n");
  return `<html>
<body>
<template>
  <style>
    ${base}
    .cap { position: absolute; ${side} bottom: ${bottom}; text-align: center; opacity: 0; overflow: visible; }
    .cap span { display: inline-block; padding: 0.8vmin 2vmin; background: rgba(12, 14, 16, 0.62); border-radius: 0.9vmin; font-size: ${aspect === "16:9" ? "4.2vmin" : "4.6vmin"}; font-weight: 600; line-height: 1.3; color: #fff; }
  </style>
  <div id="root" data-composition-id="captions" data-width="${width}" data-height="${height}">
${items}
  </div>
  <script>
    (function () {
      const tl = gsap.timeline({ paused: true });
${tweens}
      tl.seek(0);
      window.__timelines["captions"] = tl;
    })();
  </script>
</template>
</body>
</html>
`;
}
