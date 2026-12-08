/* KMC V2.3 — A01 Giám đốc Marketing: chiến lược 90 ngày → kế hoạch tháng → tuần (plan.ts) → ngày; bản đồ thị trường; chẩn đoán KPI.
   Toàn bộ bằng SQL + quy tắc (0 đồng AI). Chỉ phần văn bản chiến lược 90 ngày do W22 viết (model mạnh, 1 lần/quý) từ chính khung này.
   Mỗi việc trong kế hoạch có: chức danh phụ trách, hạn, chỉ số đo. Việc vượt thẩm quyền (ngân sách, liên hệ khách, giá) → role "ceo". */
import type { PoolClient } from "pg";
import { METRICS, ictDate, monthStart, type GoalStatus } from "./goals";
import { PLAYBOOKS } from "@/core/growth/segments";
import { CATEGORIES } from "@/core/dealer/normalize";
import { getScoreTargets } from "@/core/dealer/import";
import { syncSpecConflicts } from "@/core/catalog/v3";

export const DIRECTOR_RULE_VERSION = "director-v1-2026-12-07";
const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);

export interface DirItem { role: "marketing" | "sales" | "technical" | "ceo"; agent: string; task: string; metric: string | null; target: number | null; due: string; source: string; auto: boolean }

// ------------------------------------------------------------------ bản đồ thị trường
export interface MapCell { province: string; segment: string; label: string; profiles: number; verified: number; tier_ab: number; with_owner: number; leads: number; quotes: number; orders: number; signals_open: number; lines: string[]; priority: number; gap: string }

/** Tỉnh × nhóm khách: hồ sơ → xác minh → cơ hội → lead → báo giá → đơn; tín hiệu thị trường đang mở. Điểm ưu tiên = mức độ ưu tiên nhóm + tín hiệu − độ phủ. */
export async function marketMap(c: PoolClient): Promise<{ provinces: string[]; cells: MapCell[] }> {
  const provinces = (await getScoreTargets(c)).primary;
  const rows = (await c.query(`
    with co as (select province, category, count(*) n, count(*) filter (where verified_at is not null) v, count(*) filter (where tier in ('A','B')) ab,
                       count(*) filter (where verified_at is not null and tier in ('A','B') and owner_user_id is not null) own
                  from kmc.companies where status not in ('rejected','merged') group by 1,2),
         le as (select coalesce(l.province, c2.province) province, c2.category, count(*) n,
                       count(*) filter (where exists (select 1 from kmc.quotes q where q.lead_id = l.id)) q,
                       count(*) filter (where exists (select 1 from kmc.orders o where o.lead_id = l.id and o.status = 'confirmed')) o
                  from kmc.leads l left join kmc.companies c2 on c2.id = l.company_id where not l.is_test group by 1,2),
         si as (select province, segment, count(*) n from kmc.market_signals where status in ('new','in_progress') group by 1,2)
    select p.province, s.segment,
           coalesce(co.n,0)::int profiles, coalesce(co.v,0)::int verified, coalesce(co.ab,0)::int tier_ab, coalesce(co.own,0)::int with_owner,
           coalesce(le.n,0)::int leads, coalesce(le.q,0)::int quotes, coalesce(le.o,0)::int orders, coalesce(si.n,0)::int signals_open
      from unnest($1::text[]) p(province) cross join unnest($2::text[]) s(segment)
      left join co on co.province = p.province and co.category = s.segment
      left join le on le.province = p.province and le.category = s.segment
      left join si on si.province = p.province and si.segment = s.segment`, [provinces, PLAYBOOKS.map((p) => p.segment)])).rows;
  const cells: MapCell[] = rows.map((r) => {
    const pb = PLAYBOOKS.find((p) => p.segment === r.segment)!;
    const coverage = Math.min(1, r.verified / 10);           // mục tiêu nền: 10 doanh nghiệp xác minh / ô
    const priority = Math.round((4 - pb.priority) * 25 + Math.min(r.signals_open, 4) * 5 - coverage * 30 + (r.leads > 0 ? 10 : 0));
    const gap = r.profiles === 0 ? "Chưa có hồ sơ — A07 tìm" : r.verified < r.profiles ? `${r.profiles - r.verified} hồ sơ chờ xác minh — A07 (W21)`
      : r.with_owner === 0 && r.tier_ab > 0 ? "Có hạng A/B đã xác minh, chưa giao Sales" : r.leads === 0 ? "Có doanh nghiệp xác minh, chưa có lead — chờ duyệt liên hệ" : "Theo dõi chuyển đổi";
    return { province: r.province, segment: r.segment, label: CATEGORIES[r.segment as keyof typeof CATEGORIES] ?? r.segment, profiles: r.profiles, verified: r.verified, tier_ab: r.tier_ab,
      with_owner: r.with_owner, leads: r.leads, quotes: r.quotes, orders: r.orders, signals_open: r.signals_open, lines: pb.lines, priority, gap };
  });
  return { provinces, cells: cells.sort((a, b) => b.priority - a.priority) };
}

// ------------------------------------------------------------------ chẩn đoán KPI
export interface Diagnosis { metric: string; cause: string; evidence: Record<string, number | string | null>; action: string; agent: string; role: DirItem["role"]; needs_ceo: boolean }

/** Vì sao chỉ số chậm nhịp — dựa trên dữ liệu phễu thật, không đoán. Trả nguyên nhân chính + việc khắc phục + ai làm. */
export async function diagnoseGoal(c: PoolClient, g: Pick<GoalStatus, "metric" | "target" | "actual" | "expected">): Promise<Diagnosis> {
  const q = async (sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0];
  const m = g.metric;
  if (m === "companies_verified") {
    const x = await q(`select count(*) filter (where verified_at is null and status not in ('rejected','merged'))::int pending,
                              count(*) filter (where verified_at is null and verify_attempts >= 3)::int exhausted,
                              (select count(*) from kmc.tasks where workflow_id = 'W21' and created_at > now() - interval '7 days' and status = 'succeeded')::int runs7,
                              (select count(*) from kmc.tasks where workflow_id = 'W21' and created_at > now() - interval '7 days' and status = 'blocked')::int blocked7,
                              (select count(*) from kmc.tasks where workflow_id = 'W15' and created_at > now() - interval '7 days' and status = 'succeeded')::int discover7
                         from kmc.companies`);
    const need = Math.max(0, Math.ceil(Number(g.expected ?? 0) - g.actual));
    if (x.blocked7 > 0 && x.runs7 === 0) return { metric: m, cause: "Bước xác minh (W21) bị chặn, chưa chạy được", evidence: x, action: "Chạy lại W21; nếu lỗi do cấu hình tìm web → A01 tự xử lý, không cần CEO", agent: "A01", role: "marketing", needs_ceo: false };
    if (x.pending - x.exhausted < need) return { metric: m, cause: `Thiếu hồ sơ để xác minh: còn ${x.pending - x.exhausted} hồ sơ thử được, cần ~${need}`, evidence: x, action: "Tăng lượt A07 tìm doanh nghiệp (W15) ở ô bản đồ ưu tiên cao; ưu tiên nguồn có MST (danh bạ doanh nghiệp)", agent: "A07", role: "sales", needs_ceo: false };
    if (x.runs7 < 7) return { metric: m, cause: `Tần suất xác minh thấp (${x.runs7} lượt/7 ngày)`, evidence: x, action: "Chạy W21 2 lượt/ngày (5 hồ sơ/lượt) đến khi bắt kịp nhịp", agent: "A07", role: "sales", needs_ceo: false };
    return { metric: m, cause: "Tỉ lệ khớp trang đăng ký thấp", evidence: x, action: "Rà nhóm nguồn có tỉ lệ khớp thấp, chuyển A07 sang nguồn danh bạ có MST", agent: "A07", role: "sales", needs_ceo: false };
  }
  if (m === "articles_published") {
    const x = await q(`select (select count(*) from kmc.tasks where workflow_id = 'W03' and status = 'blocked' and created_at > now() - interval '14 days')::int blocked,
                              (select count(*) from kmc.approvals where status = 'pending' and action_type = 'publish_website')::int awaiting,
                              (select count(*) from kmc.tasks where workflow_id = 'W03' and step_key = 'brief' and created_at > now() - interval '7 days')::int started7`);
    if (x.awaiting > 0) return { metric: m, cause: `${x.awaiting} bài đã viết đang chờ duyệt đăng`, evidence: x, action: "Duyệt các bài chờ ở trang Phê duyệt", agent: "A01", role: "ceo", needs_ceo: true };
    if (x.blocked > 0) return { metric: m, cause: `${x.blocked} bài bị chặn (thiếu claim/số liệu nguồn)`, evidence: x, action: "A11 rà claim còn thiếu; bài chặn vì thiếu claim tự chạy lại khi claim được duyệt", agent: "A11", role: "technical", needs_ceo: false };
    return { metric: m, cause: `Số bài khởi tạo thấp (${x.started7}/7 ngày)`, evidence: x, action: "Mở bài theo từ khóa Search Console trong trần ngày", agent: "A03", role: "marketing", needs_ceo: false };
  }
  if (m === "leads_new") {
    const x = await q(`select coalesce((select sum(value) from kmc.metrics_daily where channel = 'gsc' and metric_name = 'clicks' and date > current_date - 7),0)::int clicks7,
                              (select count(*) from kmc.leads where created_at > now() - interval '30 days' and not is_test)::int leads30,
                              (select count(*) from kmc.integrations where provider in ('facebook','zalo','tiktok','youtube') and health = 'ok' and mode <> 'disabled')::int social`);
    if (x.clicks7 < 50) return { metric: m, cause: `Lượng truy cập tự nhiên thấp (${x.clicks7} click/7 ngày)`, evidence: x, action: "Tăng bài theo truy vấn có lượt hiển thị; tối ưu tiêu đề trang có CTR thấp", agent: "A03", role: "marketing", needs_ceo: false };
    if (x.social === 0) return { metric: m, cause: "Chưa có kênh mạng xã hội kết nối để phân phối nội dung", evidence: x, action: "CEO cấp quyền Facebook/Zalo OA cho KMC (chỉ nháp, đăng khi CEO duyệt)", agent: "A01", role: "ceo", needs_ceo: true };
    return { metric: m, cause: "Có truy cập nhưng ít người để lại thông tin", evidence: x, action: "A04 rà CTA/biểu mẫu trên trang có truy cập cao", agent: "A04", role: "marketing", needs_ceo: false };
  }
  const label = METRICS[m as keyof typeof METRICS] ?? m;
  const appr = await q("select count(*)::int n from kmc.companies where tier = 'A' and verified_at is not null and not outreach_approved and status not in ('rejected','merged')");
  if (appr.n > 0) return { metric: m, cause: `${label} chậm: ${appr.n} doanh nghiệp hạng A đã xác minh chưa được duyệt liên hệ`, evidence: appr, action: "CEO duyệt danh sách liên hệ để Sales gọi giới thiệu", agent: "A01", role: "ceo", needs_ceo: true };
  return { metric: m, cause: `${label} chậm, chưa đủ dữ liệu phễu để xác định nguyên nhân`, evidence: {}, action: "Sales cập nhật giai đoạn lead sau mỗi lần làm việc với khách", agent: "A09", role: "sales", needs_ceo: false };
}

// ------------------------------------------------------------------ kế hoạch nhiều cấp
async function planExists(c: PoolClient, period: string, start: string) {
  return Boolean((await c.query("select 1 from kmc.plans where period = $1 and period_start = $2", [period, start])).rowCount);
}
async function savePlan(c: PoolClient, orgId: string, period: string, start: string, items: DirItem[], inputs: Record<string, unknown>) {
  const r = await c.query(`insert into kmc.plans (org_id, period, period_start, rule_version, items, inputs, created_by) values ($1,$2,$3,$4,$5,$6,'agent:A01')
                           on conflict (org_id, period, period_start) do nothing returning id`, [orgId, period, start, DIRECTOR_RULE_VERSION, JSON.stringify(items), JSON.stringify(inputs)]);
  if (r.rowCount) await c.query("insert into kmc.a01_decisions (org_id, agent_id, level, action, reason, detail) values ($1,'A01','a01','plan',$2,$3)",
    [orgId, `Lập kế hoạch ${period} từ ${start}: ${items.length} việc`, JSON.stringify({ period, start, items: items.length })]);
  return r.rows[0]?.id as string | undefined;
}

/** Kỳ 90 ngày đang chạy: bắt đầu từ ngày bắt đầu thí điểm (org_settings.pilot_30d.start) hoặc thứ Hai đầu tiên chưa có kỳ. */
export async function currentQuarter(c: PoolClient, today: string): Promise<{ start: string; end: string; exists: boolean; id?: string; narrative?: string | null }> {
  const r = (await c.query("select id, period_start::text s, narrative from kmc.plans where period = 'quarter' and period_start <= $1 order by period_start desc limit 1", [today])).rows[0];
  if (r && addDays(r.s, 90) > today) return { start: r.s, end: addDays(r.s, 89), exists: true, id: r.id, narrative: r.narrative };
  const pilot = (await c.query("select value->>'start' s from kmc.org_settings where key = 'pilot_30d'")).rows[0]?.s as string | undefined;
  const start = pilot && pilot <= today && addDays(pilot, 90) > today ? pilot : today;
  return { start, end: addDays(start, 89), exists: false };
}

export async function buildQuarterItems(c: PoolClient, start: string): Promise<{ items: DirItem[]; inputs: Record<string, unknown> }> {
  const map = await marketMap(c);
  const top = map.cells.slice(0, 6);
  const m = (k: number) => addDays(start, 30 * k - 1);
  const items: DirItem[] = [
    // Tháng 1: nền tảng dữ liệu và nội dung (KPI thí điểm 30 ngày của CEO).
    { role: "sales", agent: "A07", task: "Xác minh 100 doanh nghiệp qua trang đăng ký (W15 tìm + W21 xác minh), ưu tiên 6 ô bản đồ cao điểm", metric: "companies_verified", target: 100, due: m(1), source: "KPI thí điểm CEO", auto: true },
    { role: "marketing", agent: "A03/A04", task: "Đăng 8 bài SEO chuyên sâu theo nhóm khách ưu tiên (nhà thầu PCCC, NPP tỉnh)", metric: "articles_published", target: 8, due: m(1), source: "KPI thí điểm CEO", auto: true },
    { role: "sales", agent: "A09", task: "Chuyển 20 cơ hội đủ điều kiện cho Sales (doanh nghiệp xác minh hạng A/B có người phụ trách)", metric: "opportunities_to_sales", target: 20, due: m(1), source: "KPI thí điểm CEO", auto: false },
    { role: "marketing", agent: "A01", task: "Có 10 lead nhu cầu thật; ≥ 1 chiến dịch đo chuyển đổi (UTM + form)", metric: "leads_new", target: 10, due: m(1), source: "KPI thí điểm CEO", auto: false },
    // Tháng 2: kích hoạt kênh và đại lý.
    { role: "marketing", agent: "A06", task: "Phân phối mỗi bài SEO thành nội dung Facebook/Zalo/video ngắn theo nhóm khách (đăng khi kênh được kết nối và CEO duyệt)", metric: null, target: null, due: m(2), source: "Chiến lược kênh", auto: true },
    { role: "sales", agent: "A07/A09", task: "Kích hoạt đại lý/NPP ở 2 tỉnh có nhiều tín hiệu dự án nhất (bộ tài liệu bán hàng + danh sách dự án kéo nhu cầu)", metric: null, target: null, due: m(2), source: "Bản đồ thị trường", auto: false },
    { role: "marketing", agent: "A02", task: "Mỗi tuần ≥ 10 tín hiệu thị trường có nguồn (dự án, gói thầu, nhà thầu, NPP) → giao việc A07/A09/A03", metric: null, target: 10, due: m(2), source: "Tình báo thị trường", auto: true },
    // Tháng 3: tối ưu theo chuyển đổi.
    { role: "marketing", agent: "A01", task: "Đánh giá phễu theo ô bản đồ; dồn nguồn lực vào 3 ô có tỉ lệ lead → báo giá cao nhất; dừng ô không chuyển đổi", metric: null, target: null, due: m(3), source: "Tối ưu theo dữ liệu", auto: false },
    { role: "ceo", agent: "A01", task: "Quyết ngân sách quảng cáo thử nghiệm (nếu dữ liệu tháng 1–2 cho thấy kênh có CPL chấp nhận được)", metric: null, target: null, due: m(3), source: "Vượt thẩm quyền A01", auto: false },
  ];
  for (const cell of top.slice(0, 3)) items.push({ role: "sales", agent: "A07", task: `Ô ưu tiên: ${cell.label} — ${cell.province} (${cell.gap})`, metric: "companies_verified", target: 10, due: m(1), source: "Bản đồ thị trường", auto: true });
  const guidance = ((await c.query("select value->'items' v from kmc.org_settings where key = 'ceo_guidance'")).rows[0]?.v ?? []) as { at: string; text: string }[];
  return { items, inputs: { market_top: top, ceo_guidance: guidance.slice(-10), playbooks: PLAYBOOKS.map((p) => ({ segment: p.segment, priority: p.priority, lines: p.lines })) } };
}

export async function ensureQuarterPlan(c: PoolClient, orgId: string, today: string): Promise<{ created: boolean; start: string; needsNarrative: boolean }> {
  const q = await currentQuarter(c, today);
  if (q.exists) return { created: false, start: q.start, needsNarrative: !q.narrative };
  const { items, inputs } = await buildQuarterItems(c, q.start);
  const id = await savePlan(c, orgId, "quarter", q.start, items, inputs);
  return { created: Boolean(id), start: q.start, needsNarrative: true };
}

export async function ensureMonthPlan(c: PoolClient, orgId: string, today: string, goals: GoalStatus[]): Promise<number> {
  const ms = monthStart(today);
  if (await planExists(c, "month", ms)) return 0;
  const mEnd = addDays(new Date(Date.UTC(Number(ms.slice(0, 4)), Number(ms.slice(5, 7)), 1)).toISOString().slice(0, 10), -1);
  const items: DirItem[] = [];
  for (const g of goals.filter((x) => x.period === "month" && x.target != null && x.metric !== "ai_cost_vnd")) {
    const owner: Record<string, [DirItem["role"], string]> = { companies_verified: ["sales", "A07"], articles_published: ["marketing", "A03/A04"], leads_new: ["marketing", "A01"] };
    const [role, agent] = owner[g.metric] ?? ["sales", "A09"];
    items.push({ role, agent, task: `${METRICS[g.metric]}: ${Number(g.target).toLocaleString("vi-VN")} trong tháng`, metric: g.metric, target: Number(g.target), due: mEnd, source: "Mục tiêu tháng", auto: role !== "ceo" });
  }
  const q = (await c.query("select items from kmc.plans where period = 'quarter' and period_start <= $1 order by period_start desc limit 1", [today])).rows[0];
  for (const it of ((q?.items ?? []) as DirItem[]).filter((x) => x.due >= ms && x.due <= addDays(mEnd, 15) && !x.metric)) items.push({ ...it, source: "Chiến lược 90 ngày" });
  items.push({ role: "ceo", agent: "A01", task: `Chi AI trong hạn mức ${(2_000_000).toLocaleString("vi-VN")} đ/tháng; báo CEO khi vượt 80%`, metric: "ai_cost_vnd", target: 2_000_000, due: mEnd, source: "Hạn mức CEO duyệt", auto: true });
  await savePlan(c, orgId, "month", ms, items, { goals: goals.filter((x) => x.period === "month").map((g) => ({ metric: g.metric, target: g.target, actual: g.actual })) });
  return items.length;
}

/** Kế hoạch ngày: việc đến hạn của từng chức danh — tín hiệu thị trường, lead, chẩn đoán KPI, việc chờ CEO. Chỉ lập sau 06:00 giờ VN. */
export async function buildDayItems(c: PoolClient, today: string, goals: GoalStatus[]): Promise<{ items: DirItem[]; diagnoses: Diagnosis[] }> {
  const items: DirItem[] = [];
  const close = `${today}`;
  for (const s of (await c.query(`select route_agent, kind, title, action, due_at from kmc.market_signals where status in ('new','in_progress') and due_at < ($1::date + 3)
                                    order by confidence desc, due_at limit 12`, [today])).rows)
    items.push({ role: s.route_agent === "A03" ? "marketing" : s.route_agent === "A01" ? "marketing" : "sales", agent: s.route_agent, task: `[${s.kind}] ${s.title}: ${s.action}`, metric: null, target: null,
      due: ictDate(new Date(s.due_at)), source: "Tín hiệu A02", auto: s.route_agent === "A07" });
  const leads = (await c.query(`select count(*) filter (where next_action_at < ($1::date + 1))::int due, count(*) filter (where stage in ('new','qualifying') and sla_due_at < now())::int sla
                                  from kmc.leads where not is_test and stage not in ('won','lost','opted_out')`, [today])).rows[0];
  if (leads.due + leads.sla > 0) items.push({ role: "sales", agent: "A09", task: `Xử lý ${leads.due} lead đến hạn hôm nay (${leads.sla} quá SLA)`, metric: null, target: leads.due + leads.sla, due: close, source: "CRM", auto: false });
  const appr = (await c.query("select count(*)::int n from kmc.approvals where status = 'pending'")).rows[0].n as number;
  if (appr) items.push({ role: "ceo", agent: "A01", task: `${appr} việc chờ CEO duyệt`, metric: null, target: appr, due: close, source: "Phê duyệt", auto: false });
  const diagnoses: Diagnosis[] = [];
  for (const g of goals.filter((x) => x.behind && x.period === "month" && x.metric !== "ai_cost_vnd")) {
    const d = await diagnoseGoal(c, g);
    diagnoses.push(d);
    items.push({ role: d.role, agent: d.agent, task: `Khắc phục ${METRICS[g.metric as keyof typeof METRICS] ?? g.metric}: ${d.action} (nguyên nhân: ${d.cause})`, metric: g.metric, target: g.target, due: addDays(today, d.needs_ceo ? 1 : 2), source: "Chẩn đoán KPI", auto: !d.needs_ceo });
  }
  return { items, diagnoses };
}

export async function ensureDayPlan(c: PoolClient, orgId: string, now: Date, goals: GoalStatus[]): Promise<{ items: number; diagnoses: Diagnosis[] }> {
  const today = ictDate(now);
  const hour = new Date(now.getTime() + 7 * 3600_000).getUTCHours();
  if (hour < 6 || await planExists(c, "day", today)) return { items: 0, diagnoses: [] };
  const sync = await syncSpecConflicts(c, orgId);
  const { items, diagnoses } = await buildDayItems(c, today, goals);
  if (sync.open) items.push({ role: "technical", agent: "A11", task: `${sync.open} điểm mâu thuẫn Catalogue 2026 v3 ↔ MES chờ Kỹ thuật/CEO chốt (bài viết không được nêu các giá trị này)`, metric: null, target: sync.open, due: addDays(today, 3), source: "Sổ mâu thuẫn thông số", auto: false });
  await savePlan(c, orgId, "day", today, items, { diagnoses });
  for (const d of diagnoses)
    await c.query("insert into kmc.a01_decisions (org_id, agent_id, level, action, owner_role, reason, detail) values ($1,'A01',$2,'diagnose',$3,$4,$5)",
      [orgId, d.needs_ceo ? "ceo" : "a01", d.role, `${d.metric}: ${d.cause}`.slice(0, 500), JSON.stringify(d)]);
  return { items: items.length, diagnoses };
}
