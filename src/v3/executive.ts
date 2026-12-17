/* CEO Executive Dashboard V2 (route "/", 17/12/2026) — số liệu bổ sung + quy tắc hiển thị. Chỉ SQL/code, KHÔNG gọi AI, không ghi dữ liệu.
   - CRM: đếm bằng một câu SQL tổng hợp, ĐÚNG định nghĩa của CRM V2 (src/crm/screen.ts: isOpen, matchQuick late/waiting) và đúng phạm vi quyền
     (crmScope/leadVisibleSql) → số trên Tổng quan = số trên /crm/leads. Không tải toàn bộ khách để đếm.
   - Hàng đợi "Việc cần điều hành": chỉ đọc + điều hướng, quy tắc cố định (không LLM). Duyệt/giao việc vẫn qua trang gốc và guard cũ.
   - Không có dữ liệu → null (hiện "Chưa xác định"/N/A), không thay bằng 0. */
import type { PoolClient } from "pg";
import { crmScope, leadVisibleSql, type Viewer } from "@/crm/access";
import { STAGE_GROUPS } from "@/crm/screen";
import type { KpiRow } from "./ceo";

/** Các giai đoạn "cơ hội đang mở" — lấy từ CRM V2 (Mới/Tư vấn/Báo giá/Đàm phán), không tự định nghĩa lại. */
export const OPEN_STAGES = STAGE_GROUPS.filter((g) => ["moi", "tu_van", "bao_gia", "dam_phan"].includes(g.key)).flatMap((g) => g.stages);

export interface CrmCare { total: number; open: number; late: number; waiting: number }
/** Số khách trong phạm vi quyền (không gồm lead thử, hồ sơ đã gộp) — cùng tập với /crm/leads.
   late = hạn chăm sóc trước hôm nay (giờ VN), không tạm dừng, không từ chối liên hệ; waiting = khách nhắn sau lần liên hệ cuối, cơ hội đang mở. */
export async function crmCareCounts(c: PoolClient, v: Viewer): Promise<CrmCare> {
  const scope = await crmScope(c, v);
  const r = (await c.query(
    `select count(*)::int total,
            count(*) filter (where l.stage = any($3::text[]))::int open,
            count(*) filter (where l.next_care_at is not null and l.care_mode <> 'paused' and l.stage <> 'opted_out'
                               and (l.next_care_at at time zone 'Asia/Ho_Chi_Minh')::date < (now() at time zone 'Asia/Ho_Chi_Minh')::date)::int late,
            count(*) filter (where l.stage = any($3::text[]) and l.last_customer_reply_at is not null
                               and (l.last_contact_at is null or l.last_contact_at < l.last_customer_reply_at))::int waiting
       from kmc.leads l
      where l.merged_into is null and not l.is_test and ${leadVisibleSql("l", "$1", "$2")}`,
    [scope.salesOnly, v.userId, OPEN_STAGES],
  )).rows[0];
  return { total: r.total, open: r.open, late: r.late, waiting: r.waiting };
}

export interface NoticeGroup { kind: string; n: number; title: string; link: string | null; at: Date }
/** Thông báo CHƯA ĐỌC của chính người xem, gom theo loại (chỉ đọc — không đánh dấu đã đọc khi hiển thị). */
export async function unreadNoticeGroups(c: PoolClient, userId: string): Promise<{ total: number; groups: NoticeGroup[] }> {
  const groups = (await c.query(
    `select kind, count(*)::int n, (array_agg(title order by created_at desc))[1] title, (array_agg(link order by created_at desc))[1] link, max(created_at) at
       from kmc.notifications where user_id = $1 and read_at is null group by kind order by max(created_at) desc`, [userId],
  )).rows as NoticeGroup[];
  return { total: groups.reduce((s, g) => s + g.n, 0), groups };
}

/* ---------------- Mục tiêu tuần ---------------- */
export type GoalState = "done" | "behind" | "unset";
export interface GoalView extends KpiRow { pct: number | null; state: GoalState }
/** % thật (có thể > 100%, VD 5/2 = 250%); mục tiêu 0/không đặt → null, không chia 0, không tự hiện 100%.
   Thứ tự: chưa đạt (% thấp nhất trước) → chưa đặt mục tiêu → đã đạt. Không xếp mục đạt cao lên đầu. */
export function goalView(rows: KpiRow[]): GoalView[] {
  const out = rows.map((k): GoalView => {
    const pct = k.target > 0 ? Math.round((k.actual / k.target) * 100) : null;
    return { ...k, pct, state: pct === null ? "unset" : k.actual >= k.target ? "done" : "behind" };
  });
  const rank: Record<GoalState, number> = { behind: 0, unset: 1, done: 2 };
  return out.map((g, i) => ({ g, i })).sort((a, b) => rank[a.g.state] - rank[b.g.state] || (a.g.state === "behind" ? (a.g.pct ?? 0) - (b.g.pct ?? 0) : 0) || a.i - b.i).map((x) => x.g);
}

/* ---------------- Hàng đợi việc cần điều hành ---------------- */
export type ActionGroup = "ceo" | "sales" | "ai" | "notice";
export type ActionLevel = "critical" | "warning" | "info";
export interface ActionItem { id: string; group: ActionGroup; level: ActionLevel; title: string; detail: string; owner: string | null; due: string | null; href: string; badge: string }

export interface ActionInput {
  decisions: { id: string; summary: string; action_type: string; expires_at: Date | string; owner: string | null; typeLabel: string }[];
  crm: CrmCare | null;
  leadsMonth: number | null; qualifiedMonth: number | null;
  money: { month: number; month_cap: number | null; day: number; day_cap: number | null };
  team: { position_id: string; name: string; cost_month: number; month_cap_vnd: number; stuck_30d: number }[];
  wastePct: number | null;
  notices: { total: number; groups: NoticeGroup[] } | null;
  now?: Date;
}

const pctOf = (a: number, b: number | null) => (b && b > 0 ? Math.round((a / b) * 100) : null);
const vi = (n: number) => n.toLocaleString("vi-VN");

/** Quy tắc cố định, xếp: mức độ (nghiêm trọng → chú ý → thông tin) → nhóm (CEO duyệt → kinh doanh → AI → thông báo) → hạn gần nhất. */
export function buildActions(x: ActionInput): ActionItem[] {
  const now = (x.now ?? new Date()).getTime();
  const out: ActionItem[] = [];
  for (const a of x.decisions) {
    const left = new Date(a.expires_at).getTime() - now;
    out.push({ id: `ap-${a.id}`, group: "ceo", level: left < 24 * 3600_000 ? "critical" : "warning", title: a.summary, detail: a.typeLabel,
      owner: a.owner, due: new Date(a.expires_at).toISOString(), href: `/approvals/${a.id}`, badge: left < 24 * 3600_000 ? "Sắp hết hạn" : "CEO duyệt" });
  }
  if (x.crm) {
    const { late, waiting, total } = x.crm;
    if (late > 0) out.push({ id: "crm-late", group: "sales", level: "critical", title: `${vi(late)} khách CRM quá hạn chăm sóc`,
      detail: `${pctOf(late, total)}% trong ${vi(total)} hồ sơ CRM trong quyền xem · hạn chăm sóc trước hôm nay`, owner: "Sales", due: null, href: "/crm/leads?quick=late", badge: "Quá hạn" });
    if (waiting > 0) out.push({ id: "crm-waiting", group: "sales", level: "warning", title: `${vi(waiting)} khách đang chờ trả lời`,
      detail: "Khách nhắn sau lần liên hệ cuối của Sales · cơ hội đang mở", owner: "Sales", due: null, href: "/crm/leads?quick=waiting", badge: "Chờ trả lời" });
  }
  if ((x.leadsMonth ?? 0) > 0 && x.qualifiedMonth === 0) out.push({ id: "qualified-zero", group: "sales", level: "warning",
    title: `${vi(x.leadsMonth!)} lead thật trong tháng, chưa có lead đủ điều kiện`, detail: "Đối chiếu điều kiện phân loại, tiến độ chăm sóc và yêu cầu báo giá trên Phễu khách hàng",
    owner: "Sales · CMO AI", due: null, href: "/pipeline", badge: "Rà soát" });
  const mp = pctOf(x.money.month, x.money.month_cap);
  if (mp !== null && mp >= 80) out.push({ id: "ai-month", group: "ai", level: mp >= 100 ? "critical" : "warning", title: `Chi phí AI tháng đã dùng ${mp}% ngân sách`,
    detail: `${vi(Math.round(x.money.month))} đ / ${vi(Math.round(x.money.month_cap!))} đ ngân sách CEO duyệt`, owner: "CMO AI", due: null, href: "/analytics/cost", badge: mp >= 100 ? "Hết ngân sách" : "Gần trần" });
  const dp = pctOf(x.money.day, x.money.day_cap);
  if (dp !== null && dp >= 80) out.push({ id: "ai-day", group: "ai", level: dp >= 100 ? "critical" : "warning", title: `Chi phí AI hôm nay đã dùng ${dp}% trần ngày`,
    detail: `${vi(Math.round(x.money.day))} đ / ${vi(Math.round(x.money.day_cap!))} đ`, owner: "CMO AI", due: null, href: "/analytics/cost", badge: dp >= 100 ? "Chạm trần" : "Gần trần" });
  const over = x.team.filter((t) => t.month_cap_vnd > 0 && t.cost_month >= t.month_cap_vnd);
  if (over.length) out.push({ id: "ai-positions", group: "ai", level: "warning",
    title: `${over.map((t) => t.name).join(", ")} vượt hạn mức theo dõi tháng`,
    detail: over.map((t) => `${t.name} ${pctOf(t.cost_month, t.month_cap_vnd)}%`).join(" · ") + " · hạn mức vị trí dùng để theo dõi, trần chi thật là ngân sách AI tháng",
    owner: "CEO · CMO AI", due: null, href: "/team", badge: "Hạn mức" });
  if (x.wastePct !== null && x.wastePct > 20) out.push({ id: "ai-waste", group: "ai", level: "warning", title: `${x.wastePct}% chi phí AI 30 ngày không ra kết quả`,
    detail: "Lượt lỗi + lượt tự kiểm tra trên tổng chi AI 30 ngày", owner: "Performance & QA", due: null, href: "/quality", badge: "Lãng phí" });
  const stuck = x.team.reduce((s, t) => s + t.stuck_30d, 0);
  if (stuck > 0) out.push({ id: "ai-stuck", group: "ai", level: "info", title: `${vi(stuck)} việc AI thất bại hoặc bị chặn (30 ngày)`,
    detail: x.team.filter((t) => t.stuck_30d > 0).map((t) => `${t.name} ${t.stuck_30d}`).join(" · "), owner: "CMO AI", due: null, href: "/tasks", badge: "Đang vướng" });
  for (const g of x.notices?.groups ?? []) out.push({ id: `nt-${g.kind}`, group: "notice", level: "info", title: g.n > 1 ? `${g.title} (+${vi(g.n - 1)} cùng loại)` : g.title,
    detail: `${vi(g.n)} thông báo chưa đọc`, owner: null, due: null, href: g.link?.startsWith("/") ? g.link : "/notifications", badge: "Thông báo" });
  const L: Record<ActionLevel, number> = { critical: 0, warning: 1, info: 2 }, G: Record<ActionGroup, number> = { ceo: 0, sales: 1, ai: 2, notice: 3 };
  const due = (a: ActionItem) => (a.due ? new Date(a.due).getTime() : Infinity);
  return out.sort((a, b) => L[a.level] - L[b.level] || G[a.group] - G[b.group] || due(a) - due(b));
}

/** Số tiền gọn cho ô KPI: ≥ 1 triệu → "1,18 tr đ"; nhỏ hơn → đủ số. null → null (hiển thị "Chưa xác định"). */
export function fmtVndShort(n: number | null): string | null {
  if (n === null || !Number.isFinite(n)) return null;
  if (Math.abs(n) >= 1_000_000_000) return `${(n / 1e9).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tỷ đ`;
  if (Math.abs(n) >= 1_000_000) return `${(n / 1e6).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tr đ`;
  return `${Math.round(n).toLocaleString("vi-VN")} đ`;
}

