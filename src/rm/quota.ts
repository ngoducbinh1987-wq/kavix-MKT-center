/* Hạn mức Claude Max — đo đúng, không đoán. Nguồn duy nhất được hỗ trợ: JSON statusLine của Claude Code
   (rate_limits.five_hour / seven_day: used_percentage 0–100, resets_at = Unix epoch GIÂY; chỉ có với Pro/Max/Ultra,
   chỉ sau phản hồi API đầu tiên, từng cửa sổ có thể vắng, Claude Code bỏ cửa sổ khi qua resets_at).
   Mỗi số liệu gắn nguồn VERIFIED / MANUAL / ESTIMATED / UNKNOWN + thời điểm đo + trạng thái quá hạn.
   0% hợp lệ; thiếu trường KHÔNG suy ra còn 100%; qua mốc reset KHÔNG coi là đã có đủ quota. Không gọi model để làm mới. */
import { createHash } from "node:crypto";
import { DEFAULT_CONFIG, type RmConfig } from "./policy";

export type QuotaWindow = "five_hour" | "seven_day";
export type Origin = "VERIFIED" | "MANUAL" | "ESTIMATED" | "UNKNOWN";

export interface QuotaSnapshot {
  window: QuotaWindow;
  usedPct: number;
  resetsAt: Date;
  measuredAt: Date;
  origin: Exclude<Origin, "UNKNOWN">;
  accountRef: string;
  validUntil?: Date | null;          // MANUAL: hạn dùng
}

export interface WindowState {
  window: QuotaWindow;
  origin: Origin;
  usedPct: number | null;
  remainingPct: number | null;       // null = chưa biết
  resetsAt: Date | null;
  measuredAt: Date | null;
  stale: boolean;
  why: string;                       // lý do tiếng Việt khi không dùng được
}

/** Định danh nguồn ẩn danh: băm, không lưu email/đường dẫn. */
export function anonRef(raw: string): string {
  return createHash("sha256").update(`kmc-rm:${raw}`).digest("hex").slice(0, 16);
}

export interface ParsedStatusLine { windows: { window: QuotaWindow; usedPct: number; resetsAt: Date }[]; problems: string[] }

/** Chỉ lấy rate_limits.five_hour / seven_day. Kiểm đơn vị epoch (giây), miền 0–100. Không giữ bất kỳ trường nào khác. */
export function parseStatusLine(json: unknown, now = new Date()): ParsedStatusLine {
  const out: ParsedStatusLine = { windows: [], problems: [] };
  const rl = (json as { rate_limits?: Record<string, unknown> } | null)?.rate_limits;
  if (!rl || typeof rl !== "object") { out.problems.push("Không có rate_limits (không phải tài khoản Pro/Max hoặc chưa có phản hồi đầu tiên)"); return out; }
  for (const w of ["five_hour", "seven_day"] as QuotaWindow[]) {
    const o = rl[w] as { used_percentage?: unknown; resets_at?: unknown } | undefined;
    if (!o || typeof o !== "object") { out.problems.push(`Thiếu ${w}`); continue; }
    const pct = o.used_percentage, ra = o.resets_at;
    if (typeof pct !== "number" || !Number.isFinite(pct) || pct < 0 || pct > 100) { out.problems.push(`${w}.used_percentage ngoài 0–100`); continue; }
    if (typeof ra !== "number" || !Number.isFinite(ra)) { out.problems.push(`${w}.resets_at không phải số`); continue; }
    // Epoch giây: 1e9..1e10. Số mili-giây (≥1e12) hoặc quá nhỏ → sai đơn vị, bỏ.
    if (ra >= 1e12 || ra < 1e9) { out.problems.push(`${w}.resets_at sai đơn vị (cần Unix epoch giây)`); continue; }
    const resetsAt = new Date(ra * 1000);
    const horizon = w === "five_hour" ? 5.5 * 3600_000 : 7.5 * 86_400_000;
    if (resetsAt.getTime() - now.getTime() > horizon) { out.problems.push(`${w}.resets_at xa bất thường`); continue; }
    out.windows.push({ window: w, usedPct: Math.round(pct * 100) / 100, resetsAt });
  }
  return out;
}

/** Trạng thái một cửa sổ từ snapshot mới nhất (đúng tài khoản). */
export function windowState(window: QuotaWindow, snaps: QuotaSnapshot[], now: Date, expectedAccount: string | null, cfg: RmConfig = DEFAULT_CONFIG): WindowState {
  const unknown = (why: string, s?: QuotaSnapshot): WindowState => ({ window, origin: "UNKNOWN", usedPct: s?.usedPct ?? null, remainingPct: null, resetsAt: s?.resetsAt ?? null, measuredAt: s?.measuredAt ?? null, stale: true, why });
  const mine = snaps.filter((s) => s.window === window).sort((a, b) => b.measuredAt.getTime() - a.measuredAt.getTime());
  if (!mine.length) return unknown("Chưa có số đo");
  const wrong = expectedAccount ? mine.filter((s) => s.accountRef !== expectedAccount) : [];
  const ok = expectedAccount ? mine.filter((s) => s.accountRef === expectedAccount) : mine;
  if (!ok.length) return unknown(wrong.length ? "Số đo đến từ tài khoản khác tài khoản đã đăng ký — bỏ qua" : "Chưa có số đo");
  const s = ok[0];
  if (s.measuredAt.getTime() > now.getTime() + 2 * 60_000) return unknown("Thời điểm đo ở tương lai — nghi sai đồng hồ", s);
  if (s.resetsAt.getTime() <= now.getTime()) return unknown("Đã qua mốc reset — chờ số đo mới (không coi là đã có đủ quota)", s);
  let stale = false, why = "";
  if (s.origin === "MANUAL") {
    const until = s.validUntil ?? new Date(s.measuredAt.getTime() + cfg.manualValidHours * 3600_000);
    if (until.getTime() <= now.getTime()) { stale = true; why = "Số nhập tay đã hết hạn dùng"; }
  } else if (now.getTime() - s.measuredAt.getTime() > cfg.staleMinutes * 60_000) {
    stale = true; why = `Số đo cũ hơn ${cfg.staleMinutes} phút`;
  }
  return { window, origin: s.origin, usedPct: s.usedPct, remainingPct: Math.max(0, 100 - s.usedPct), resetsAt: s.resetsAt, measuredAt: s.measuredAt, stale, why };
}

export interface MaxState { five: WindowState; week: WindowState }
export function maxState(snaps: QuotaSnapshot[], now: Date, expectedAccount: string | null, cfg: RmConfig = DEFAULT_CONFIG): MaxState {
  return { five: windowState("five_hour", snaps, now, expectedAccount, cfg), week: windowState("seven_day", snaps, now, expectedAccount, cfg) };
}

/** Số đo đủ tin cậy để khởi chạy batch Max nặng: VERIFIED/MANUAL còn hạn, không ESTIMATED/UNKNOWN. */
export const usable = (w: WindowState) => !w.stale && (w.origin === "VERIFIED" || w.origin === "MANUAL") && w.remainingPct !== null;

/** Dự báo đơn giản theo tốc độ dùng gần đây (%/giờ) tới mốc reset, kèm mức tin cậy. */
export function forecastAtReset(w: WindowState, burnPctPerHour: number | null, now: Date): { pct: number | null; confidence: "cao" | "trung bình" | "thấp" } {
  if (w.remainingPct === null || !w.resetsAt) return { pct: null, confidence: "thấp" };
  if (burnPctPerHour === null) return { pct: w.remainingPct, confidence: "thấp" };
  const h = Math.max(0, (w.resetsAt.getTime() - now.getTime()) / 3600_000);
  return { pct: Math.max(0, Math.round((w.remainingPct - burnPctPerHour * h) * 10) / 10), confidence: w.stale ? "thấp" : h < 6 ? "cao" : "trung bình" };
}
