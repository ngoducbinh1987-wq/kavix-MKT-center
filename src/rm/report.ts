/* Số liệu cho Dashboard một màn hình + báo cáo 06:30 + cảnh báo quỹ 50/75/90/100 %. Toàn bộ bằng SQL/code, không LLM.
   Không trộn nguồn: Max báo theo % và số phiên; API báo theo tiền (đơn giá × token). Credits/tiền thực trả chỉ hiện khi có số đối soát. */
import type { PoolClient } from "pg";
import { ictDay, ictHour, PRIORITY_LABEL, type Priority } from "./policy";
import { latestSnapshots, rmSettings, type RmSettings } from "./gate";
import { forecastAtReset, maxState, type MaxState } from "./quota";
import { crossedLevels, proposeAgentAllowance } from "./allowance";

export type Period = "day" | "week" | "cycle";
const SINCE: Record<Period, string> = {
  day: "date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'",
  week: "now() - interval '7 days'",
  cycle: "date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'",
};

export interface Filters { period: Period; provider?: string; agent?: string; taskType?: string; status?: string }

export async function maxOverview(c: PoolClient, s: RmSettings, now = new Date()): Promise<{ st: MaxState; burn: number | null; fiveFc: ReturnType<typeof forecastAtReset>; weekFc: ReturnType<typeof forecastAtReset>; accounts: number }> {
  const snaps = await latestSnapshots(c);
  const st = maxState(snaps, now, s.expectedAccount, s.config);
  // Tốc độ dùng tuần gần đây (%/giờ) từ 2 số đo VERIFIED cách nhau ≥ 1 giờ trong 24 giờ, cùng tài khoản, cùng chu kỳ reset.
  const b = (await c.query(
    `select used_pct::float p, measured_at, resets_at from kmc.rm_quota_snapshots
      where quota_window = 'seven_day' and origin = 'VERIFIED' and measured_at > now() - interval '24 hours' ${s.expectedAccount ? "and account_ref = $1" : ""}
      order by measured_at`, s.expectedAccount ? [s.expectedAccount] : [])).rows;
  let burn: number | null = null;
  if (b.length >= 2) {
    const a = b[0], z = b[b.length - 1];
    const h = (new Date(z.measured_at).getTime() - new Date(a.measured_at).getTime()) / 3600_000;
    if (h >= 1 && new Date(a.resets_at).getTime() === new Date(z.resets_at).getTime() && z.p >= a.p) burn = Math.round(((z.p - a.p) / h) * 100) / 100;
  }
  const accounts = new Set(snaps.map((x) => x.accountRef)).size;
  return { st, burn, fiveFc: forecastAtReset(st.five, burn === null ? null : burn * 4, now), weekFc: forecastAtReset(st.week, burn, now), accounts };
}

/** Chi phí API hôm nay theo đơn giá, tách nguồn. Credits đã bù / tiền thực trả: chỉ khi CEO nhập số đối soát (MANUAL), còn lại "chưa đối soát". */
export async function spendToday(c: PoolClient, s: RmSettings) {
  const rows = (await c.query(
    `select coalesce(provider,'?') provider, coalesce(sum(cost_vnd),0)::float cost, count(*)::int calls
       from kmc.llm_calls where created_at >= ${SINCE.day} and mode in ('real','batch') group by 1 order by 2 desc`)).rows as { provider: string; cost: number; calls: number }[];
  const reserved = Number((await c.query("select coalesce(sum(amount),0)::float s from kmc.cost_reservations where status = 'reserved'")).rows[0].s);
  const unknown = Number((await c.query("select count(*)::int n from kmc.cost_reservations where status = 'unknown'")).rows[0].n);
  const bySource = rows.map((r) => {
    const source = r.provider === "anthropic" ? "anthropic_api" : r.provider === "openai" ? "openai_api" : r.provider;
    const cr = s.credits[source];
    const offset = typeof cr?.balance_vnd === "number" && cr.credits_only_verified ? r.cost : null; // chỉ coi là credits bù khi đã xác minh chế độ chỉ-credits
    return { ...r, source, credits_offset: offset, paid_real: offset === null ? null : 0, shared_external: cr?.shared_external === true };
  });
  const total = bySource.reduce((a, x) => a + x.cost, 0);
  const outsideCredits = bySource.every((x) => x.credits_offset !== null) ? bySource.reduce((a, x) => a + (x.cost - (x.credits_offset ?? 0)), 0) : null;
  return { rows: bySource, total, outsideCredits, reserved, unknown };
}

/** Việc có nguy cơ trễ: hạn trong 24 giờ mà đang chờ/hoãn/chặn, kèm lý do gần nhất. */
export async function atRisk(c: PoolClient) {
  return (await c.query(
    `select t.id, t.title, t.agent_id, t.status, t.due_at, t.last_error,
            (select d.reason_code from kmc.rm_decisions d where d.task_id = t.id order by d.created_at desc limit 1) rm_reason,
            (select d.next_check_at from kmc.rm_decisions d where d.task_id = t.id order by d.created_at desc limit 1) next_check
       from kmc.tasks t
      where t.status in ('queued','blocked','running') and t.due_at < now() + interval '24 hours' and t.step_key is distinct from 'a01_session'
      order by t.due_at limit 15`)).rows as { id: string; title: string; agent_id: string; status: string; due_at: Date; last_error: string | null; rm_reason: string | null; next_check: Date | null }[];
}

export async function agentTable(c: PoolClient, f: Filters) {
  const p: unknown[] = [];
  const where = [`l.created_at >= ${SINCE[f.period]}`];
  if (f.provider) { p.push(f.provider); where.push(`l.provider = $${p.length}`); }
  if (f.agent) { p.push(f.agent); where.push(`l.agent_id = $${p.length}`); }
  const rows = (await c.query(
    `select l.agent_id, coalesce(l.provider, '-') provider, count(distinct coalesce(l.task_id::text, l.request_hash))::int jobs, count(*)::int calls,
            count(*) filter (where l.mode = 'subscription')::int max_runs,
            count(*) filter (where l.quality_ok)::int ok, count(*) filter (where l.quality_ok = false)::int bad,
            coalesce(sum(l.input_tokens),0)::bigint tin, coalesce(sum(l.output_tokens),0)::bigint tout, coalesce(sum(l.cache_read_tokens),0)::bigint tcache,
            coalesce(sum(l.cost_vnd),0)::float cost, percentile_cont(0.95) within group (order by l.latency_ms) filter (where l.mode = 'real') p95,
            count(*) filter (where l.escalated or l.error_code is not null)::int retries, count(*) filter (where l.mode = 'blocked')::int blocked
       from kmc.llm_calls l where ${where.join(" and ")} group by 1,2 order by cost desc`, p)).rows;
  const caps = (await c.query(
    `select scope, limit_amount::float l, spent::float sp, reserved::float rs from kmc.budgets where approved_by is not null and period_start = kmc.budget_period(scope) and scope like 'ai:agent:%'`)).rows;
  const rmp: unknown[] = [];
  const rmw = [`created_at >= ${SINCE[f.period]}`];
  if (f.taskType) { rmp.push(f.taskType); rmw.push(`task_type = $${rmp.length}`); }
  if (f.status) { rmp.push(f.status); rmw.push(`decision = $${rmp.length}`); }
  const rm = (await c.query(
    `select agent_id, count(*)::int n, count(*) filter (where decision <> 'RUN')::int not_run,
            (array_agg(reason_code order by created_at desc) filter (where decision <> 'RUN'))[1] last_reason,
            max(next_check_at) filter (where decision = 'DEFER') next_check
       from kmc.rm_decisions where ${rmw.join(" and ")} group by 1`, rmp)).rows;
  return rows.map((r) => {
    const cap = caps.find((x) => x.scope === `ai:agent:${r.agent_id}:day`);
    const d = rm.find((x) => x.agent_id === r.agent_id);
    return { ...r, reserved: cap ? cap.rs : 0, cap_left: cap ? Math.max(0, cap.l - cap.sp - cap.rs) : null, pass_rate: r.ok + r.bad ? r.ok / (r.ok + r.bad) : null,
      retry_rate: r.calls ? r.retries / r.calls : 0, rm_n: d?.n ?? 0, rm_not_run: d?.not_run ?? 0, last_reason: d?.last_reason ?? null, next_check: d?.next_check ?? null };
  }).filter((r) => !f.taskType && !f.status ? true : r.rm_n > 0);
}

export async function decisionHistory(c: PoolClient, agent: string | null, limit = 40) {
  // Ẩn dữ liệu nhạy cảm: không có prompt, nội dung khách hay khóa trong sổ quyết định (chỉ mã, lý do, số).
  return (await c.query(
    `select created_at, agent_id, purpose, task_type, priority, source, model, weight, est_cost_vnd::float est, decision, reason_code, explanation, next_check_at, mode, applied, checks
       from kmc.rm_decisions ${agent ? "where agent_id = $1" : ""} order by created_at desc limit ${Math.min(200, Math.max(1, limit))}`, agent ? [agent] : [])).rows;
}

/** Đề xuất hạn mức ngày mai cho A13 (thiết kế) và A14 (GPT duyệt) — theo việc thật cần × p90, không chia đều, không tự tăng trần. */
export async function designerProposals(c: PoolClient) {
  const roles = (await c.query("select agent_id, name, provider, model, enabled from kmc.agent_configs where is_current and agent_id in ('A13','A14')")).rows;
  const cs = (await c.query("select value from kmc.org_settings where key = 'creative_studio'")).rows[0]?.value ?? {};
  // Savepoint: một truy vấn lỗi không được làm hỏng cả transaction của trang.
  const need = async (sql: string) => {
    await c.query("savepoint rm_need");
    try { const n = Number((await c.query(sql)).rows[0]?.n ?? 0); await c.query("release savepoint rm_need"); return n; }
    catch { await c.query("rollback to savepoint rm_need"); return 0; }
  };
  const jobs: Record<string, number> = {
    A13: await need("select count(*)::int n from kmc.creative_docs where status in ('draft','needs_revision')"),
    A14: await need("select count(*)::int n from kmc.media_assets where review_status = 'pending_gpt_review'"),
  };
  const out = [];
  for (const a of ["A13", "A14"]) {
    const st = (await c.query(
      `with j as (select coalesce(task_id::text, request_hash) k, sum(cost_vnd)::float cost from kmc.llm_calls
                   where agent_id = $1 and mode in ('real','batch') and created_at > now() - interval '30 days' group by 1)
       select count(*)::int n, percentile_cont(0.9) within group (order by cost) p90 from j`, [a])).rows[0];
    const today = (await c.query(`select coalesce(sum(cost_vnd),0)::float s, count(*)::int n from kmc.llm_calls where agent_id = $1 and created_at >= ${SINCE.day}`, [a])).rows[0];
    const ok = (await c.query(`select count(*) filter (where quality_ok)::int ok from kmc.llm_calls where agent_id = $1 and created_at > now() - interval '30 days'`, [a])).rows[0].ok as number;
    const spent30 = (await c.query(`select coalesce(sum(cost_vnd),0)::float s from kmc.llm_calls where agent_id = $1 and created_at > now() - interval '30 days'`, [a])).rows[0].s as number;
    const cap = (await c.query("select limit_amount::float l from kmc.budgets where scope = $1 and approved_by is not null order by period_start desc limit 1", [`ai:agent:${a}:day`])).rows[0]?.l ?? null;
    const fallback = a === "A13" ? Number(cs.designer_max_cost_vnd ?? 3000) : Number(cs.review_max_cost_vnd ?? 3000);
    const prop = proposeAgentAllowance({ agentId: a, jobsNeeded: jobs[a], p90Cost: st.p90 === null ? null : Number(st.p90), samples: st.n, fallbackCost: Number.isFinite(fallback) ? fallback : null, approvedCap: cap });
    const r = roles.find((x) => x.agent_id === a);
    out.push({ agent: a, role: r ? `${r.name}${r.provider ? ` — ${r.provider}/${r.model}` : " — provider chưa chọn"}${r.enabled ? "" : " (tắt)"}` : "chưa có trong registry",
      jobs_open: jobs[a], today_cost: today.s, today_calls: today.n, cost_per_ok: ok ? spent30 / ok : null, cap, proposal: prop });
  }
  return out;
}

/** Cảnh báo quỹ 50/75/90/100 % — trong KMC (kind rm_fund_alert, không nằm trong danh sách gửi email), gộp trùng theo kỳ/mức. */
export async function rmFundAlerts(c: PoolClient, orgId: string, levels = [50, 75, 90, 100]): Promise<number> {
  const rows = (await c.query(
    `select scope, period_start, limit_amount::float l, (spent + reserved)::float u from kmc.budgets
      where approved_by is not null and period_start = kmc.budget_period(scope) and limit_amount > 0 and (spent + reserved) >= 0.5 * limit_amount`)).rows;
  let n = 0;
  for (const b of rows) {
    const lv = crossedLevels(b.u, b.l, levels);
    const top = lv[lv.length - 1];
    if (top === undefined) continue;
    const period = new Date(b.period_start).toISOString().slice(0, 10);
    const r = await c.query(
      `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
       select $1, u.id, 'rm_fund_alert', $2, $3, '/ai-resources', $4 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('ceo','admin')
       on conflict do nothing`,
      [orgId, `Quỹ ${b.scope}: đã dùng ${top}%`, `${Math.round(b.u).toLocaleString("vi-VN")} / ${Math.round(b.l).toLocaleString("vi-VN")} đ. ${top >= 100 ? "Chặn giữ chỗ mới trên quỹ này." : top >= 90 ? "Ngừng tác vụ tùy chọn trong quỹ này." : ""}`, `rm${top}:${b.scope}:${period}`]);
    n += r.rowCount ?? 0;
  }
  return n;
}

/** Báo cáo 06:30 (giờ VN): kết quả đêm, việc chưa xong + nguyên nhân, dư địa hôm nay, chi phí, đề xuất. Một lần/ngày. */
export async function buildMorningReport(c: PoolClient, now = new Date()) {
  const s = await rmSettings(c);
  const night = (await c.query(
    `select status, count(*)::int n from kmc.tasks where finished_at > now() - interval '12 hours' or (status in ('queued','blocked') and created_at > now() - interval '3 days' and step_key is distinct from 'a01_session') group by 1`)).rows;
  const deferred = (await c.query(
    `select reason_code, count(*)::int n from kmc.rm_decisions where created_at > now() - interval '12 hours' and decision <> 'RUN' group by 1 order by 2 desc limit 8`)).rows;
  const cost = (await c.query(`select coalesce(provider,'-') provider, coalesce(sum(cost_vnd),0)::float cost from kmc.llm_calls where created_at > now() - interval '12 hours' group by 1`)).rows;
  const mx = await maxOverview(c, s, now);
  const funds = (await c.query(
    `select scope, limit_amount::float l, (spent + reserved)::float u from kmc.budgets where approved_by is not null and period_start = kmc.budget_period(scope) and (scope in ('ai:day','ai:month') or scope like 'ai:bg:%')`)).rows;
  const risks = await atRisk(c);
  const actions: string[] = [];
  if (!mx.st.week.remainingPct && mx.st.week.origin === "UNKNOWN") actions.push("Chưa có số đo Max: cài bộ thu statusLine hoặc nhập tay trên Dashboard để RM điều phối batch Max.");
  if (mx.st.week.remainingPct !== null && mx.st.week.remainingPct <= 40) actions.push(`Max tuần còn ${mx.st.week.remainingPct}% — chỉ làm việc gần hạn.`);
  for (const d of deferred.slice(0, 3)) actions.push(`Xem ${d.n} việc bị hoãn/chặn vì ${d.reason_code}.`);
  if (risks.length) actions.push(`${risks.length} việc hạn trong 24 giờ chưa xong.`);
  return { day: ictDay(now), generated_at: now.toISOString(), mode: s.mode, operator: s.operator, night, deferred, cost_12h: cost, funds,
    max: { five: mx.st.five, week: mx.st.week, forecast_week: mx.weekFc }, at_risk: risks.map((r) => ({ title: r.title, agent: r.agent_id, due_at: r.due_at, why: r.rm_reason ?? r.last_error ?? r.status })), actions };
}

export async function runMorningReport(c: PoolClient, orgId: string, now = new Date()): Promise<boolean> {
  const s = await rmSettings(c);
  if (s.mode === "off" || ictHour(now) < s.config.windows.reportAt) return false;
  const day = ictDay(now);
  if ((await c.query("select 1 from kmc.rm_reports where day = $1", [day])).rowCount) return false;
  const body = await buildMorningReport(c, now);
  const ins = await c.query("insert into kmc.rm_reports (org_id, day, body) values ($1,$2,$3) on conflict do nothing", [orgId, day, JSON.stringify(body)]);
  if (!ins.rowCount) return false;
  await c.query(
    `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
     select $1, u.id, 'rm_report', $2, $3, '/ai-resources', 'rmreport:' || $4 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('ceo','admin')
     on conflict do nothing`, [orgId, `Báo cáo tài nguyên AI ${day.split("-").reverse().join("/")}`, body.actions.slice(0, 4).join(" ") || "Không có việc cần CEO xử lý.", day]);
  return true;
}

export const priorityLabel = (p: string) => PRIORITY_LABEL[p as Priority] ?? p;
