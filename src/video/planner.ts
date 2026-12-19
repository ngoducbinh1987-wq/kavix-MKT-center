/* Planner: kịch bản (chữ + lời) cho một template → storyboard dựng được.
   - Chữ do A01 viết (AI qua Gateway, hoặc Claude Code ở Creative Mode) nhưng bị kiểm bằng code:
     đủ ô của template, độ dài, mọi con số phải có trong claim đã duyệt/MES của chính cảnh đó, cảnh needs_claims phải gắn claim.
   - Bảng thông số không để AI viết: dựng thẳng từ MES (quy tắc 13/12: sai lệch thì theo MES).
   - Ghép cảnh quay thật bằng matcher; A/B = đổi hook/CTA + xoay cảnh quay, giữ nguyên dữ kiện. */
import { z } from "zod";
import { numbersNotInFacts, conductorOnHold, type MesProduct } from "@/agents/technical";
import { ASPECTS, MIN_COVER_KEEP, coverKeep, StoryboardSchema, totalDuration, type Aspect, type Beat, type Storyboard } from "./storyboard";
import { TEMPLATES, type Slot, type TemplateId, type VideoTemplate } from "./templates";
import { fallbackShot, pickShots, type ShotCandidate } from "./matcher";

/** Dữ kiện được phép nêu: claim đã duyệt (code + câu) — nguồn duy nhất cho số liệu trong video. */
export interface Fact { code: string; statement: string; claim_type?: string }

export const FIELD_MAX: Record<string, number> = {
  kicker: 36, title: 48, sub: 96, line: 64, highlight: 24, heading: 44, source: 60, num: 4, note: 96,
  standard: 40, condition: 64, verdict: 32, lab: 56, headline: 60, cta: 40, contact: 40,
};

export const ScriptBeatSchema = z.object({
  role: z.string().max(24),
  vars: z.record(z.string(), z.string()).default({}),
  voice: z.string().max(400).default(""),
  claim_codes: z.array(z.string()).default([]),
});
export type ScriptBeat = z.infer<typeof ScriptBeatSchema>;

export const VideoScriptSchema = z.object({
  title: z.string().min(4).max(120),
  angle: z.string().max(200).default(""),
  beats: z.array(ScriptBeatSchema).min(2).max(16),
  /** Hook/CTA thay thế cho biến thể B, C (cùng dữ kiện) */
  alt_hooks: z.array(ScriptBeatSchema).max(2).default([]),
  alt_ctas: z.array(ScriptBeatSchema).max(2).default([]),
  /** Nội dung bài đăng Fanpage kèm video (2–4 câu). Hotline do hệ thống tự thêm. */
  caption: z.string().max(800).optional(),
});
export type VideoScript = z.infer<typeof VideoScriptSchema>;

export interface Brief {
  template_id: TemplateId;
  topic: string;
  audience?: string;
  product_code?: string | null;
  goal?: string;
  notes?: string;
}

const short: Record<string, string> = { SIL: "Cao su silicone", LSZH: "LSZH", "FR-PVC": "FR-PVC", PVC: "PVC", HDPE: "HDPE", BC: "Đồng trần", TC: "Đồng mạ thiếc" };
const vn = (x: unknown) => { const n = Number(x); return x === null || x === undefined || x === "" || !Number.isFinite(n) ? null : n.toLocaleString("vi-VN", { maximumFractionDigits: 3 }); };

/** Bảng thông số từ spec MES đã phát hành (không qua AI). Kết cấu ruột đang chờ chốt → không nêu số sợi. */
export function specRows(p: MesProduct): [string, string][] {
  if (p.spec_status !== "RELEASED") return [];
  const s = p.spec;
  const rows: [string, string][] = [];
  if (s.cores) rows.push(["Số lõi", String(s.cores)]);
  if (s.conductor_mat) {
    const m = short[String(s.conductor_mat)] ?? String(s.conductor_mat);
    rows.push(["Ruột dẫn", !conductorOnHold(p) && s.wire_count && s.wire_dia_mm ? `${m} ${s.wire_count} × Ø${vn(s.wire_dia_mm)} mm` : m]);
  }
  if (s.insulation) rows.push(["Cách điện", `${short[String(s.insulation)] ?? s.insulation}${vn(s.ins_thickness_mm) ? ` ${vn(s.ins_thickness_mm)} mm` : ""}`]);
  if (s.shield !== undefined) rows.push(["Chống nhiễu", s.shield ? `Băng AL/PET${Number(s.drain_wires) ? " + dây thoát nhiễu" : ""}` : "Không"]);
  if (s.sheath) rows.push(["Vỏ", `${short[String(s.sheath)] ?? s.sheath}${vn(s.sheath_thickness_mm) ? ` ${vn(s.sheath_thickness_mm)} mm` : ""}${s.sheath_color ? `, ${s.sheath_color}` : ""}`]);
  if (s.m_per_pack) rows.push(["Đóng gói", `${vn(s.m_per_pack)} m/${s.pack_type ?? "cuộn"}`]);
  return rows.slice(0, 6);
}

/** Danh sách ô kịch bản cần viết (slot × số lần lặp). */
export function expandSlots(t: VideoTemplate): { slot: Slot; min: number; max: number }[] {
  return t.slots.map((slot) => ({ slot, min: slot.optional ? 0 : 1, max: slot.repeat ?? 1 }));
}

/** Quy tắc sáng tạo (v2, CEO 18/12/2026: video "chưa thu hút, chưa chỉn chu"): video là câu chuyện cho nhà thầu, không phải catalog. */
export const CREATIVE_RULES = [
  `CÁCH KỂ (bắt buộc): video là câu chuyện ngắn cho nhà thầu PCCC/M&E, KHÔNG phải đọc catalog.`,
  `- 3 giây đầu (role đầu tiên, cảnh "hook"): ô line = câu hỏi hoặc nỗi lo cụ thể của người xem (an toàn khi cháy, nghiệm thu PCCC, hàng không rõ nguồn gốc, chờ hàng nhập), ≤ 10 từ; ô highlight = 1–3 từ nhấn mạnh (vd "120 PHÚT?" chỉ khi có claim). Không mở bằng tên công ty, lời chào hay tiêu đề kiểu "Giới thiệu…".`,
  `- Mỗi cảnh trả lời "để làm gì cho người xem": thông số chỉ là bằng chứng phụ, tối đa 1 con số mỗi cảnh, chọn số mạnh nhất.`,
  `- Câu ngắn, động từ mạnh, không sáo rỗng ("chất lượng hàng đầu", "uy tín"). Chữ trên hình ≤ 7 từ mỗi dòng title.`,
  `- Cảnh cuối: một lời kêu gọi duy nhất, rõ việc cần làm (nhắn tin/gọi để nhận báo giá hoặc mẫu).`,
];
const ROLE_GUIDE: Record<string, string> = {
  problem: "nêu hậu quả cụ thể nếu chọn sai cáp (mất tín hiệu khi cháy, không nghiệm thu được), không dọa quá, không số liệu nếu không có claim",
  step: "title = tên công đoạn ≤ 5 từ; note = công đoạn này giúp gì cho hệ thống báo cháy (≤ 12 từ), không liệt kê thông số",
  structure: "chọn 1 lớp cấu tạo quan trọng nhất và nói nó bảo vệ điều gì",
  benefit: "mỗi lợi ích một ý, bắt đầu bằng động từ, có bằng chứng (nhà máy, cảnh quay, claim)",
  people: "con người thật kiểm soát chất lượng, tránh khen chung chung",
  capability: "năng lực cụ thể nhìn thấy được trong cảnh quay",
};

export function scriptInstructions(t: VideoTemplate, brief: Brief, facts: Fact[], hasSpecs: boolean): string {
  const slots = expandSlots(t).map(({ slot, min, max }) =>
    `- role "${slot.role}" (${slot.scene}; ${min === max ? max : `${min}–${max}`} cảnh; ô: ${slot.fields.join(", ") || "không chữ"}${slot.needs_claims ? "; BẮT BUỘC gắn claim_codes" : ""})`).join("\n");
  return [
    `Viết kịch bản video "${t.name}" (${t.target_sec[0]}–${t.target_sec[1]} giây) cho KAVIX: ${brief.topic}.`,
    brief.audience ? `Đối tượng: ${brief.audience}.` : "",
    brief.goal ? `Mục tiêu: ${brief.goal}.` : "",
    `Thứ tự cảnh (đúng thứ tự, đúng role):\n${slots}`,
    `Giới hạn ký tự từng ô: ${Object.entries(FIELD_MAX).map(([k, v]) => `${k} ≤ ${v}`).join(", ")}.`,
    // Chỉ nhắc cảnh "specs" khi template có cảnh đó (nhắc thừa làm AI chèn role "specs" vào template nhà máy — lỗi 17/12/2026).
    hasSpecs && t.slots.some((x) => x.role === "specs") ? `Cảnh "specs": chỉ viết heading; bảng thông số do hệ thống lấy từ MES.` : "",
    `Chỉ dùng đúng các role liệt kê ở trên, không thêm role khác.`,
    ...CREATIVE_RULES,
    ...t.slots.filter((x) => ROLE_GUIDE[x.role]).map((x) => `- "${x.role}": ${ROLE_GUIDE[x.role]}`),
    `Lời đọc (voice) mỗi cảnh 1 câu ngắn 6–12 từ, giọng nói chuyện với nhà thầu ("anh/chị"), khớp thời lượng cảnh (~2,6 từ/giây). Lời và chữ trên hình bổ sung nhau, không đọc lại y nguyên chữ.`,
    `Nếu data.video_da_dang có số liệu: học từ video có tỷ lệ xem ≥ 3 giây / thời gian xem cao (góc hook, độ dài), tránh lặp hook của video kém.`,
    `QUY TẮC CỨNG: mọi con số, tiêu chuẩn, chứng nhận chỉ được lấy nguyên văn từ approved_facts và phải ghi mã claim vào claim_codes của cảnh đó. Không có trong approved_facts thì không nêu. Không dùng từ tuyệt đối (tốt nhất, số 1, 100%, vĩnh viễn). Không hứa giá, tiến độ, bảo hành. Không nhắc đối thủ.`,
    `alt_hooks: 1–2 hook thay thế (role đầu tiên) góc khác; alt_ctas: 1–2 CTA thay thế.`,
    `caption: nội dung bài đăng Fanpage kèm video, 2–4 câu, cùng quy tắc số liệu; không ghi số điện thoại (hệ thống tự thêm hotline). Ô "contact" của CTA hệ thống tự điền hotline.`,
  ].filter(Boolean).join("\n");
}

export interface ScriptCheck { problems: string[]; unverifiedNumbers: string[]; missingClaims: string[] }

/** Kiểm kịch bản bằng code. Không qua = không dựng. */
export function checkScript(t: VideoTemplate, s: VideoScript, facts: Fact[], opts: { contact?: string; specText?: string } = {}): ScriptCheck {
  const problems: string[] = [], unverified: string[] = [], missing: string[] = [];
  const byCode = new Map(facts.map((f) => [f.code, f]));
  // Thứ tự + số lượng theo template
  let i = 0;
  for (const { slot, min, max } of expandSlots(t)) {
    let n = 0;
    while (i < s.beats.length && s.beats[i].role === slot.role && n < max) { n++; i++; }
    if (n < min) problems.push(`Thiếu cảnh "${slot.role}"`);
  }
  if (i < s.beats.length) problems.push(`Cảnh thừa/sai thứ tự từ "${s.beats[i].role}"`);
  const all = [...s.beats, ...s.alt_hooks, ...s.alt_ctas];
  for (const b of all) {
    const slot = t.slots.find((x) => x.role === b.role);
    if (!slot) { problems.push(`Role lạ "${b.role}"`); continue; }
    for (const f of slot.fields) {
      if (slot.scene === "specs" && (f === "rows" || f === "source")) continue;
      const v = (b.vars[f] ?? "").trim();
      if (!v) problems.push(`${b.role}: thiếu "${f}"`);
      else if (FIELD_MAX[f] && v.length > FIELD_MAX[f]) problems.push(`${b.role}.${f} dài ${v.length} > ${FIELD_MAX[f]} ký tự`);
    }
    for (const code of b.claim_codes) if (!byCode.has(code)) problems.push(`${b.role}: claim ${code} không có/không còn hiệu lực`);
    if (slot.needs_claims && !b.claim_codes.some((c) => byCode.has(c))) missing.push(b.role);
    // Số liệu: từ claim của chính cảnh + thông số MES đã phát hành của mã SP (nguồn chuẩn, CEO 13/12: sai lệch theo MES) ở mọi cảnh
    // (vd "2 lõi x 1,5 mm²" ở hook) + liên hệ ở CTA. Kết quả thử nghiệm/chứng nhận vẫn bắt buộc có claim.
    const factText = [...b.claim_codes.map((c) => byCode.get(c)?.statement ?? ""), opts.specText ?? "", slot.scene === "cta" ? opts.contact ?? "" : ""].join("\n");
    // Số thứ tự bước ("01", "02"…) là nhãn, không phải số liệu kỹ thuật → bỏ khỏi kiểm số (lỗi video tự động 17/12/2026).
    const text = [...Object.entries(b.vars).filter(([k]) => !(slot.scene === "specs" && k === "rows") && !(k === "num" && /^\s*0?\d{1,2}\s*$/.test(b.vars[k] ?? ""))).map(([, v]) => v), b.voice].join("\n");
    unverified.push(...numbersNotInFacts(text, factText));
    if (/\b(tốt nhất|số 1|số một|100 ?%|vĩnh viễn|duy nhất|rẻ nhất)\b/i.test(text)) problems.push(`${b.role}: từ tuyệt đối`);
  }
  if (s.caption) {
    // Caption không gắn cảnh: chỉ được nêu số có trong claim đã duyệt / MES / liên hệ.
    const capFacts = [...facts.map((f) => f.statement), opts.specText ?? "", opts.contact ?? ""].join("\n");
    unverified.push(...numbersNotInFacts(s.caption, capFacts));
    if (/\b(tốt nhất|số 1|số một|100 ?%|vĩnh viễn|duy nhất|rẻ nhất)\b/i.test(s.caption)) problems.push("caption: từ tuyệt đối");
  }
  if (missing.length) problems.push(`Cảnh cần claim nhưng không gắn: ${missing.join(", ")}`);
  if (unverified.length) problems.push(`Số liệu không có trong claim đã duyệt: ${[...new Set(unverified)].join(", ")}`);
  return { problems, unverifiedNumbers: [...new Set(unverified)], missingClaims: missing };
}

/** Lời đọc thay thế khi kịch bản bỏ trống: ghép chữ trên hình của cảnh thành câu (không thêm số liệu mới). */
export function fallbackVoice(vars: Record<string, string>): string {
  const v = (k: string) => (vars[k] ?? "").replace(/\s+/g, " ").trim().replace(/[.!?…:;,]+$/, "");
  const parts = vars.line ? [v("line")] : vars.headline ? [v("headline"), v("cta")] : vars.heading ? [`Mời anh chị xem ${v("heading").replace(/^./, (c) => c.toLowerCase())}`]
    : vars.title ? [v("title"), v("sub") || v("note")] : [];
  return parts.filter(Boolean).map((x) => `${x}.`).join(" ").slice(0, 300);
}

export interface AssembleOptions {
  aspect: Aspect;
  variant?: string;
  specs?: { rows: [string, string][]; source: string } | null;
  shots: ShotCandidate[];
  productCodes?: string[];
  /** Số lần đã dùng của shot trong video khác (giảm lặp lại giữa các video) */
  fps?: 25 | 30;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Kịch bản đã qua kiểm → storyboard. Biến thể B/C dùng alt_hooks/alt_ctas và xoay cảnh quay. */
export function assembleStoryboard(t: VideoTemplate, s: VideoScript, o: AssembleOptions): { storyboard: Storyboard; shortage: string[] } {
  const variant = o.variant ?? "A";
  const vi = variant.charCodeAt(0) - 65;
  // CEO 18/12/2026 (từ chối video "làm lại, có lời đầy đủ"): mọi cảnh phải có lời đọc. AI bỏ trống lời ở cảnh nào thì đọc
  // chính chữ trên hình của cảnh đó (đã qua kiểm số liệu), không để khoảng câm.
  const beats = s.beats.map((b) => ({ ...b, voice: b.voice.trim() || fallbackVoice(b.vars) }));
  if (vi > 0) {
    const h = s.alt_hooks[vi - 1]; if (h && beats[0].role === h.role) beats[0] = { ...h, voice: h.voice.trim() || fallbackVoice(h.vars) };
    const c = s.alt_ctas[vi - 1]; const last = beats.length - 1; if (c && beats[last].role === c.role) beats[last] = { ...c, voice: c.voice.trim() || fallbackVoice(c.vars) };
  }
  const slotsFor = beats.map((b) => t.slots.find((x) => x.role === b.role)!);
  // Thời lượng: đủ đọc lời (2,6 từ/s) và đủ đọc chữ trên màn (~15 ký tự/s), trong khung của slot.
  const durs = beats.map((b, k) => {
    const slot = slotsFor[k];
    const words = b.voice.trim() ? b.voice.trim().split(/\s+/).length : 0;
    const textLen = Object.values(b.vars).join(" ").length;
    return Math.round(clamp(Math.max(words / 2.6 + 0.6, textLen / 15, slot.dur[0]), slot.dur[0], slot.dur[1]) * 10) / 10;
  });
  // v2: cảnh ≥ 3,2 s (trừ hook, CTA, bảng thông số) cắt thành 2 cảnh quay → nhịp 1,5–2,5 s, đỡ đơn điệu. Cảnh chính chọn trước.
  const second = beats.map((b, k) => durs[k] >= 3.2 && !["hook", "cta", "specs"].includes(slotsFor[k].scene) && slotsFor[k].shot_tags.length > 0);
  const wants = [...slotsFor.map((sl) => sl.shot_tags), ...slotsFor.map((sl, k) => (second[k] ? sl.shot_tags : []))];
  const allPicks = pickShots(wants, o.shots, { productCodes: o.productCodes ?? [], rotate: vi, frame: ASPECTS[o.aspect] });
  const picks = allPicks.slice(0, beats.length), picks2 = allPicks.slice(beats.length);
  // Cảnh nội dung (trừ CTA nền trắng) thiếu cảnh quay đúng thẻ → lấy cảnh quay thật khác, không để nền tối.
  const usedIds = new Map<string, number>();
  for (const x of allPicks) if (x) usedIds.set(x.shot_id, (usedIds.get(x.shot_id) ?? 0) + 1);
  const generic = ["nha-may", "day-chuyen", "cuon-cap", "san-pham", "toan-canh"];
  const fellBack = new Set<number>();
  beats.forEach((_, k) => {
    if (picks[k] || slotsFor[k].scene === "cta") return;
    const f = fallbackShot(o.shots, usedIds, { frame: ASPECTS[o.aspect], prefer: [...slotsFor[k].shot_tags, ...generic] });
    if (!f) return;
    picks[k] = f; fellBack.add(k);
    usedIds.set(f.shot_id, (usedIds.get(f.shot_id) ?? 0) + 1);
  });
  const shortage: string[] = [];
  const counter: Record<string, number> = {};
  const motions = ["zoom_in", "pan_left", "zoom_out", "pan_right"] as const;
  const ref = (shot: ShotCandidate, k: number) => ({
    asset_id: shot.asset_id, shot_id: shot.shot_id, path: shot.path, kind: shot.kind, start: shot.t_start,
    motion: motions[(k + vi) % motions.length],
    grade: { preset: "clean-studio" as const, intensity: 0.5, exposure: shot.grade?.exposure ?? 0, contrast: shot.grade?.contrast ?? 0 },
    focus_x: shot.focus_x ?? 50, focus_y: shot.focus_y ?? 50,
    ...(shot.src_w && shot.src_h ? { src_w: shot.src_w, src_h: shot.src_h } : {}),
    fit: coverKeep(shot.src_w, shot.src_h, ASPECTS[o.aspect].width, ASPECTS[o.aspect].height) < MIN_COVER_KEEP ? ("blur" as const) : ("cover" as const),
  });
  const out: Beat[] = beats.map((b, k) => {
    const slot = slotsFor[k];
    counter[b.role] = (counter[b.role] ?? 0) + 1;
    const id = `${b.role}${counter[b.role] > 1 || (slot.repeat ?? 1) > 1 ? `-${counter[b.role]}` : ""}`.slice(0, 24).replace(/[^a-z0-9-]/g, "-");
    const duration = durs[k];
    const vars: Record<string, string | number> = { ...b.vars };
    if (slot.scene === "specs" && o.specs) { vars.rows = JSON.stringify(o.specs.rows); vars.source = o.specs.source; }
    const shot = picks[k], shot2 = shot ? picks2[k] : null;
    if (slot.scene !== "cta" && (!shot || fellBack.has(k))) shortage.push(b.role);
    return {
      id, role: b.role, scene: slot.scene, vars, duration, voice: b.voice, claim_codes: b.claim_codes,
      ...(slot.sfx ? { sfx: slot.sfx } : {}),
      ...(shot ? { media: ref(shot, k) } : {}),
      ...(shot2 ? { media2: ref(shot2, k + 1), cut_at: Math.round((duration / 2) * 10) / 10 } : {}),
    } as Beat;
  });
  const storyboard = StoryboardSchema.parse({
    template_id: t.id, template_version: t.version, title: s.title, aspect: o.aspect, fps: o.fps ?? 30, beats: out, variant,
  });
  return { storyboard, shortage };
}

/** Kiểm storyboard (cả Creative Mode do Claude Code viết): khung hình hợp lệ, độ dài theo template, số liệu có nguồn. */
export function checkStoryboard(sb: Storyboard, facts: Fact[], opts: { contact?: string; specText?: string } = {}): ScriptCheck & { duration: number } {
  const t = TEMPLATES[sb.template_id as TemplateId];
  const problems: string[] = [];
  if (!t) problems.push(`Template "${sb.template_id}" không tồn tại`);
  if (!ASPECTS[sb.aspect]) problems.push(`Tỷ lệ ${sb.aspect} không hỗ trợ`);
  const duration = totalDuration(sb);
  if (t && (duration < t.target_sec[0] - 5 || duration > t.target_sec[1] + 10)) problems.push(`Thời lượng ${duration}s ngoài khung ${t.target_sec.join("–")}s`);
  const script: VideoScript = { title: sb.title, angle: "", alt_hooks: [], alt_ctas: [], beats: sb.beats.map((b) => ({ role: b.role, vars: Object.fromEntries(Object.entries(b.vars).map(([k, v]) => [k, String(v)])), voice: b.voice, claim_codes: b.claim_codes })) };
  const c = t ? checkScript(t, script, facts, opts) : { problems: [], unverifiedNumbers: [], missingClaims: [] };
  return { ...c, problems: [...problems, ...c.problems], duration };
}

/** Kịch bản thiếu cảnh kết "cta" (AI đôi khi chỉ viết vào alt_ctas hoặc bỏ sót): tự bổ sung từ alt_ctas, hoặc dựng
 *  cảnh CTA chuẩn từ cài đặt (cta_text, cta_contact) — không có số liệu nên không cần claim. Trả kịch bản mới + ghi chú. */
export function completeCta(t: VideoTemplate, s: VideoScript, d: { ctaText?: string | null; contact?: string | null }): { script: VideoScript; note?: string } {
  const last = t.slots[t.slots.length - 1];
  if (!last || last.role !== "cta" || s.beats.some((b) => b.role === "cta")) return { script: s };
  const cut = (v: string, k: string) => v.slice(0, FIELD_MAX[k] ?? 200).trim();
  const alt = s.alt_ctas.find((b) => b.role === "cta");
  if (alt) return { script: { ...s, beats: [...s.beats, alt], alt_ctas: s.alt_ctas.filter((b) => b !== alt) }, note: "Thêm cảnh CTA từ alt_ctas" };
  const contact = (d.contact ?? "").trim();
  if (!contact) return { script: s };
  const beat = { role: "cta", vars: { headline: cut(s.title || "Cáp tín hiệu chống cháy KAVIX", "headline"), cta: cut(d.ctaText || "Nhắn tin để nhận báo giá", "cta"), contact: cut(contact, "contact") },
    voice: d.ctaText || "Nhắn tin để nhận báo giá", claim_codes: [] as string[] };
  return { script: { ...s, beats: [...s.beats, beat] }, note: "Thêm cảnh CTA chuẩn từ cài đặt" };
}

/** Nhận diện bắt buộc (CEO 15/12/2026): hotline dưới logo góc trên phải suốt video + cảnh kết có số điện thoại.
 *  Hệ thống ghi đè ô "contact" của mọi cảnh CTA bằng hotline từ cài đặt (AI không tự viết số điện thoại). */
export const hotlineContact = (hotline: string, web?: string | null) => {
  const s = `Hotline/Zalo ${hotline}`;
  const w = (web ?? "").trim();
  return w && !/\d{3}/.test(w) && `${s}\n${w}`.length <= FIELD_MAX.contact ? `${s}\n${w}` : s;
};
export function brandBoard(sb: Storyboard, hotline: string, web?: string | null): Storyboard {
  const contact = hotlineContact(hotline, web);
  return { ...sb, hotline, beats: sb.beats.map((b) => (b.scene === "cta" ? { ...b, vars: { ...b.vars, contact } } : b)) };
}

/** Nội dung bài Fanpage: caption A01 (đã kiểm số liệu) hoặc tiêu đề + kêu gọi; luôn kết bằng hotline. */
export function postCaption(o: { caption?: string | null; title: string; ctaText?: string | null; hotline: string; web?: string | null }): string {
  const body = (o.caption ?? "").trim() || [o.title, o.ctaText].filter(Boolean).join("\n\n");
  return `${body}\n\n📞 Hotline/Zalo: ${o.hotline}${o.web ? `\n🌐 ${o.web}` : ""}`.slice(0, 2000);
}
