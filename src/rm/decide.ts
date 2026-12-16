/* Điểm quyết định dùng chung (thuần, không DB, đồng hồ truyền vào) — RUN / DEFER / BLOCK / HUMAN_HANDOFF.
   Thứ tự: quyền + loại dữ liệu → dừng khẩn / chế độ vận hành → việc trùng → khả năng provider → thời hạn → quota → ngân sách → đồng thời.
   Không bao giờ đổi provider/model (không tự chuyển Max → API, không đổi hãng duyệt ảnh). Không cấp thêm quyền hay ngân sách. */
import { DEFAULT_CONFIG, isBackground, maxHeavyWindowOk, gptBatchWindowOk, nextIctAt, type DataClass, type OperatorMode, type Pool, type Priority, type RmConfig, type Source, type TaskType, type Weight, pRank } from "./policy";
import { usable, type MaxState } from "./quota";

export type DecisionKind = "RUN" | "DEFER" | "BLOCK" | "HUMAN_HANDOFF";

export interface JobRequest {
  jobId: string;
  idempotencyKey: string;
  agentId: string;
  purpose: string;
  taskType: TaskType;
  priority: Priority;
  pool: Pool;
  deadline: Date | null;
  dataClass: DataClass;
  source: Source;
  provider: string | null;
  model: string | null;
  weight: Weight;
  estCostVnd: number;           // gồm token ra tối đa, ảnh, công cụ, lượt sửa, retry
  retryCount?: number;          // đã thử lại (gồm retry SDK)
  revisionRound?: number;       // ảnh: vòng sửa thứ mấy
  batch?: boolean;              // việc nền theo lô (cửa sổ đêm)
  reviewEstVnd?: number;        // ảnh mới: chi phí lượt GPT duyệt phải dự trù trước
}

export interface Fund { scope: string; limit: number | null; used: number; remaining: number | null }

export interface RmState {
  now: Date;
  cfg?: RmConfig;
  operator: OperatorMode;
  emergency: { active: boolean; scope: string; reason: string } | null;
  duplicateInflight: boolean;
  providerReady: boolean;
  providerWhy?: string;
  priceKnown: boolean;
  creditsOnlyRequired?: boolean;
  creditsOnlyVerified?: boolean;
  max?: MaxState;
  ceoExpectedPct?: number;      // nhu cầu CEO dự kiến tới mốc reset
  reservedPct?: number;         // tải Max đã giữ chỗ
  maxBgLastHour?: number;
  bgVolume?: { done: number; planned: number };
  fund?: Fund | null;           // quỹ áp cho việc này (nền: hạn mức nền ngày; P1: quỹ Sales; P0: trần ngày/tháng)
  reviewFund?: Fund | null;     // quỹ A14 (GPT duyệt)
  libraryDaysCovered?: number | null;
  running: { heavy: number; light: number };
}

export interface Check { step: string; ok: boolean; note: string }
export interface Decision { decision: DecisionKind; reasonCode: string; explanation: string; nextCheckAt: Date | null; checks: Check[] }

const min = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);
const FORBIDDEN_FREE: DataClass[] = ["crm", "internal_price", "personal"];

export function decide(job: JobRequest, s: RmState): Decision {
  const cfg = s.cfg ?? DEFAULT_CONFIG;
  const checks: Check[] = [];
  const bg = isBackground(job.priority);
  const p1 = job.priority === "P1";
  const near = job.deadline !== null && job.deadline.getTime() - s.now.getTime() <= cfg.nearDeadlineHours * 3600_000;
  const out = (decision: DecisionKind, reasonCode: string, explanation: string, nextCheckAt: Date | null = null): Decision => ({ decision, reasonCode, explanation, nextCheckAt, checks });
  // P1 không bao giờ nhận câu trả lời bịa: thiếu tài nguyên → chuyển Sales, lưu trạng thái.
  const stop = (code: string, why: string) => (p1 ? out("HUMAN_HANDOFF", code, `${why} — chuyển nhân viên Sales xử lý, đã lưu trạng thái hội thoại.`) : out("BLOCK", code, why));
  const tomorrow = nextIctAt(s.now, 0.1);

  // 1) quyền + loại dữ liệu + giới hạn chính sách
  if (job.source === "gemini_free" && FORBIDDEN_FREE.includes(job.dataClass)) {
    checks.push({ step: "quyen", ok: false, note: job.dataClass });
    return stop("DATA_CLASS_FORBIDDEN", `Dữ liệu loại "${job.dataClass}" (CRM, giá nội bộ, cá nhân) không được gửi sang Gemini miễn phí`);
  }
  if ((job.retryCount ?? 0) > cfg.maxRetries) { checks.push({ step: "quyen", ok: false, note: "retry" }); return stop("RETRY_LIMIT", `Đã thử lại ${job.retryCount} lần (tối đa ${cfg.maxRetries}, tính cả retry SDK) — dừng, cần người xem nguyên nhân`); }
  if ((job.revisionRound ?? 0) > cfg.maxRevisionRounds) { checks.push({ step: "quyen", ok: false, note: "revision" }); return out("BLOCK", "REVISION_LIMIT", `Ảnh đã qua ${cfg.maxRevisionRounds} vòng sửa — dừng, chuyển người duyệt quyết định`); }
  checks.push({ step: "quyen", ok: true, note: job.dataClass });

  // 2) dừng khẩn + chế độ vận hành
  const e = s.emergency;
  if (e?.active && (e.scope === "all" || e.scope === "ai" || e.scope === `source:${job.source}` || e.scope === `pool:${job.pool}` || (e.scope === "background" && bg))) {
    checks.push({ step: "dung_khan", ok: false, note: e.scope });
    return stop("EMERGENCY_STOP", `Dừng khẩn đang bật (phạm vi ${e.scope}${e.reason ? `: ${e.reason}` : ""}) — chặn lệnh gọi mới`);
  }
  checks.push({ step: "dung_khan", ok: true, note: "không" });
  if (bg && s.operator === "pause_background") { checks.push({ step: "che_do", ok: false, note: s.operator }); return out("DEFER", "MODE_PAUSE_BACKGROUND", "CEO đã tạm dừng việc nền — chờ bấm Tiếp tục", min(s.now, 15)); }
  if (bg && s.operator === "ceo_priority" && (job.source === "claude_max" || (job.weight === "heavy" && job.source === "anthropic_api"))) {
    checks.push({ step: "che_do", ok: false, note: s.operator });
    return out("DEFER", "MODE_CEO_PRIORITY", "Đang Ưu tiên CEO — hoãn việc nền dùng chung tài nguyên với CEO (đã lưu checkpoint)", min(s.now, 30));
  }
  if (s.operator === "saver" && (pRank(job.priority) >= 4 || (job.priority === "P3" && !near))) {
    checks.push({ step: "che_do", ok: false, note: s.operator });
    return out("DEFER", "MODE_SAVER", "Chế độ Tiết kiệm — chỉ chạy việc P0–P2 và việc P3 gần hạn", tomorrow);
  }
  checks.push({ step: "che_do", ok: true, note: s.operator });

  // 3) việc trùng (cùng khóa đang chạy/giữ chỗ) — không gửi tin, đăng bài, tạo ảnh trùng
  if (s.duplicateInflight) { checks.push({ step: "trung", ok: false, note: job.idempotencyKey.slice(0, 24) }); return out("BLOCK", "DUPLICATE_INFLIGHT", "Cùng việc (cùng khóa idempotency) đang chạy — không chạy lần hai"); }
  checks.push({ step: "trung", ok: true, note: "không" });

  // 4) khả năng provider + giá
  if (!s.providerReady) { checks.push({ step: "provider", ok: false, note: s.providerWhy ?? "" }); return stop("PROVIDER_UNAVAILABLE", `Nhà cung cấp chưa sẵn sàng${s.providerWhy ? `: ${s.providerWhy}` : ""}`); }
  const paid = job.source === "anthropic_api" || job.source === "openai_api" || job.source === "image_api";
  if (paid && !s.priceKnown) { checks.push({ step: "provider", ok: false, note: "giá" }); return stop("PRICE_UNKNOWN", "Chưa có giá trần đã xác minh — không tự chạy tác vụ tốn tiền"); }
  if (s.creditsOnlyRequired && !s.creditsOnlyVerified) { checks.push({ step: "provider", ok: false, note: "credits" }); return out("BLOCK", "CREDITS_MODE_UNVERIFIED", "Việc yêu cầu chỉ dùng credits nhưng chưa xác minh tổ chức API không có số dư mua thêm/auto-reload — chặn job mới"); }
  checks.push({ step: "provider", ok: true, note: `${job.provider ?? "-"}/${job.model ?? "-"}` });

  // 5) thời hạn + nhu cầu thật
  if (job.taskType === "library_fill" && s.libraryDaysCovered != null && s.libraryDaysCovered >= cfg.libraryTargetDays) {
    checks.push({ step: "thoi_han", ok: false, note: `${s.libraryDaysCovered} ngày` });
    return out("DEFER", "LIBRARY_ENOUGH", `Thư viện đã đủ ${s.libraryDaysCovered} ngày (mục tiêu ${cfg.libraryTargetDays}) — dừng ảnh dự phòng, không tạo việc chỉ để tiêu quota`, tomorrow);
  }
  if (bg && job.batch && job.taskType === "creative_review" && !near) {
    const w = gptBatchWindowOk(s.now, cfg);
    if (!w.ok) { checks.push({ step: "thoi_han", ok: false, note: "cửa sổ GPT" }); return out("DEFER", "OUTSIDE_WINDOW", "Lô GPT duyệt ảnh chạy trong cửa sổ 01–02 h / 05–05:30 h", w.next); }
  }
  checks.push({ step: "thoi_han", ok: true, note: job.deadline ? (near ? "gần hạn" : "còn hạn") : "không hạn" });

  // 6) quota Max — chỉ áp cho việc nền dùng Max; Max hết KHÔNG tự chuyển sang API
  if (job.source === "claude_max" && bg) {
    const m = s.max;
    if (!m || !usable(m.five) || !usable(m.week)) {
      const w = !m ? "chưa có số đo" : [m.five, m.week].filter((x) => !usable(x)).map((x) => `${x.window === "five_hour" ? "phiên 5 giờ" : "tuần"}: ${x.why || x.origin}`).join("; ");
      checks.push({ step: "quota", ok: false, note: w });
      return out("DEFER", "QUOTA_UNKNOWN", `Không có số đo Max còn hiệu lực (${w}) — ngừng khởi chạy batch Max nặng, không chuyển sang API`, min(s.now, cfg.staleMinutes));
    }
    if (job.weight === "heavy") {
      const w = maxHeavyWindowOk(job.taskType, s.now, cfg);
      if (!w.ok && !(near && job.priority === "P2")) { checks.push({ step: "quota", ok: false, note: "cửa sổ" }); return out("DEFER", "OUTSIDE_WINDOW", "07–21 h ưu tiên CEO, batch Max nặng chỉ chạy trong cửa sổ đêm đã định", w.next); }
    }
    const extra = (s.ceoExpectedPct ?? 0) + (s.reservedPct ?? 0);
    const sess = m.five.remainingPct! - extra, week = m.week.remainingPct! - extra;
    const afterReset = (d: Date | null) => min(d ?? s.now, 5);
    if (sess <= cfg.sessionReservePct) {
      checks.push({ step: "quota", ok: false, note: `phiên còn ${sess}%` });
      return out("DEFER", "SESSION_RESERVE", `Phiên 5 giờ còn ${Math.max(0, sess)}% (đã trừ nhu cầu CEO/giữ chỗ) ≤ ${cfg.sessionReservePct}% giữ cho việc trực tiếp — hoãn tới sau mốc reset và có số đo mới`, afterReset(m.five.resetsAt));
    }
    const t = cfg.weekTiers;
    if (week <= t.nearDeadlineOnly && pRank(job.priority) >= 3) {
      checks.push({ step: "quota", ok: false, note: `tuần còn ${week}%` });
      return out("DEFER", "WEEK_LOW", `Max tuần còn ${week}% ≤ ${t.nearDeadlineOnly}% — dừng P3–P5 dùng Max`, afterReset(m.week.resetsAt));
    }
    if (week <= t.reduce && week > t.nearDeadlineOnly && !near) {
      checks.push({ step: "quota", ok: false, note: `tuần còn ${week}%` });
      return out("DEFER", "WEEK_NEAR_DEADLINE_ONLY", `Max tuần còn ${week}% (${t.nearDeadlineOnly}–${t.reduce}%) — chỉ làm việc gần hạn`, tomorrow);
    }
    if (week <= t.normal && week > t.reduce && s.bgVolume && s.bgVolume.done >= Math.floor(s.bgVolume.planned * cfg.reduceFactor)) {
      checks.push({ step: "quota", ok: false, note: `tuần còn ${week}%` });
      return out("DEFER", "WEEK_REDUCED", `Max tuần còn ${week}% (${t.reduce}–${t.normal}%) — đã đủ 70% khối lượng nền hôm nay`, tomorrow);
    }
    if ((s.maxBgLastHour ?? 0) >= cfg.maxBgPerHour) {
      checks.push({ step: "quota", ok: false, note: "nhịp" });
      return out("DEFER", "BURST_LIMIT", `Đã chạy ${s.maxBgLastHour} việc Max nền trong 1 giờ — không chạy bù ồ ạt`, min(s.now, 30));
    }
    checks.push({ step: "quota", ok: true, note: `phiên ${sess}%, tuần ${week}%` });
  } else checks.push({ step: "quota", ok: true, note: job.source === "claude_max" ? "việc trực tiếp, không chặn" : "không dùng Max" });

  // 7) ngân sách (nguồn API)
  if (paid) {
    const f = s.fund;
    if (f && f.limit !== null) {
      const pct = f.limit > 0 ? ((f.used) / f.limit) * 100 : 100;
      if (f.remaining !== null && (f.remaining <= 0 || pct >= 100)) {
        checks.push({ step: "ngan_sach", ok: false, note: `${f.scope} 100%` });
        if (bg) return out("DEFER", "FUND_EXHAUSTED", `Quỹ ${f.scope} đã dùng hết — chặn giữ chỗ mới, chờ kỳ sau`, tomorrow);
        return stop("FUND_EXHAUSTED", `Quỹ ${f.scope} đã dùng hết`);
      }
      if (f.remaining !== null && job.estCostVnd > f.remaining) {
        checks.push({ step: "ngan_sach", ok: false, note: `${f.scope} còn ${f.remaining}` });
        if (bg) return out("DEFER", "BG_ALLOWANCE", `Ước tính ${job.estCostVnd} đ > hạn mức còn lại ${f.remaining} đ của ${f.scope} — không dùng phần bảo vệ khách/CEO`, tomorrow);
        return stop("FUND_INSUFFICIENT", `Ước tính ${job.estCostVnd} đ > còn lại ${f.remaining} đ của ${f.scope}`);
      }
      if (pct >= cfg.fundOptionalStop && pRank(job.priority) >= 4) {
        checks.push({ step: "ngan_sach", ok: false, note: `${f.scope} ${Math.round(pct)}%` });
        return out("DEFER", "FUND_90_OPTIONAL", `Quỹ ${f.scope} đã dùng ${Math.round(pct)}% — ngừng tác vụ tùy chọn`, tomorrow);
      }
    }
    if (job.reviewEstVnd && job.reviewEstVnd > 0) {
      const r = s.reviewFund;
      if (!r || r.remaining === null || r.remaining < job.reviewEstVnd) {
        checks.push({ step: "ngan_sach", ok: false, note: "quỹ GPT duyệt" });
        if (bg) return out("DEFER", "REVIEW_NOT_FUNDED", "Chưa đủ quỹ cho lượt GPT duyệt ảnh — không tạo ảnh mới (ảnh chưa duyệt không được đăng)", tomorrow);
        return out("BLOCK", "REVIEW_NOT_FUNDED", "Chưa đủ quỹ cho lượt GPT duyệt ảnh — không tạo ảnh mới");
      }
    }
    checks.push({ step: "ngan_sach", ok: true, note: f ? `${f.scope} còn ${f.remaining ?? "?"}` : "trần ngày/tháng kiểm ở giữ chỗ" });
  } else checks.push({ step: "ngan_sach", ok: true, note: "không tốn tiền API" });

  // 8) đồng thời — chỉ việc nền; luồng trực tiếp (P0/P1) có công suất riêng
  if (bg) {
    const cap = job.weight === "heavy" ? cfg.concurrency.heavy : cfg.concurrency.light;
    const cur = job.weight === "heavy" ? s.running.heavy : s.running.light;
    if (cur >= cap) { checks.push({ step: "dong_thoi", ok: false, note: `${cur}/${cap}` }); return out("DEFER", job.weight === "heavy" ? "CONCURRENCY_HEAVY" : "CONCURRENCY_LIGHT", `Đang có ${cur} việc nền ${job.weight === "heavy" ? "nặng" : "nhẹ"} (tối đa ${cap})`, min(s.now, 5)); }
  }
  checks.push({ step: "dong_thoi", ok: true, note: `${s.running.heavy} nặng / ${s.running.light} nhẹ` });

  return out("RUN", "OK", `Cho chạy (${job.priority}, ${job.source}${near ? ", gần hạn" : ""})`);
}
