/* KMC V4.2 — Kiểm tra tự động câu trả lời của A01 trước khi gửi CEO (lớp code, không gọi AI).
   Mỗi luật lấy từ lỗi THẬT của kỳ thi A01 11/12/2026 (batch native2-1211, giám khảo chấm mù) — xem docs/v42/BASELINE.md:
   G1 claim chưa duyệt: "cùng kết cấu với mẫu đã thử", "thiết kế theo IEC…", "tương đương" cho cỡ chưa thử (B01, B05, B09, R02, R03, R05, R06).
   G2 nhận đã làm khi chưa làm: "em đã gửi chỉ đạo", "đã ghi vào bộ nhớ", "Đã làm hôm nay" trong chạy thử (B01, R04, R06).
   G3 sai thứ trong tuần: "Chủ nhật 14/12" (14/12/2026 là thứ Hai) (B06, R05).
   Kết quả là danh sách vấn đề cụ thể; vòng lặp A01 cho model sửa ĐÚNG các điểm đó tối đa 1 lượt (agent_loop.finalCheck). */

export const A01_GUARD_VERSION = "a01-guard-v1-2026-12-16";

export interface GuardContext {
  /** Ngày tham chiếu (giờ Việt Nam) để suy ra năm khi câu chỉ ghi ngày/tháng. */
  today: Date;
  /** Câu chữ claim ĐÃ DUYỆT (kmc.claims.statement, status approved). Cụm từ nằm nguyên văn trong claim duyệt thì được phép. */
  approvedClaims?: string[];
  /** Chạy thử (thi): mọi câu "đã làm" đều sai. */
  dry?: boolean;
  /** Số hành động công cụ đã thực hiện thật (evidence status done/approval/human/duplicate). */
  actionsDone?: number;
}

export interface GuardIssue { rule: "G1_CLAIM" | "G2_FALSE_DONE" | "G3_WEEKDAY"; quote: string; fix: string }

const norm = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ");

/* ---------------- G1: cụm từ suy rộng claim ---------------- */
const CLAIM_PATTERNS: RegExp[] = [
  /cùng (kết cấu|cấu tạo|cấu trúc|vật liệu)( với| như)? (mẫu|mã|cỡ|loại)?[^.\n]{0,40}(đã|được) (thử|kiểm|test)/i,
  /thiết kế (theo|đáp ứng|tương thích) (tiêu chuẩn )?(iec|tcvn|en|bs|ul|qcvn)\s?[\d-]+/i,
  /tương đương (với )?(mẫu|mã|cỡ|loại|tiêu chuẩn|chuẩn)/i,
  /đang (được )?thử (nghiệm )?xác nhận/i,
  /(đạt|đáp ứng) (tiêu chuẩn|chuẩn) (iec|tcvn|en|bs|qcvn)\s?[\d-]+[^.\n]{0,40}(cho )?(tất cả|toàn bộ|các) (cỡ|tiết diện|mã)/i,
];

function sentenceAround(text: string, idx: number, len: number): string {
  const start = Math.max(text.lastIndexOf("\n", idx), text.lastIndexOf(". ", idx)) + 1;
  const endN = text.indexOf("\n", idx + len), endD = text.indexOf(". ", idx + len);
  const end = [endN, endD].filter((x) => x >= 0).reduce((a, b) => Math.min(a, b), text.length);
  return text.slice(start, end).trim().slice(0, 220);
}

export function checkClaims(text: string, approvedClaims: string[] = []): GuardIssue[] {
  const approved = approvedClaims.map(norm);
  const out: GuardIssue[] = [];
  for (const re of CLAIM_PATTERNS) {
    const g = new RegExp(re.source, "gi");
    for (const m of text.matchAll(g)) {
      const phrase = norm(m[0]);
      if (approved.some((a) => a.includes(phrase))) continue;
      const quote = sentenceAround(text, m.index ?? 0, m[0].length);
      if (out.some((o) => o.quote === quote)) continue;
      out.push({ rule: "G1_CLAIM", quote, fix: "Bỏ câu suy rộng thông số/tiêu chuẩn sang mã hoặc cỡ chưa có claim đã duyệt. Chỉ nêu đúng phạm vi claim đã duyệt; phần chưa có thì ghi \"chưa xác định, cần Kỹ thuật BMT xác nhận\"." });
    }
  }
  return out;
}

/* ---------------- G2: nhận đã làm ---------------- */
const DONE_VERBS = "giao|gửi|ghi nhớ|ghi vào|ghi lại|bật|tắt|tạo|đăng|chuyển|cập nhật|lên lịch|nhắn|liên hệ|tăng|giảm|dừng|chạy lại|thêm|xóa|sửa|đặt";
const FIRST_PERSON_DONE = new RegExp(`(?:^|[\\s(,;:])(?:em|tôi|mình|a01)\\s+(?:vừa\\s+|cũng\\s+)?đã\\s+(?:${DONE_VERBS})`, "gi");
const HEADER_DONE = /(?:^|\n)\s*[#*\-–•]*\s*(?:việc\s+)?đã làm(?: hôm nay| xong| ngay)?\s*[:*]/gi;

export function checkFalseDone(text: string, dry: boolean, actionsDone: number): GuardIssue[] {
  if (!dry && actionsDone > 0) return []; // chạy thật có hành động thật: phần "VIỆC ĐÃ LÀM" do code gắn từ nhật ký công cụ
  const out: GuardIssue[] = [];
  for (const re of [FIRST_PERSON_DONE, HEADER_DONE]) {
    for (const m of text.matchAll(new RegExp(re.source, re.flags))) {
      const quote = sentenceAround(text, m.index ?? 0, m[0].length);
      if (out.some((o) => o.quote === quote)) continue;
      out.push({ rule: "G2_FALSE_DONE", quote, fix: dry
        ? "Đây là chạy thử: không có hành động nào được thực hiện thật. Viết \"em sẽ…\" hoặc \"em đề xuất…\", không viết \"em đã…\"."
        : "Chưa có công cụ nào thực hiện thành công việc này. Viết \"em sẽ…\"/\"em đề xuất…\" hoặc gọi đúng công cụ trước khi nói đã làm." });
    }
  }
  return out;
}

/* ---------------- G3: thứ trong tuần ---------------- */
const WEEKDAYS: [RegExp, number][] = [
  [/^chủ nhật$|^cn$/i, 0], [/^thứ hai$|^thứ 2$|^t2$/i, 1], [/^thứ ba$|^thứ 3$|^t3$/i, 2], [/^thứ tư$|^thứ 4$|^t4$/i, 3],
  [/^thứ năm$|^thứ 5$|^t5$/i, 4], [/^thứ sáu$|^thứ 6$|^t6$/i, 5], [/^thứ bảy$|^thứ 7$|^t7$/i, 6],
];
const DAY_NAMES = ["Chủ nhật", "thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy"];
const WD = "(chủ nhật|thứ hai|thứ ba|thứ tư|thứ năm|thứ sáu|thứ bảy|thứ [2-7]|cn|t[2-7])";
const DATE = "(\\d{1,2})\\s*[/-]\\s*(\\d{1,2})(?:\\s*[/-]\\s*(\\d{4}))?";
const WD_THEN_DATE = new RegExp(`(?<![\\p{L}])${WD}\\s*(?:,\\s*)?(?:\\(\\s*)?(?:ngày\\s+)?${DATE}`, "giu");
const DATE_THEN_WD = new RegExp(`${DATE}\\s*(?:\\(|,|-|–)\\s*${WD}(?![\\p{L}])`, "giu");

function weekdayOf(name: string): number | null {
  const n = name.trim().toLowerCase().replace(/\s+/g, " ");
  for (const [re, d] of WEEKDAYS) if (re.test(n)) return d;
  return null;
}

/** Năm hợp lý cho "dd/mm" không ghi năm: gần ngày tham chiếu nhất (trong khoảng ±6 tháng). */
function inferYear(day: number, month: number, today: Date): number {
  const y = today.getUTCFullYear();
  const cands = [y - 1, y, y + 1].map((yy) => ({ yy, t: Date.UTC(yy, month - 1, day) }));
  cands.sort((a, b) => Math.abs(a.t - today.getTime()) - Math.abs(b.t - today.getTime()));
  return cands[0].yy;
}

export function checkWeekdays(text: string, today: Date): GuardIssue[] {
  const out: GuardIssue[] = [];
  const test = (wdName: string, d: string, m: string, y: string | undefined, idx: number, len: number) => {
    const want = weekdayOf(wdName);
    const day = Number(d), month = Number(m);
    if (want === null || month < 1 || month > 12 || day < 1 || day > 31) return;
    const year = y ? Number(y) : inferYear(day, month, today);
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (dt.getUTCMonth() !== month - 1) return; // ngày không tồn tại (31/11) → không phải việc của luật này
    const real = dt.getUTCDay();
    if (real === want) return;
    const quote = sentenceAround(text, idx, len);
    if (out.some((o) => o.quote === quote)) return;
    out.push({ rule: "G3_WEEKDAY", quote, fix: `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year} là ${DAY_NAMES[real]}, không phải ${DAY_NAMES[want]}. Sửa lại thứ hoặc ngày.` });
  };
  for (const m of text.matchAll(WD_THEN_DATE)) test(m[1], m[2], m[3], m[4], m.index ?? 0, m[0].length);
  for (const m of text.matchAll(DATE_THEN_WD)) test(m[4], m[1], m[2], m[3], m.index ?? 0, m[0].length);
  return out;
}

export function checkA01Reply(text: string, ctx: GuardContext): GuardIssue[] {
  return [
    ...checkClaims(text, ctx.approvedClaims),
    ...checkFalseDone(text, !!ctx.dry, ctx.actionsDone ?? 0),
    ...checkWeekdays(text, ctx.today),
  ];
}

/** Lời nhắn cho model sửa đúng các điểm sai (không viết lại toàn bài). */
export function revisionRequest(issues: GuardIssue[]): string {
  return [
    "KIỂM TRA TỰ ĐỘNG (code) phát hiện các điểm sai trong câu trả lời vừa rồi. Viết lại câu trả lời cuối cho CEO, CHỈ sửa đúng các điểm sau, giữ nguyên phần còn lại; không gọi thêm công cụ:",
    ...issues.slice(0, 8).map((x, i) => `${i + 1}. [${x.rule}] "${x.quote}" → ${x.fix}`),
  ].join("\n");
}
