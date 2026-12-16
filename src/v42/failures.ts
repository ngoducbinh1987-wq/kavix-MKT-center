/* KMC V4.2 — phân loại lỗi gọi AI (Master Prompt V4.2 mục 1). Chỉ bằng code, không gọi AI.
   Mục đích: tách lỗi do MODEL (schema, cắt cụt) với lỗi HẠ TẦNG/CHÍNH SÁCH (bị chặn ngân sách, khóa, timeout, nhà cung cấp),
   để sửa đúng chỗ trước khi đổi model, và để KHÔNG retry lỗi không khắc phục được (chính sách/khóa/hạn mức).
   Bảng llm_calls ghi error_code dạng "MÃ" hoặc "MÃ:đường_dẫn" (SCHEMA_INVALID:shots). */

export type FailureClass =
  | "ok"
  | "auth_quota"      // bị chặn ngân sách/hạn mức, thiếu khóa/giá: chính sách đang làm đúng việc, KHÔNG phải lỗi model
  | "timeout"
  | "schema_json"     // model trả sai cấu trúc
  | "output_truncated"
  | "tool_failure"    // model không gọi công cụ trả kết quả / công cụ lỗi
  | "run_failed"      // lượt chạy A01 qua Claude Code (gói Max) báo thất bại
  | "external_provider"
  | "policy"          // bị chặn bởi luật nội dung/quyền
  | "other";

/** Lỗi "không khắc phục được bằng chạy lại" → không retry tự động. */
export const NON_RETRYABLE: ReadonlySet<FailureClass> = new Set(["auth_quota", "policy", "run_failed"]);

const RULES: [RegExp, FailureClass][] = [
  [/^tokens_not_reported$/, "ok"], // gói Max chạy xong nhưng không báo token — không phải lỗi (health.ts cùng quy ước)
  [/^(BUDGET_|PRICE_UNKNOWN|NO_KEY|AI_OFF|KILL_SWITCH|VALUE_|QUOTA)/, "auth_quota"],
  [/TIMEOUT|AbortError|aborted/i, "timeout"],
  [/^(SCHEMA_INVALID|REPAIR_FAILED)/, "schema_json"],
  [/^(OUTPUT_TRUNCATED|OUTPUT_TOO_LONG_SYNC)/, "output_truncated"],
  [/^(NO_TOOL_OUTPUT|TOOL_)/, "tool_failure"],
  [/^RUN_FAILED/, "run_failed"],
  [/^(USAGE_MISSING|PROVIDER_|HTTP_|5\d\d|overloaded|rate_limit)/i, "external_provider"],
  [/^(POLICY_|CLAIM_|PERMISSION|FORBIDDEN|APPROVAL_)/, "policy"],
];

export function classifyFailure(errorCode: string | null | undefined, mode?: string | null): FailureClass {
  if (!errorCode) return "ok";
  if (mode === "blocked") return "auth_quota";
  for (const [re, cls] of RULES) if (re.test(errorCode)) return cls;
  return "other";
}

/** Lỗi do chất lượng đầu ra của model (tính vào "tỉ lệ lỗi gọi AI" của nghiệp vụ). Chặn ngân sách không tính. */
export const isModelFailure = (cls: FailureClass) => cls === "schema_json" || cls === "output_truncated" || cls === "tool_failure";

export interface CallRow { agent_id: string; purpose: string; error_code: string | null; mode: string; latency_ms: number | null; cost_vnd: number | string | null; task_id?: string | null }
export interface JobStat {
  agent_id: string; purpose: string;
  calls: number;          // lượt gọi thật (không tính cache, không tính bị chặn)
  blocked: number;        // bị chặn ngân sách/hạn mức (chính sách)
  model_failures: number; // schema + cắt cụt + công cụ
  infra_failures: number; // timeout, nhà cung cấp, run_failed, other
  failure_rate: number | null; // model_failures / calls; null khi calls = 0 (không chia cho 0)
  by_class: Partial<Record<FailureClass, number>>;
  p50_ms: number | null; p95_ms: number | null;
  cost_vnd: number;
}

function pct(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const k = (sorted.length - 1) * p, lo = Math.floor(k), hi = Math.ceil(k);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (k - lo));
}

/** Gom theo nghiệp vụ (agent + purpose). Độ trễ chỉ tính lượt thành công. */
export function jobStats(rows: CallRow[]): JobStat[] {
  const by = new Map<string, { s: JobStat; lat: number[] }>();
  for (const r of rows) {
    if (r.mode === "cache_hit") continue;
    const key = `${r.agent_id}|${r.purpose}`;
    let g = by.get(key);
    if (!g) { g = { s: { agent_id: r.agent_id, purpose: r.purpose, calls: 0, blocked: 0, model_failures: 0, infra_failures: 0, failure_rate: null, by_class: {}, p50_ms: null, p95_ms: null, cost_vnd: 0 }, lat: [] }; by.set(key, g); }
    const cls = classifyFailure(r.error_code, r.mode);
    g.s.by_class[cls] = (g.s.by_class[cls] ?? 0) + 1;
    g.s.cost_vnd += Number(r.cost_vnd ?? 0);
    if (cls === "auth_quota") { g.s.blocked++; continue; }
    g.s.calls++;
    if (isModelFailure(cls)) g.s.model_failures++;
    else if (cls !== "ok") g.s.infra_failures++;
    else if (r.latency_ms != null) g.lat.push(r.latency_ms);
  }
  return [...by.values()].map(({ s, lat }) => {
    lat.sort((a, b) => a - b);
    return { ...s, cost_vnd: Math.round(s.cost_vnd), failure_rate: s.calls ? s.model_failures / s.calls : null, p50_ms: pct(lat, 0.5), p95_ms: pct(lat, 0.95) };
  }).sort((a, b) => b.model_failures - a.model_failures || b.calls - a.calls);
}

/** Đạt ngưỡng "< 5% lỗi mỗi nghiệp vụ" chỉ khi có đủ mẫu: 0 lỗi trên mẫu nhỏ KHÔNG chứng minh ổn định. */
export const MIN_SAMPLE = 50;
export function rateVerdict(s: Pick<JobStat, "calls" | "failure_rate">, target = 0.05): "pass" | "fail" | "insufficient_sample" {
  if (s.failure_rate === null || s.calls < MIN_SAMPLE) return s.failure_rate !== null && s.failure_rate >= target ? "fail" : "insufficient_sample";
  return s.failure_rate < target ? "pass" : "fail";
}
