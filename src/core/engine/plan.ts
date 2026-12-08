/* KMC V2 — Kế hoạch marketing tuần do A01 tự lập (rule + SQL, KHÔNG gọi AI).
   Chạy ở lượt engine đầu tiên của tuần (thứ Hai theo giờ VN). Mỗi tuần đúng 1 kế hoạch (unique org/period/period_start).
   Nguồn: mục tiêu tuần (kmc.goals), tồn đọng CRM, chiến dịch đang chạy, claim chờ duyệt, ngân sách AI còn lại. */
import type { PoolClient } from "pg";
import { METRICS, weekStart, ictDate, type GoalStatus } from "./goals";
import { campaignFunnels } from "@/core/crm/funnel";

export const PLAN_RULE_VERSION = "plan-v1-2026-12-07";
/** Chi phí AI thật cho 1 bài (benchmark 07/12/2026: 1.977 đ/bài, làm tròn lên). */
export const ARTICLE_COST_VND = 2500;

export interface PlanItem { role: "marketing" | "sales" | "technical" | "ceo"; agent: string; task: string; metric: string | null; target: number | null; due: string; ai_budget_vnd: number; auto: boolean }

function addDays(iso: string, n: number): string { return new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10); }

export async function buildWeeklyPlan(c: PoolClient, goals: GoalStatus[], now: Date): Promise<{ week: string; items: PlanItem[]; inputs: Record<string, unknown> }> {
  const week = weekStart(ictDate(now));
  const fri = addDays(week, 4);
  const items: PlanItem[] = [];
  const wk = goals.filter((g) => g.period === "week" && g.target !== null);

  // Ngân sách AI: phần còn lại của tháng chia đều cho số tuần còn lại.
  const b = (await c.query("select limit_amount::float lim, (spent + reserved)::float used from kmc.budgets where scope = 'ai:month' and period_start = kmc.budget_period('ai:month') and approved_by is not null")).rows[0];
  const today = ictDate(now);
  const monthEnd = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const weeksLeft = Math.max(1, Math.ceil((Date.parse(monthEnd) - Date.parse(today) + 86_400_000) / (7 * 86_400_000)));
  const aiWeek = b ? Math.max(0, Math.floor((Number(b.lim) - Number(b.used)) / weeksLeft)) : null;

  for (const g of wk) {
    const remaining = Math.max(0, Math.ceil(Number(g.target) - g.actual));
    const label = METRICS[g.metric as keyof typeof METRICS] ?? g.metric;
    const done = `${label}: đã đạt mục tiêu tuần (${Math.round(g.actual).toLocaleString("vi-VN")}/${Number(g.target).toLocaleString("vi-VN")}) — giữ nhịp, không mở thêm việc`;
    if (g.metric === "articles_published")
      items.push({ role: "marketing", agent: "A03/A04", task: remaining ? `Viết và đăng ${remaining} bài SEO (từ khóa từ Search Console, chỉ claim đã duyệt)` : done, metric: g.metric, target: Number(g.target), due: fri, ai_budget_vnd: remaining * ARTICLE_COST_VND, auto: remaining > 0 });
    else if (g.metric === "companies_verified")
      items.push({ role: "sales", agent: "A07", task: remaining ? `Bổ sung ${remaining} doanh nghiệp tiềm năng có nguồn ở 5 tỉnh mục tiêu` : done, metric: g.metric, target: Number(g.target), due: fri, ai_budget_vnd: 0, auto: remaining > 0 });
    else if (g.metric === "ai_cost_vnd" || g.metric === "market_reports")
      continue;
    else if (g.metric === "dealers_sourced" || g.metric === "contractors_sourced" || g.metric === "opportunities")
      items.push({ role: "marketing", agent: g.metric === "opportunities" ? "A02" : "A07", task: remaining ? `${label}: cần thêm ${remaining}${g.metric === "opportunities" ? " (có nguồn)" : " (xác minh hồ sơ đang chờ trước, hết mới tìm thêm)"}` : done, metric: g.metric, target: Number(g.target), due: fri, ai_budget_vnd: remaining * 250, auto: remaining > 0 });
    else
      items.push({ role: g.metric === "leads_new" ? "marketing" : "sales", agent: g.metric === "leads_new" ? "A03" : "A09", task: `${label}: đạt ${Number(g.target).toLocaleString("vi-VN")} (hiện ${Math.round(g.actual).toLocaleString("vi-VN")})`, metric: g.metric, target: Number(g.target), due: addDays(week, 6), ai_budget_vnd: 0, auto: false });
  }

  const crm = (await c.query(`select count(*) filter (where stage not in ('won','lost','opted_out'))::int open,
                                     count(*) filter (where stage not in ('won','lost','opted_out') and (sla_due_at < now() and stage in ('new','qualifying') or next_action_at < now()))::int overdue,
                                     count(*) filter (where stage = 'rfq')::int rfq
                                from kmc.leads`)).rows[0];
  if (crm.open > 0)
    items.push({ role: "sales", agent: "A09", task: `Xử lý ${crm.open} lead đang mở (${crm.overdue} quá hạn${crm.rfq ? `, ${crm.rfq} chờ báo giá` : ""}); cập nhật giai đoạn sau mỗi cuộc gọi`, metric: null, target: crm.open, due: addDays(week, 2), ai_budget_vnd: 0, auto: false });

  const hot = (await c.query(`select count(*)::int n from kmc.companies co where co.tier = 'A' and not co.outreach_approved and not co.needs_verification
                                 and co.status not in ('rejected','merged') and not exists (select 1 from kmc.leads l where l.company_id = co.id)`)).rows[0].n as number;
  if (hot > 0) items.push({ role: "ceo", agent: "A01", task: `Duyệt cho phép liên hệ ${hot} doanh nghiệp hạng A`, metric: null, target: hot, due: addDays(week, 1), ai_budget_vnd: 0, auto: false });

  const claims = (await c.query("select count(*)::int n from kmc.claims where status = 'pending'")).rows[0].n as number;
  if (claims > 0) items.push({ role: "technical", agent: "A11", task: `Duyệt ${claims} claim kỹ thuật đang chờ (bài viết chỉ dùng claim đã duyệt)`, metric: null, target: claims, due: addDays(week, 2), ai_budget_vnd: 0, auto: false });

  const camps = await campaignFunnels(c, true);
  for (const f of camps) {
    items.push({ role: "marketing", agent: "A01", task: `Theo dõi chiến dịch "${f.name}": lead ${f.leads}${f.target_leads ? `/${f.target_leads}` : ""}, CPL ${f.cpl_vnd !== null ? f.cpl_vnd.toLocaleString("vi-VN") + " đ" : "N/A"}`, metric: "campaign", target: f.target_leads, due: addDays(week, 6), ai_budget_vnd: 0, auto: true });
    if (f.budget_vnd > 0) items.push({ role: "marketing", agent: "A08", task: `Nhập chi tiêu tuần của "${f.name}" (CSV tài khoản QC hoặc nhập tay có nguồn)`, metric: "spend", target: null, due: addDays(week, 1), ai_budget_vnd: 0, auto: false });
  }

  const aiPlanned = items.reduce((s, x) => s + x.ai_budget_vnd, 0);
  return { week, items, inputs: { goals: wk.map((g) => ({ metric: g.metric, target: g.target, actual: g.actual })), crm, hot_prospects: hot, pending_claims: claims, active_campaigns: camps.length, ai_week_budget_vnd: aiWeek, ai_planned_vnd: aiPlanned, weeks_left: weeksLeft } };
}

/** Tạo kế hoạch tuần nếu chưa có; báo từng chức danh phần việc của mình (1 thông báo/chức danh). Trả số mục, 0 nếu đã có. */
export async function ensureWeeklyPlan(c: PoolClient, orgId: string, goals: GoalStatus[], now: Date, notify: (role: string, title: string, body: string, link: string, key: string) => Promise<number>): Promise<number> {
  const week = weekStart(ictDate(now));
  const exists = (await c.query("select 1 from kmc.plans where period = 'week' and period_start = $1", [week])).rowCount;
  if (exists) return 0;
  const p = await buildWeeklyPlan(c, goals, now);
  const ins = await c.query(
    `insert into kmc.plans (org_id, period, period_start, rule_version, items, inputs, created_by) values ($1,'week',$2,$3,$4,$5,'agent:A01')
     on conflict (org_id, period, period_start) do nothing returning id`, [orgId, p.week, PLAN_RULE_VERSION, JSON.stringify(p.items), JSON.stringify(p.inputs)]);
  if (!ins.rowCount) return 0;
  // Gộp theo người nhận thật (CEO đang kiêm Sales/Marketing → 1 thông báo, không phải 3).
  const acting = ((await c.query("select value from kmc.org_settings where key = 'acting_roles'")).rows[0]?.value ?? {}) as Record<string, string>;
  const byRole = new Map<string, PlanItem[]>();
  for (const it of p.items) { const r = acting[it.role] ?? it.role; byRole.set(r, [...(byRole.get(r) ?? []), it]); }
  for (const [role, its] of byRole) {
    const body = its.map((x, i) => `${i + 1}. ${x.task} — hạn ${x.due.slice(8, 10)}/${x.due.slice(5, 7)}${x.auto ? " (AI tự làm)" : ""}`).join("\n");
    await notify(role, `Kế hoạch tuần ${p.week.slice(8, 10)}/${p.week.slice(5, 7)}: ${its.length} việc`, body, "/dashboard#plan", `plan:${p.week}:${role}`);
  }
  return p.items.length;
}
