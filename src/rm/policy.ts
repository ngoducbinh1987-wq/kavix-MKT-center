/* KMC AI Resource Manager — chính sách cấu hình được (thuần, không DB). Xem docs/rm/README.md.
   Code điều phối, không thêm AI quản lý. Giờ Asia/Ho_Chi_Minh, mốc lưu UTC.
   Đây là cấu hình ĐỀ XUẤT (mô phỏng). Giới hạn chặt hơn đã có (budgets, kill switch, cổng duyệt) luôn giữ nguyên. */

export const POLICY_VERSION = "rm-2026.12.16-1";

export type Priority = "P0" | "P1" | "P2" | "P3" | "P4" | "P5";
export const PRIORITIES: Priority[] = ["P0", "P1", "P2", "P3", "P4", "P5"];
export const PRIORITY_LABEL: Record<Priority, string> = {
  P0: "Yêu cầu trực tiếp CEO / sự cố nghiêm trọng",
  P1: "Khách đang chờ Sales AI / CRM khẩn",
  P2: "Nội dung đến hạn 24 giờ, ảnh + GPT duyệt liên quan",
  P3: "Chuẩn bị kế hoạch 7 ngày",
  P4: "Bổ sung thư viện khi thiếu",
  P5: "Học tập, benchmark, thử nghiệm",
};
export const pRank = (p: Priority) => PRIORITIES.indexOf(p);
export const isBackground = (p: Priority) => pRank(p) >= 2;

/** Nguồn tài nguyên tách riêng — không cộng lẫn, không quy đổi % Max sang tiền. */
export type Source = "claude_max" | "anthropic_api" | "openai_api" | "image_api" | "gemini_free" | "cpu_storage";
export const SOURCE_LABEL: Record<Source, string> = {
  claude_max: "Claude Max (tương tác + A01 trên VPS, quota dùng chung)",
  anthropic_api: "Anthropic API (credits Max + số dư trả phí)",
  openai_api: "OpenAI API (trả phí, tách ChatGPT Plus)",
  image_api: "API tạo ảnh",
  gemini_free: "Gemini miễn phí",
  cpu_storage: "CPU / lưu trữ (code, 0 đ AI)",
};
export function sourceOf(provider: string | null | undefined, kind: "text" | "image" | "session" = "text"): Source {
  if (kind === "session") return "claude_max";
  if (kind === "image") return provider === "gemini" ? "gemini_free" : "image_api";
  if (provider === "anthropic") return "anthropic_api";
  if (provider === "openai") return "openai_api";
  if (provider === "gemini") return "gemini_free";
  return "cpu_storage";
}

export type Pool = "ceo_dev" | "sales" | "marketing" | "design" | "training" | "reserve";
/** Tỷ trọng HOẠCH ĐỊNH nội bộ cho Max theo tuần. Nhà cung cấp không chia quota theo nhóm. */
export const MAX_PLAN_SHARE: Record<Exclude<Pool, "sales">, number> = { ceo_dev: 0.5, marketing: 0.2, design: 0.15, training: 0.1, reserve: 0.05 };

export type DataClass = "public" | "internal" | "internal_price" | "crm" | "personal";
export type Weight = "heavy" | "light";
export type OperatorMode = "auto" | "ceo_priority" | "saver" | "pause_background";
export type RmMode = "off" | "shadow" | "enforce";
/** Nhóm bật ENFORCE riêng (bật dần từng nhóm). */
export const ENFORCE_GROUPS = ["max", "api_background", "creative", "sales"] as const;
export type EnforceGroup = (typeof ENFORCE_GROUPS)[number];

export interface RmConfig {
  staleMinutes: number;              // snapshot Max quá hạn → ngừng batch Max nặng
  manualValidHours: number;          // nhập tay có hạn dùng
  weekTiers: { normal: number; reduce: number; nearDeadlineOnly: number }; // >60 bình thường, >40 giảm 30%, >25 chỉ gần hạn, ≤25 dừng P3–P5
  reduceFactor: number;              // 0.7 = giảm 30% khối lượng nền
  sessionReservePct: number;         // giữ 20% phiên 5 giờ cho việc trực tiếp
  maxBgPerHour: number;              // chống chạy bù ồ ạt sau reset
  concurrency: { heavy: number; light: number };
  nearDeadlineHours: number;
  fundAlertLevels: number[];         // 50/75/90/100 %
  fundOptionalStop: number;          // từ 90% ngừng tác vụ tùy chọn (P4–P5)
  maxRetries: number;                // tối đa 2 retry lỗi tạm thời, tính cả retry SDK
  maxRevisionRounds: number;         // ảnh: tối đa 2 vòng sửa
  libraryTargetDays: number;         // đủ 30 ngày thì dừng ảnh dự phòng
  windows: { ceoStart: number; ceoEnd: number; design: [number, number]; gptReview: [number, number]; fix: [number, number]; gptRecheck: [number, number]; reportAt: number };
  bgReserveVnd: Record<string, number>;   // dự phòng theo nguồn API (đ)
  p01ProtectVnd: Record<string, number>;  // bảo vệ P0/P1 theo nguồn API (đ, tới hết chu kỳ)
}

/** Giờ ghi dạng số thập phân (3.5 = 03:30), giờ Việt Nam. */
export const DEFAULT_CONFIG: RmConfig = {
  staleMinutes: 15,
  manualValidHours: 6,
  weekTiers: { normal: 60, reduce: 40, nearDeadlineOnly: 25 },
  reduceFactor: 0.7,
  sessionReservePct: 20,
  maxBgPerHour: 2,
  concurrency: { heavy: 1, light: 1 },
  nearDeadlineHours: 24,
  fundAlertLevels: [50, 75, 90, 100],
  fundOptionalStop: 90,
  maxRetries: 2,
  maxRevisionRounds: 2,
  libraryTargetDays: 30,
  windows: { ceoStart: 7, ceoEnd: 21, design: [22, 1], gptReview: [1, 2], fix: [3.5, 5], gptRecheck: [5, 5.5], reportAt: 6.5 },
  bgReserveVnd: { anthropic_api: 0, openai_api: 0 },
  p01ProtectVnd: { anthropic_api: 0, openai_api: 0 },
};

/** Gộp cấu hình đã lưu: chỉ nhận khóa đã biết, số hợp lệ. Không cho phép nới các mức bảo vệ quá mặc định an toàn. */
export function mergeConfig(raw: unknown): RmConfig {
  const c: RmConfig = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  if (!raw || typeof raw !== "object") return c;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
  const stale = num(r.staleMinutes, 1, 15); if (stale !== null) c.staleMinutes = stale;          // chỉ chặt hơn
  const man = num(r.manualValidHours, 0.25, 6); if (man !== null) c.manualValidHours = man;
  const res = num(r.sessionReservePct, 20, 80); if (res !== null) c.sessionReservePct = res;
  const ph = num(r.maxBgPerHour, 0, 2); if (ph !== null) c.maxBgPerHour = ph;
  for (const k of ["bgReserveVnd", "p01ProtectVnd"] as const) {
    const o = r[k];
    if (o && typeof o === "object") for (const [s, v] of Object.entries(o as Record<string, unknown>)) { const n = num(v, 0, 1e9); if (n !== null) c[k][s] = n; }
  }
  return c;
}

/** Giờ Việt Nam (số thập phân) của một mốc UTC. */
export function ictHour(d: Date): number {
  const t = new Date(d.getTime() + 7 * 3600_000);
  return t.getUTCHours() + t.getUTCMinutes() / 60;
}
export function ictDay(d: Date): string {
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}
const inRange = (h: number, [a, b]: [number, number]) => (a <= b ? h >= a && h < b : h >= a || h < b);

/** Mốc UTC kế tiếp có giờ VN = hour (thập phân), sau `from`. */
export function nextIctAt(from: Date, hour: number): Date {
  const ict = new Date(from.getTime() + 7 * 3600_000);
  const base = Date.UTC(ict.getUTCFullYear(), ict.getUTCMonth(), ict.getUTCDate()) - 7 * 3600_000 + Math.round(hour * 60) * 60_000;
  return new Date(base > from.getTime() ? base : base + 86_400_000);
}

export type WindowKind = "ceo_hours" | "design" | "gpt_review" | "fix" | "gpt_recheck" | "spare";
export function windowAt(d: Date, cfg: RmConfig = DEFAULT_CONFIG): WindowKind {
  const h = ictHour(d), w = cfg.windows;
  if (h >= w.ceoStart && h < w.ceoEnd) return "ceo_hours";
  if (inRange(h, w.design)) return "design";
  if (inRange(h, w.gptReview)) return "gpt_review";
  if (inRange(h, w.fix)) return "fix";
  if (inRange(h, w.gptRecheck)) return "gpt_recheck";
  return "spare";
}

/** Loại việc — dùng cho cửa sổ chạy và nhóm hoạch định. */
export type TaskType =
  | "ceo_direct" | "incident" | "sales_reply" | "crm_urgent" | "crm_care" | "content" | "creative_design" | "creative_review"
  | "creative_fix" | "library_fill" | "plan_7d" | "research" | "audit" | "exam" | "benchmark" | "learning" | "a01_session" | "other";

/** Cửa sổ cho phép việc Max nặng chạy nền (ngoài giờ CEO). Thiết kế 22–01, sửa 03:30–05, còn lại trống giữ dự phòng. */
export function maxHeavyWindowOk(type: TaskType, d: Date, cfg: RmConfig = DEFAULT_CONFIG): { ok: boolean; next: Date } {
  const w = windowAt(d, cfg);
  if (w === "ceo_hours") return { ok: false, next: nextIctAt(d, type === "creative_fix" ? cfg.windows.fix[0] : cfg.windows.design[0]) };
  if (type === "creative_design") return { ok: w === "design", next: nextIctAt(d, cfg.windows.design[0]) };
  if (type === "creative_fix") return { ok: w === "fix", next: nextIctAt(d, cfg.windows.fix[0]) };
  return { ok: true, next: d };
}

/** Cửa sổ GPT duyệt lô ảnh nền (01–02, 05–05:30). Duyệt do người bấm (P0/P2 gần hạn) không bị giới hạn. */
export function gptBatchWindowOk(d: Date, cfg: RmConfig = DEFAULT_CONFIG): { ok: boolean; next: Date } {
  const w = windowAt(d, cfg);
  if (w === "gpt_review" || w === "gpt_recheck") return { ok: true, next: d };
  const a = nextIctAt(d, cfg.windows.gptReview[0]), b = nextIctAt(d, cfg.windows.gptRecheck[0]);
  return { ok: false, next: a < b ? a : b };
}

const PURPOSE_P0 = new Set(["ceo_answer", "ceo_receipt", "chat_reply", "a01_native_chat", "a01_native_assign"]);
const PURPOSE_P1 = new Set(["sales_reply", "sales_draft", "care_urgent"]);
const PURPOSE_P5 = /^(exam_|judge$|grade$|benchmark|bench_|learning_|lesson_|eval_)/;
const PURPOSE_TYPE: [RegExp, TaskType][] = [
  [/^(exam_|judge$|grade$|eval_)/, "exam"], [/^bench/, "benchmark"], [/^(learning_|lesson_)/, "learning"],
  [/^sales_/, "sales_reply"], [/^care_urgent/, "crm_urgent"], [/^care_/, "crm_care"],
  [/^creative_(design|concept|brief|generate|edit)/, "creative_design"], [/^creative_review|^art_review/, "creative_review"], [/^creative_fix/, "creative_fix"],
  [/^creative_batch|^library_/, "library_fill"], [/^content_|^facebook_|^social_|^video_/, "content"], [/^(market_scan|article_research|prospect_|registry_)/, "research"],
  [/^a12_/, "audit"], [/^(strategy_|director_plan|consult_plan)/, "plan_7d"], [/^a01_v4_run|^a01_session/, "a01_session"],
];
export function taskTypeOf(purpose: string): TaskType {
  if (PURPOSE_P0.has(purpose)) return "ceo_direct";
  for (const [re, t] of PURPOSE_TYPE) if (re.test(purpose)) return t;
  return "other";
}
export function poolOf(type: TaskType, agentId: string): Pool {
  if (type === "sales_reply" || type === "crm_urgent" || agentId === "A01S") return "sales";
  if (type === "ceo_direct" || type === "incident") return "ceo_dev";
  if (agentId === "A13" || agentId === "A14" || type.startsWith("creative") || type === "library_fill") return "design";
  if (type === "exam" || type === "benchmark" || type === "learning") return "training";
  return "marketing";
}

export interface ClassifyInput {
  purpose: string;
  agentId: string;
  now: Date;
  task?: { created_by: string; creator_role?: string | null; due_at?: Date | null; workflow_id?: string | null; root_priority?: Priority | null } | null;
  actorRole?: string | null;          // người bấm trực tiếp (giao diện)
}
/** Ưu tiên do BACKEND xác định — không nhận P0/P1 từ phía gọi. Kế thừa ưu tiên của việc gốc (dependency bắt buộc). */
export function classify(i: ClassifyInput): { priority: Priority; taskType: TaskType; pool: Pool; reason: string } {
  const type = taskTypeOf(i.purpose);
  let p: Priority = "P3", reason = "mặc định việc nền";
  const due = i.task?.due_at ? i.task.due_at.getTime() - i.now.getTime() : null;
  if (i.actorRole === "ceo" || i.task?.creator_role === "ceo") { p = "P0"; reason = "CEO trực tiếp yêu cầu"; }
  else if (i.task?.workflow_id === "INCIDENT") { p = "P0"; reason = "sự cố nghiêm trọng"; }
  else if (PURPOSE_P0.has(i.purpose)) { p = "P0"; reason = "trao đổi trực tiếp với CEO"; }
  else if (PURPOSE_P1.has(i.purpose) || i.agentId === "A01S") { p = "P1"; reason = "khách đang chờ Sales AI"; }
  else if (PURPOSE_P5.test(i.purpose)) { p = "P5"; reason = "học tập / thi / benchmark"; }
  else if (type === "library_fill") { p = "P4"; reason = "bổ sung thư viện"; }
  else if (due !== null && due <= 24 * 3600_000) { p = "P2"; reason = "đến hạn trong 24 giờ"; }
  else if (i.actorRole && i.actorRole !== "viewer") { p = "P2"; reason = "người dùng KMC bấm trực tiếp"; }
  else if (due !== null && due <= 7 * 24 * 3600_000) { p = "P3"; reason = "chuẩn bị trong 7 ngày"; }
  else if (due !== null) { p = "P4"; reason = "hạn xa hơn 7 ngày"; }
  if (i.task?.root_priority && pRank(i.task.root_priority) < pRank(p)) { p = i.task.root_priority; reason += ` → kế thừa ${p} của việc gốc`; }
  return { priority: p, taskType: type, pool: poolOf(type, i.agentId), reason };
}
