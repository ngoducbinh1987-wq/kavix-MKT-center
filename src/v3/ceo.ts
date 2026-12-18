/* KMC V3 — số liệu cho màn hình CEO. Chỉ SQL, không gọi AI. Không có dữ liệu → null (hiện N/A), không bao giờ điền 0 cho đẹp. */
import type { PoolClient } from "pg";
import { ictDate, weekStart } from "@/core/engine/goals";
import { V3_METRIC_SQL, V3_SOURCED_SQL, SOURCED, type V3Metric } from "./metrics";

export interface KpiRow { key: string; label: string; actual: number; target: number; link: string; note?: string }
export async function weeklyKpi(c: PoolClient, now = new Date()): Promise<KpiRow[]> {
  const w = weekStart(ictDate(now));
  const from = new Date(Date.parse(w + "T00:00:00Z") - 7 * 3600_000), to = new Date(from.getTime() + 7 * 86_400_000);
  const t = ((await c.query("select value->'weekly_targets' t from kmc.org_settings where key = 'v3'")).rows[0]?.t ?? { dealers_sourced: 20, contractors_sourced: 50, opportunities: 10, articles_published: 5, market_reports: 1 }) as Record<string, number>;
  const L: Record<string, [string, string]> = { dealers_sourced: ["Đại lý, nhà phân phối đã xác minh", "/pipeline"], contractors_sourced: ["Nhà thầu đã xác minh", "/pipeline"], opportunities: ["Dự án, gói thầu mới", "/director#signals"], articles_published: ["Bài SEO đã đăng", "/content"], market_reports: ["Báo cáo thị trường", "/reports"] };
  const out: KpiRow[] = [];
  for (const [k, [label, link]] of Object.entries(L)) {
    const sql = k === "articles_published" ? "select count(distinct content_item_id)::float v from kmc.publications where environment = 'production' and status = 'published' and published_at >= $1 and published_at < $2" : V3_METRIC_SQL[k as V3Metric];
    const src = V3_SOURCED_SQL[k as V3Metric];
    const note = src ? `${Number((await c.query(src, [from, to])).rows[0].v)} hồ sơ mới tìm được` : undefined;
    out.push({ key: k, label, link, target: t[k] ?? 0, note, actual: Number((await c.query(sql, [from, to])).rows[0].v) });
  }
  return out;
}

export interface UnitCosts { days: number; total: number; waste: number; evals: number; productive: number; per_qualified_lead: number | null; per_article: number | null; per_task: number | null; per_company: number | null; per_verified: number | null; counts: { qualified: number; articles: number; tasks: number; companies: number; verified: number } }
export async function unitCosts(c: PoolClient, days = 30): Promise<UnitCosts> {
  const n = async (sql: string) => Number((await c.query(sql, [days])).rows[0].v);
  const since = "now() - make_interval(days => $1)";
  const total = await n(`select coalesce(sum(cost_vnd),0)::float v from kmc.llm_calls where created_at > ${since}`);
  const waste = await n(`select coalesce(sum(cost_vnd),0)::float v from kmc.llm_calls where error_code is not null and created_at > ${since}`);
  const evals = await n(`select coalesce(sum(l.cost_vnd),0)::float v from kmc.llm_calls l left join kmc.tasks t on t.id = l.task_id left join kmc.tasks r on r.id = t.root_id where l.error_code is null and l.created_at > ${since} and (t.workflow_id in ('W16','W23') or coalesce(r.input_json->>'benchmark','') in ('true','1'))`);
  const wf = (list: string) => n(`select coalesce(sum(l.cost_vnd),0)::float v from kmc.llm_calls l join kmc.tasks t on t.id = l.task_id left join kmc.tasks r on r.id = t.root_id where t.workflow_id in (${list}) and coalesce(r.input_json->>'benchmark','') not in ('true','1') and l.created_at > ${since}`);
  const counts = {
    qualified: await n(`select count(distinct le.lead_id)::float v from kmc.lead_events le join kmc.leads l on l.id = le.lead_id where le.to_stage in ('qualified','rfq') and not l.is_test and le.created_at > ${since}`),
    articles: await n(`select count(distinct content_item_id)::float v from kmc.publications where environment = 'production' and status = 'published' and published_at > ${since}`),
    tasks: await n(`select count(*)::float v from kmc.tasks where status = 'succeeded' and coalesce(workflow_id,'') not in ('W16','W23') and updated_at > ${since}`),
    companies: await n(`select count(*)::float v from kmc.companies co where co.created_at > ${since} and ${SOURCED}`),
    verified: await n(`select count(*)::float v from kmc.companies where verified_at > ${since}`),
  };
  const div = (a: number, b: number) => (b > 0 ? a / b : null);
  return { days, total, waste, evals, productive: total - waste - evals, counts,
    per_qualified_lead: div(total, counts.qualified), per_article: div(await wf("'W03'"), counts.articles), per_task: div(total, counts.tasks), per_company: div(await wf("'W15','W02','W19'"), counts.companies), per_verified: div(await wf("'W21'"), counts.verified) };
}

export interface CeoView {
  results: { label: string; value: number | null; unit?: "vnd"; note: string; link: string }[];
  kpi: KpiRow[]; opportunities: { id: string; kind: string; title: string; summary: string; province: string | null; confidence: number; action: string; route_agent: string; source_url: string; due_at: Date; status: string }[];
  today: { title: string; agent_id: string | null; summary: string | null; at: Date; root_id: string }[]; today_count: number;
  team: { position_id: string; name: string; agents: string; done_30d: number; stuck_30d: number; cost_month: number; waste_month: number; month_cap_vnd: number }[];
  money: { month: number; month_cap: number | null; day: number; day_cap: number | null; units: UnitCosts; /** có dòng sổ ngân sách kỳ này (không có → số chi tháng/ngày là chưa xác định, không phải 0) */ tracked: { month: boolean; day: boolean } };
  decisions: { id: string; summary: string; action_type: string; requested_by_agent: string | null; created_at: Date; expires_at: Date }[]; decisions_total: number;
  /** Số gốc của dải KPI (V2 Tổng quan điều hành): null = chưa có nguồn. */
  stats: { leads: number; qualified: number; rfq: number; revenue: number | null; companies: number; verified: number; articles: number; clicks: number | null };
  next: { task: string; agent: string; role?: string; due: string; auto?: boolean }[]; next_label: string;
}

/** Bỏ mã kỹ thuật (uuid, mã quy trình, "DAG") khỏi câu chữ cho CEO đọc. */
const plain = (x: string) => x.replace(/\s*→\s*[0-9a-f-]{36}/g, "").replace(/\bW\d{2}\s*\(([^)]*)\)/g, "$1").replace(/ — Lập kế hoạch DAG/, " — lập kế hoạch").replace(/(\d{4})-(\d{2})-(\d{2})(T[\d:.]+Z?)?/g, "$3/$2/$1");

export async function ceoView(c: PoolClient, now = new Date()): Promise<CeoView> {
  const q = async <T>(sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows as T[];
  const month = "date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'", day = "date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'";
  const [r] = await q<Record<string, number | null>>(`select
      (select count(*)::int from kmc.leads where created_at >= ${month} and not is_test and stage <> 'opted_out') leads,
      (select count(distinct le.lead_id)::int from kmc.lead_events le join kmc.leads l on l.id = le.lead_id where le.to_stage = 'qualified' and not l.is_test and le.created_at >= ${month}) qualified,
      (select count(*)::int from kmc.leads where created_at >= ${month} and not is_test and lead_type = 'rfq') rfq,
      (select count(*)::int from kmc.orders where status = 'confirmed') orders_ever,
      (select sum(actual_revenue)::float from kmc.orders where status = 'confirmed' and confirmed_at >= ${month}) revenue,
      (select count(*)::int from kmc.companies where status not in ('rejected','merged')) companies,
      (select count(*)::int from kmc.companies where verified_at is not null and status not in ('rejected','merged')) verified,
      (select count(distinct content_item_id)::int from kmc.publications where environment = 'production' and status = 'published' and published_at >= ${month}) articles,
      (select sum(value)::float from kmc.metrics_daily where channel = 'gsc' and metric_name = 'clicks' and dimension = '' and date > current_date - 30) clicks`);
  const bud = Object.fromEntries((await q<{ scope: string; lim: number; used: number }>("select scope, limit_amount::float lim, (spent + reserved)::float used from kmc.budgets where scope in ('ai:day','ai:month') and period_start = kmc.budget_period(scope)")).map((b) => [b.scope, b]));
  const limits = Object.fromEntries((await q<{ scope: string; lim: number }>("select distinct on (scope) scope, limit_amount::float lim from kmc.budgets where scope in ('ai:day','ai:month') and approved_by is not null order by scope, period_start desc")).map((b) => [b.scope, b.lim]));
  const plan = (await q<{ s: string; items: CeoView["next"] }>("select period_start::text s, items from kmc.plans where period = 'day' and jsonb_array_length(items) > 0 order by period_start desc limit 1"))[0] ?? (await q<{ s: string; items: CeoView["next"] }>("select period_start::text s, items from kmc.plans where period = 'week' order by period_start desc limit 1"))[0];
  return {
    results: [
      { label: "Lead thật (tháng)", value: r.leads, note: "Mọi nguồn (web, Messenger, Zalo, Sales nhập), không tính lead thử", link: "/crm/leads" },
      { label: "Lead đủ điều kiện (tháng)", value: r.qualified, note: `${r.rfq ?? 0} yêu cầu báo giá`, link: "/pipeline" },
      { label: "Doanh thu từ marketing (tháng)", value: r.orders_ever ? r.revenue ?? 0 : null, unit: "vnd", note: r.orders_ever ? "Đơn Sales đã xác nhận" : "Chưa có đơn nào được xác nhận", link: "/pipeline" },
      { label: "Doanh nghiệp đã xác minh", value: r.verified, note: `trên ${r.companies ?? 0} hồ sơ có nguồn`, link: "/pipeline" },
      { label: "Lượt nhấp từ Google (30 ngày)", value: r.clicks, note: `${r.articles ?? 0} bài đăng trong tháng`, link: "/analytics" },
    ],
    kpi: await weeklyKpi(c, now),
    opportunities: await q("select id, kind, title, summary, province, confidence::float, action, route_agent, source_url, due_at, status from kmc.market_signals where status in ('new','in_progress') and kind in ('project','tender','contractor','distributor','regulation') and confidence >= 0.5 order by confidence desc, created_at desc limit 5"),
    today: (await q<CeoView["today"][number]>(`select title, agent_id, output_json->>'summary' summary, updated_at at, root_id from kmc.tasks where status = 'succeeded' and updated_at >= ${day} and coalesce(workflow_id,'') not in ('W16','W23') and step_key not in ('qa','kpi') order by updated_at desc limit 8`)).map((t) => ({ ...t, title: plain(t.title), summary: t.summary ? plain(t.summary) : null })),
    today_count: Number((await q<{ n: number }>(`select count(*) n from kmc.tasks where status = 'succeeded' and updated_at >= ${day} and coalesce(workflow_id,'') not in ('W16','W23')`))[0].n),
    team: (await q<CeoView["team"][number]>("select position_id, name, agents, done_30d, stuck_30d, cost_month::float, waste_month::float, month_cap_vnd::float from kmc.v3_position_performance order by sort")),
    money: { month: bud["ai:month"]?.used ?? 0, month_cap: limits["ai:month"] ?? null, day: bud["ai:day"]?.used ?? 0, day_cap: limits["ai:day"] ?? null, units: await unitCosts(c, 30), tracked: { month: !!bud["ai:month"], day: !!bud["ai:day"] } },
    decisions: await q("select id, summary, action_type, requested_by_agent, created_at, expires_at from kmc.approvals where status = 'pending' and expires_at > now() order by (action_type in ('escalation','price_commit','ads_change','outreach')) desc, created_at limit 8"),
    decisions_total: Number((await q<{ n: number }>("select count(*)::int n from kmc.approvals where status = 'pending' and expires_at > now()"))[0].n),
    stats: { leads: r.leads ?? 0, qualified: r.qualified ?? 0, rfq: r.rfq ?? 0, revenue: r.orders_ever ? r.revenue ?? 0 : null, companies: r.companies ?? 0, verified: r.verified ?? 0, articles: r.articles ?? 0, clicks: r.clicks },
    next: plan?.items?.slice(0, 6) ?? [], next_label: plan ? `${plan.s.slice(8, 10)}/${plan.s.slice(5, 7)}` : "",
  };
}
