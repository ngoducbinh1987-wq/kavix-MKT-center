/* Mục tiêu tháng / tuần / ngày. Số thực tế tính bằng SQL từ dữ liệu thật (không AI).
   Ngày tính theo giờ Việt Nam (UTC+7). */
import type { PoolClient } from "pg";
import { V3_METRIC_SQL } from "@/v3/metrics";
import { v3Config } from "@/v3/config";

export const METRICS = {
  companies_verified: "Doanh nghiệp đã xác minh",
  leads_new: "Lead mới",
  leads_qualified: "Lead đủ điều kiện",
  quotes_sent: "Báo giá đã gửi",
  samples_sent: "Mẫu đã gửi",
  orders_won: "Đơn hàng",
  revenue_vnd: "Doanh thu (đ)",
  articles_published: "Bài đã đăng",
  ai_cost_vnd: "Chi phí AI (đ)",
  dealers_sourced: "Đại lý, nhà phân phối đã xác minh",
  contractors_sourced: "Nhà thầu đã xác minh",
  opportunities: "Dự án, gói thầu mới rõ ngày và tỉnh",
  market_reports: "Báo cáo thị trường",
} as const;
export type Metric = keyof typeof METRICS;

export interface Goal { id: string; period: "month" | "week" | "day"; period_start: string; metric: Metric; target: number | null; direction: "min" | "max"; source: string }

const DAY = 86_400_000;
const ICT = 7 * 3600_000;

/** yyyy-mm-dd (giờ VN) */
export function ictDate(d = new Date()): string { return new Date(d.getTime() + ICT).toISOString().slice(0, 10); }
function addDays(iso: string, n: number): string { return new Date(Date.parse(iso + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10); }
export function monthStart(iso: string): string { return iso.slice(0, 8) + "01"; }
export function weekStart(iso: string): string { const dow = (new Date(iso + "T00:00:00Z").getUTCDay() + 6) % 7; return addDays(iso, -dow); }
export function periodEnd(period: Goal["period"], start: string): string {
  if (period === "day") return addDays(start, 1);
  if (period === "week") return addDays(start, 7);
  const d = new Date(start + "T00:00:00Z"); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
}
function daysBetween(a: string, b: string): number { return Math.round((Date.parse(b) - Date.parse(a)) / DAY); }

/** Phần thời gian đã qua của kỳ (0–1), theo giờ VN. */
export function elapsedFraction(period: Goal["period"], start: string, now = new Date()): number {
  const s = Date.parse(start + "T00:00:00Z") - ICT, e = Date.parse(periodEnd(period, start) + "T00:00:00Z") - ICT;
  return Math.max(0, Math.min(1, (now.getTime() - s) / (e - s)));
}

/** Chỉ tiêu tuần lấy từ chỉ tiêu tháng theo số ngày của tuần nằm trong tháng (làm tròn lên). */
export function splitWeek(monthTarget: number, mStart: string, wStart: string): number {
  const mEnd = periodEnd("month", mStart), wEnd = addDays(wStart, 7);
  const from = wStart > mStart ? wStart : mStart, to = wEnd < mEnd ? wEnd : mEnd;
  const days = Math.max(0, daysBetween(from, to));
  return Math.ceil((monthTarget * days) / daysBetween(mStart, mEnd));
}

const ACTUAL_SQL: Record<Metric, string> = {
  companies_verified: `select count(*)::float v from kmc.companies co where co.verified_at >= $1 and co.verified_at < $2 and co.status not in ('rejected','merged')
                        and exists (select 1 from kmc.company_evidence e where e.company_id = co.id and e.source_url ~ '^https?://')`,
  leads_new: `select count(*)::float v from kmc.leads where created_at >= $1 and created_at < $2 and stage <> 'opted_out' and not is_test`,
  leads_qualified: `select count(distinct lead_id)::float v from kmc.lead_events where to_stage = 'qualified' and created_at >= $1 and created_at < $2`,
  quotes_sent: `select count(*)::float v from kmc.quotes where sent_at >= $1 and sent_at < $2`,
  samples_sent: `select count(*)::float v from kmc.samples where sent_at >= $1 and sent_at < $2`,
  orders_won: `select count(*)::float v from kmc.orders where status = 'confirmed' and confirmed_at >= $1 and confirmed_at < $2`,
  revenue_vnd: `select coalesce(sum(actual_revenue),0)::float v from kmc.orders where status = 'confirmed' and confirmed_at >= $1 and confirmed_at < $2`,
  articles_published: `select count(distinct content_item_id)::float v from kmc.publications where environment = 'production' and status = 'published' and coalesce(published_at, created_at) >= $1 and coalesce(published_at, created_at) < $2`,
  ai_cost_vnd: `select coalesce(sum(cost_vnd),0)::float v from kmc.llm_calls where created_at >= $1 and created_at < $2`,
  ...V3_METRIC_SQL,
};

export async function actual(c: PoolClient, metric: Metric, startIso: string, endIso: string): Promise<number> {
  const from = new Date(Date.parse(startIso + "T00:00:00Z") - ICT), to = new Date(Date.parse(endIso + "T00:00:00Z") - ICT);
  return Number((await c.query(ACTUAL_SQL[metric], [from, to])).rows[0].v);
}

/** Mục tiêu tháng mặc định theo Kế hoạch marketing 90 ngày (bản CEO đã xem 06/12/2026). null = đo nền. CEO sửa ở trang Mục tiêu. */
export const PLAN_DEFAULTS: { metric: Metric; target: number | null; direction?: "max"; note: string }[] = [
  { metric: "articles_published", target: 8, note: "CEO — đặc tả V2.1: 8 bài SEO chuyên sâu / 30 ngày" },
  { metric: "companies_verified", target: 100, note: "Kế hoạch: danh sách đại lý đầy đủ 5 tỉnh (≈20/tỉnh)" },
  { metric: "leads_new", target: 10, note: "CEO — đặc tả V2.1: tối thiểu 10 lead có nhu cầu thực tế / 30 ngày" },
  { metric: "leads_qualified", target: null, note: "Kế hoạch: đo nền tháng đầu" },
  { metric: "quotes_sent", target: null, note: "Đo nền" },
  { metric: "samples_sent", target: null, note: "Đo nền" },
  { metric: "orders_won", target: null, note: "Kế hoạch: đo nền" },
  { metric: "revenue_vnd", target: null, note: "Đo nền" },
  { metric: "ai_cost_vnd", target: 2_000_000, direction: "max", note: "CEO duyệt hạn mức AI 2.000.000 đ/tháng" },
];

/** Bảo đảm có mục tiêu tháng này (từ kế hoạch nếu CEO chưa đặt) và mục tiêu tuần A01 tự chia. Idempotent. */
export async function ensureGoals(c: PoolClient, orgId: string, now = new Date()): Promise<Goal[]> {
  const today = ictDate(now), m = monthStart(today), w = weekStart(today);
  for (const d of PLAN_DEFAULTS) {
    await c.query(`insert into kmc.goals (org_id, period, period_start, metric, target, direction, source, note, created_by)
                   values ($1,'month',$2,$3,$4,$5,'plan',$6,'agent:A01') on conflict do nothing`, [orgId, m, d.metric, d.target, d.direction ?? "min", d.note]);
  }
  const month = (await c.query("select * from kmc.goals where period = 'month' and period_start = $1", [m])).rows as Goal[];
  for (const g of month) {
    if (g.target == null) continue;
    await c.query(`insert into kmc.goals (org_id, period, period_start, metric, target, direction, source, parent_id, note, created_by)
                   values ($1,'week',$2,$3,$4,$5,'a01_split',$6,'A01 chia từ mục tiêu tháng theo số ngày','agent:A01') on conflict do nothing`,
      [orgId, w, g.metric, splitWeek(Number(g.target), m, w), g.direction, g.id]);
  }
  // V3: KPI thử nghiệm tuần CEO giao (chỉ tiêu tuần, không chia từ tháng). CEO tự sửa ở trang Mục tiêu thì giữ số của CEO.
  const v3 = await v3Config(c);
  if (v3.enabled) for (const [metric, target] of Object.entries(v3.weekly_targets)) {
    await c.query(`insert into kmc.goals (org_id, period, period_start, metric, target, direction, source, note, created_by)
                   values ($1,'week',$2,$3,$4,'min','plan','CEO — KPI thử nghiệm V3','agent:A01')
                   on conflict (org_id, period, period_start, metric) do update set target = excluded.target, source = 'plan', note = excluded.note, updated_at = now()
                     where kmc.goals.source = 'a01_split' and kmc.goals.target is distinct from excluded.target`, [orgId, w, metric, target]);
  }
  return (await c.query("select * from kmc.goals where (period = 'month' and period_start = $1) or (period = 'week' and period_start = $2)", [m, w])).rows as Goal[];
}

export interface GoalStatus extends Goal { actual: number; expected: number | null; elapsed: number; behind: boolean; ratio: number | null }

/** Chậm nhịp: đã qua >= 25% kỳ và thực tế < 70% số lẽ ra phải có (min); vượt trần theo nhịp (max). */
export async function goalStatus(c: PoolClient, g: Goal, now = new Date()): Promise<GoalStatus> {
  const start = typeof g.period_start === "string" ? g.period_start : ictDate(new Date(g.period_start as unknown as Date));
  const a = await actual(c, g.metric, start, periodEnd(g.period, start));
  const el = elapsedFraction(g.period, start, now);
  const target = g.target == null ? null : Number(g.target);
  const expected = target == null ? null : target * el;
  let behind = false;
  if (target != null && el >= 0.25) behind = g.direction === "max" ? a > target * Math.max(el, 0.1) * 1.2 : a < (expected ?? 0) * 0.7;
  return { ...g, period_start: start, target, actual: a, expected, elapsed: el, behind, ratio: target ? a / target : null };
}
