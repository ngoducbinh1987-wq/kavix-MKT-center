/* Planner: kịch bản (chữ + lời) cho một template → storyboard dựng được.
   - Chữ do A01 viết (AI qua Gateway, hoặc Claude Code ở Creative Mode) nhưng bị kiểm bằng code:
     đủ ô của template, độ dài, mọi con số phải có trong claim đã duyệt/MES của chính cảnh đó, cảnh needs_claims phải gắn claim.
   - Bảng thông số không để AI viết: dựng thẳng từ MES (quy tắc 13/12: sai lệch thì theo MES).
   - Ghép cảnh quay thật bằng matcher; A/B = đổi hook/CTA + xoay cảnh quay, giữ nguyên dữ kiện. */
import { z } from "zod";
import { numbersNotInFacts, conductorOnHold, type MesProduct } from "@/agents/technical";
import { ASPECTS, StoryboardSchema, totalDuration, type Aspect, type Beat, type Storyboard } from "./storyboard";
import { TEMPLATES, type Slot, type TemplateId, type VideoTemplate } from "./templates";
import { pickShots, type ShotCandidate } from "./matcher";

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
    `Lời đọc (voice) mỗi cảnh 1 câu ngắn, tự nhiên, khớp thời lượng cảnh (~2,5 từ/giây).`,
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
  const beats = s.beats.map((b) => ({ ...b }));
  if (vi > 0) {
    const h = s.alt_hooks[vi - 1]; if (h && beats[0].role === h.role) beats[0] = h;
    const c = s.alt_ctas[vi - 1]; const last = beats.length - 1; if (c && beats[last].role === c.role) beats[last] = c;
  }
  const slotsFor = beats.map((b) => t.slots.find((x) => x.role === b.role)!);
  const picks = pickShots(slotsFor.map((sl) => sl.shot_tags), o.shots, { productCodes: o.productCodes ?? [], rotate: vi });
  const shortage: string[] = [];
  const counter: Record<string, number> = {};
  const out: Beat[] = beats.map((b, k) => {
    const slot = slotsFor[k];
    counter[b.role] = (counter[b.role] ?? 0) + 1;
    const id = `${b.role}${counter[b.role] > 1 || (slot.repeat ?? 1) > 1 ? `-${counter[b.role]}` : ""}`.slice(0, 24).replace(/[^a-z0-9-]/g, "-");
    const words = b.voice.trim() ? b.voice.trim().split(/\s+/).length : 0;
    const textLen = Object.values(b.vars).join(" ").length;
    // Thời lượng: đủ đọc lời (2,6 từ/s) và đủ đọc chữ trên màn (~15 ký tự/s), trong khung của slot.
    const duration = Math.round(clamp(Math.max(words / 2.6 + 0.6, textLen / 15, slot.dur[0]), slot.dur[0], slot.dur[1]) * 10) / 10;
    const vars: Record<string, string | number> = { ...b.vars };
    if (slot.scene === "specs" && o.specs) { vars.rows = JSON.stringify(o.specs.rows); vars.source = o.specs.source; }
    const shot = picks[k];
    if (slot.shot_tags.length && !shot && slot.scene !== "cta") shortage.push(b.role);
    const motions = ["zoom_in", "pan_left", "zoom_out", "pan_right"] as const;
    return {
      id, role: b.role, scene: slot.scene, vars, duration, voice: b.voice, claim_codes: b.claim_codes,
      ...(slot.sfx ? { sfx: slot.sfx } : {}),
      ...(shot ? { media: {
        asset_id: shot.asset_id, shot_id: shot.shot_id, path: shot.path, kind: shot.kind, start: shot.t_start,
        motion: shot.kind === "image" ? motions[(k + vi) % motions.length] : "zoom_in",
        grade: { preset: "clean-studio" as const, intensity: 0.5, exposure: shot.grade?.exposure ?? 0, contrast: shot.grade?.contrast ?? 0 },
        focus_x: shot.focus_x ?? 50, focus_y: shot.focus_y ?? 50,
      } } : {}),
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
