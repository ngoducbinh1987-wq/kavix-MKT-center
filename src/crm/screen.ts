/* CRM — màn hình "Điều hành khách hàng" (một màn hình, CEO 15/12/2026): tải hồ sơ trong phạm vi quyền, lọc nhanh, tổng hợp theo Sales.
   Phạm vi kiểm ở server: Sales chỉ khách được giao (leadVisibleSql); quản lý/CEO thấy toàn bộ. Lọc/xếp/tổng hợp bằng code (0 đ AI). */
import type { PoolClient } from "pg";
import { crmScope, leadVisibleSql, type Viewer } from "./access";
import { gradeOf, type Grade } from "@/core/crm/score";

export interface Row {
  id: string; contact_name: string | null; contact_title: string | null; contact_phone: string | null; contact_email: string | null; company: string | null;
  segment: string | null; lead_score: number | null; grade: Grade | null; product_interest: string | null; need: string | null; qty_estimate: string | null;
  project_name: string | null; expected_value_vnd: number | null; stage: string; sales_owner: string | null; owner_name: string | null; source: string;
  province: string | null; has_fb: boolean; has_zalo: boolean; zalo_state: string; last_contact_at: string | null; last_customer_reply_at: string | null;
  next_care_at: string | null; care_mode: string; care_stop_reason: string | null; task_title: string | null; task_status: string | null; next_action: string | null;
  potential: string | null; revenue_month: number; revenue_total: number; orders: number; orders_month: number; created_at: string; waiting: boolean;
}

/** 6 nhóm giai đoạn hiển thị (giữ giai đoạn chi tiết trong hồ sơ). */
export const STAGE_GROUPS: { key: string; label: string; stages: string[]; tone: string }[] = [
  { key: "moi", label: "Mới", stages: ["new", "assigned"], tone: "gray" },
  { key: "tu_van", label: "Tư vấn", stages: ["qualifying", "qualified", "rfq"], tone: "blue" },
  { key: "bao_gia", label: "Báo giá", stages: ["quoted", "sample"], tone: "amber" },
  { key: "dam_phan", label: "Đàm phán", stages: ["negotiating"], tone: "purple" },
  { key: "da_chot", label: "Đã chốt", stages: ["won"], tone: "green" },
  { key: "dung", label: "Thua / ngừng", stages: ["lost", "opted_out"], tone: "gray" },
];
export const stageGroup = (stage: string) => STAGE_GROUPS.find((g) => g.stages.includes(stage)) ?? STAGE_GROUPS[0];
export const isOpen = (r: Pick<Row, "stage">) => ["moi", "tu_van", "bao_gia", "dam_phan"].includes(stageGroup(r.stage).key);
/** Nhãn giai đoạn chi tiết khác nhãn nhóm (VD "Tư vấn" · "Đủ điều kiện"). 'assigned' là trạng thái BÀN GIAO, không phải giai đoạn
   cơ hội → bảng CRM hiện "Mới" ở cột giai đoạn và "Đã giao Sales" ở cột Sales (CRM V2 P0, 17/12/2026). null = trùng nhóm. */
export const STAGE_DETAIL_VI: Record<string, string> = {
  qualifying: "Đang xác minh", qualified: "Đủ điều kiện", rfq: "Yêu cầu báo giá", quoted: "Đã báo giá", sample: "Đã gửi mẫu", lost: "Thua", opted_out: "Từ chối liên hệ",
};
export const stageDetail = (stage: string): string | null => STAGE_DETAIL_VI[stage] ?? null;
/** Trạng thái người xử lý (tách khỏi giai đoạn): chưa giao / đã giao nhưng Sales chưa chuyển giai đoạn / đang phụ trách. */
export function handoverOf(r: Pick<Row, "sales_owner" | "stage">): { label: string; tone: "" | "amber" } {
  if (!r.sales_owner) return { label: "Chưa giao", tone: "amber" };
  if (r.stage === "assigned") return { label: "Đã giao Sales", tone: "" };
  return { label: "Đang phụ trách", tone: "" };
}

export const SOURCE_VI: Record<string, string> = {
  meta_messenger: "Facebook Messenger", messenger: "Facebook Messenger", website_form: "Website", website: "Website", zalo: "Zalo", phone: "Điện thoại",
  google_ads: "Google Ads", meta_lead_ads: "Facebook Ads", manual: "Sales nhập", referral: "Giới thiệu", import: "Nhập danh sách",
};
export const sourceVi = (s: string) => SOURCE_VI[s] ?? s;

export type ChannelKind = "zalo" | "pending" | "fb" | "none";
export const CHANNEL_VI: Record<ChannelKind, string> = { zalo: "Zalo", pending: "Chờ Zalo", fb: "Messenger", none: "Chưa có kênh" };
/** Kênh chăm sóc hiện tại: đã Zalo → Zalo; có SĐT chưa Zalo → chờ Zalo; chỉ Messenger → Messenger. */
export function channelOf(r: Pick<Row, "has_zalo" | "zalo_state" | "contact_phone" | "has_fb">): ChannelKind {
  if (r.has_zalo || r.zalo_state === "connected") return "zalo";
  if (r.contact_phone && !["declined", "unreachable"].includes(r.zalo_state)) return "pending";
  if (r.has_fb) return "fb";
  return "none";
}

const DAY = 86_400_000;
/** Đầu ngày theo giờ Việt Nam (UTC+7). */
export const vnDayStart = (t: number) => Math.floor((t + 7 * 3600_000) / DAY) * DAY - 7 * 3600_000;
/** Số ngày kể từ lần tương tác cuối (Sales hoặc khách); null = chưa từng. */
export function interactionDays(r: Pick<Row, "last_contact_at" | "last_customer_reply_at">, now: number): number | null {
  const ts = [r.last_contact_at, r.last_customer_reply_at].filter(Boolean).map((x) => new Date(x as string).getTime());
  if (!ts.length) return null;
  return Math.max(0, Math.round((vnDayStart(now) - vnDayStart(Math.max(...ts))) / DAY));
}
/** Hạn chăm sóc so với hôm nay: <0 còn n ngày, 0 hôm nay, >0 quá hạn n ngày; null = không có lịch/tạm dừng. */
export function dueDays(r: Pick<Row, "next_care_at" | "care_mode" | "stage">, now: number): number | null {
  if (!r.next_care_at || r.care_mode === "paused" || r.stage === "opted_out") return null;
  return Math.round((vnDayStart(now) - vnDayStart(new Date(r.next_care_at).getTime())) / DAY);
}

export const QUICK: { key: string; label: string; short?: string; urgent?: boolean; mgrOnly?: boolean }[] = [
  { key: "all", label: "Tất cả" }, { key: "waiting", label: "Chờ trả lời", urgent: true }, { key: "due", label: "Đến hạn" }, { key: "late", label: "Quá hạn", urgent: true },
  { key: "stale", label: "≥7 ngày chưa tương tác", short: "≥7 ngày im lặng", urgent: true }, { key: "pending", label: "Chờ Zalo" }, { key: "grade_a", label: "Hạng A" }, { key: "unassigned", label: "Chưa giao", urgent: true, mgrOnly: true },
];
export function matchQuick(r: Row, k: string, now: number): boolean {
  const due = dueDays(r, now);
  const d = interactionDays(r, now);
  switch (k) {
    case "waiting": return r.waiting && isOpen(r);
    case "due": return due !== null && due >= 0;
    case "late": return due !== null && due > 0;
    case "stale": return d !== null && d >= 7 && isOpen(r);
    case "pending": return channelOf(r) === "pending" && isOpen(r);
    case "grade_a": return r.grade === "A";
    case "unassigned": return !r.sales_owner;
    case "open": return isOpen(r);
    default: return true;
  }
}

export interface Filters { q: string; quick: string; owner: string; group: string; type: string; grade: string; channel: string; mode: string; age: string; sort: string; page: number; size: number }
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "d").toLowerCase();

const STAGE_ORDER = STAGE_GROUPS.flatMap((g) => g.stages);
export function applyFilters(rows: Row[], f: Filters, now: number): Row[] {
  const q = norm(f.q.trim());
  const digits = f.q.replace(/\D/g, "");
  const out = rows.filter((r) => {
    if (f.owner && (f.owner === "none" ? r.sales_owner : r.sales_owner !== f.owner)) return false;
    if (f.group && stageGroup(r.stage).key !== f.group) return false;
    if (f.type && (r.segment ?? "") !== f.type) return false;
    if (f.grade && (f.grade === "none" ? r.grade : r.grade !== f.grade)) return false;
    if (f.channel && channelOf(r) !== f.channel) return false;
    if (f.mode && r.care_mode !== f.mode) return false;
    if (f.age) {
      const d = interactionDays(r, now);
      if (f.age === "never" ? d !== null : f.age === "today" ? d !== 0 : d === null || d < Number(f.age)) return false;
    }
    if (!matchQuick(r, f.quick, now)) return false;
    if (q) {
      const hay = norm([r.contact_name, r.company, r.contact_email, r.product_interest, r.need, r.project_name, r.province].filter(Boolean).join(" "));
      if (!hay.includes(q) && !(digits.length >= 4 && (r.contact_phone ?? "").includes(digits))) return false;
    }
    return true;
  });
  const di = (r: Row) => interactionDays(r, now) ?? 10_000;
  const cmp: Record<string, (a: Row, b: Row) => number> = {
    score: (a, b) => (b.lead_score ?? -1) - (a.lead_score ?? -1),
    oldest: (a, b) => di(b) - di(a),
    value: (a, b) => Number(b.expected_value_vnd ?? 0) - Number(a.expected_value_vnd ?? 0),
    name: (a, b) => (a.contact_name ?? "").localeCompare(b.contact_name ?? "", "vi"),
    stage: (a, b) => STAGE_ORDER.indexOf(b.stage) - STAGE_ORDER.indexOf(a.stage) || (b.lead_score ?? -1) - (a.lead_score ?? -1),
  };
  // Mặc định "cần xử lý trước": khách chờ trả lời → quá hạn → đến hạn → điểm cao.
  const pri = (a: Row, b: Row) =>
    Number(matchQuick(b, "waiting", now)) - Number(matchQuick(a, "waiting", now)) || (dueDays(b, now) ?? -999) - (dueDays(a, now) ?? -999) || (b.lead_score ?? -1) - (a.lead_score ?? -1);
  return out.sort(cmp[f.sort] ?? pri);
}

export interface SalesRowSum { owner: string | null; name: string; total: number; open: number; waiting: number; late: number; won: number; gradeA: number; revenue: number }
export function summarize(rows: Row[], now: number) {
  const groups = STAGE_GROUPS.map((g) => ({ ...g, n: rows.filter((r) => g.stages.includes(r.stage)).length }));
  const open = rows.filter(isOpen);
  const valued = open.filter((r) => Number(r.expected_value_vnd ?? 0) > 0);
  const grades = { A: rows.filter((r) => r.grade === "A").length, B: rows.filter((r) => r.grade === "B").length, C: rows.filter((r) => r.grade === "C").length, none: rows.filter((r) => !r.grade).length };
  const scored = rows.filter((r) => r.lead_score != null);
  const by = new Map<string, SalesRowSum>();
  for (const r of rows) {
    const k = r.sales_owner ?? "none";
    const s = by.get(k) ?? { owner: r.sales_owner, name: r.owner_name ?? "Chưa giao", total: 0, open: 0, waiting: 0, late: 0, won: 0, gradeA: 0, revenue: 0 };
    s.total++; if (isOpen(r)) s.open++; if (matchQuick(r, "waiting", now)) s.waiting++; if (matchQuick(r, "late", now)) s.late++;
    if (r.stage === "won") s.won++; if (r.grade === "A") s.gradeA++; s.revenue += Number(r.revenue_month ?? 0);
    by.set(k, s);
  }
  const sales = [...by.values()].sort((a, b) => (a.owner ? 0 : 1) - (b.owner ? 0 : 1) || b.total - a.total);
  return {
    groups, open: open.length,
    openValue: valued.length ? valued.reduce((s, r) => s + Number(r.expected_value_vnd), 0) : null, valuedCount: valued.length,
    grades, avgScore: scored.length ? Math.round(scored.reduce((s, r) => s + Number(r.lead_score), 0) / scored.length) : null,
    sales, revenueMonth: rows.reduce((s, r) => s + Number(r.revenue_month ?? 0), 0), ordersMonth: rows.reduce((s, r) => s + Number(r.orders_month ?? 0), 0),
    // Đếm theo TOÀN BỘ phạm vi quyền (không theo bộ lọc). Các nhóm có thể trùng nhau (một khách vừa quá hạn vừa chờ trả lời) → không cộng dồn.
    total: rows.length, won: rows.filter((r) => r.stage === "won").length,
    quick: Object.fromEntries(QUICK.map((q) => [q.key, rows.filter((r) => matchQuick(r, q.key, now)).length])) as Record<string, number>,
  };
}

/** Tải toàn bộ khách trong phạm vi quyền (không gồm dữ liệu thử, hồ sơ đã gộp). */
export async function loadRows(c: PoolClient, v: Viewer) {
  const scope = await crmScope(c, v);
  const rows = (await c.query(
    `select l.id, l.contact_name, l.contact_title, l.contact_phone, l.contact_email, co.legal_name company, l.segment, l.lead_score, l.product_interest, l.need,
            l.qty_estimate, l.project_name, l.expected_value_vnd::float8 expected_value_vnd, l.stage, l.sales_owner, u.full_name owner_name, l.source, l.province,
            exists (select 1 from kmc.sales_conversations cv where cv.lead_id = l.id and cv.channel = 'messenger') has_fb,
            exists (select 1 from kmc.sales_conversations cv where cv.lead_id = l.id and cv.channel = 'zalo') has_zalo,
            l.zalo_state, l.last_contact_at, l.last_customer_reply_at, l.next_care_at, l.care_mode, l.care_stop_reason, l.next_action, l.potential, l.created_at,
            t.title task_title, t.status task_status,
            coalesce(o.rev_month, 0)::float8 revenue_month, coalesce(o.rev_total, 0)::float8 revenue_total, coalesce(o.n, 0)::int orders, coalesce(o.n_month, 0)::int orders_month,
            (l.last_customer_reply_at is not null and (l.last_contact_at is null or l.last_contact_at < l.last_customer_reply_at)) waiting
       from kmc.leads l left join kmc.users u on u.id = l.sales_owner left join kmc.companies co on co.id = l.company_id
       left join lateral (select title, status from kmc.care_tasks t where t.lead_id = l.id and t.status in ('open','pending_approval','queued') order by t.due_at, t.created_at limit 1) t on true
       left join lateral (select count(*) n, sum(actual_revenue) rev_total,
                                 count(*) filter (where date_trunc('month', coalesce(confirmed_at, created_at) at time zone 'Asia/Ho_Chi_Minh') = date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')) n_month,
                                 sum(actual_revenue) filter (where date_trunc('month', coalesce(confirmed_at, created_at) at time zone 'Asia/Ho_Chi_Minh') = date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')) rev_month
                            from kmc.orders o where o.lead_id = l.id and o.status = 'confirmed') o on true
      where l.merged_into is null and not l.is_test and ${leadVisibleSql("l", "$1", "$2")}
      order by l.created_at desc limit 3000`, [scope.salesOnly, v.userId])).rows as Row[];
  for (const r of rows) r.grade = gradeOf(r.lead_score);
  const owners = scope.mgr ? (await c.query("select id, full_name from kmc.users where status = 'active' and (role = 'sales' or is_sales_lead or role = 'ceo') order by full_name")).rows as { id: string; full_name: string }[] : [];
  return { rows, scope, owners };
}
