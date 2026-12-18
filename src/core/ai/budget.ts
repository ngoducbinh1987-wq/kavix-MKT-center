import type { PoolClient } from "pg";

/** Token Budget Manager — alerts and reporting. Enforcement lives in kmc.reserve_budget_v2 (atomic, fail closed). */

export const ALERT_LEVELS = [0.8, 1] as const;

/** Trần tháng cho phần AI CÓ THỂ PHÁT SINH TIỀN — mọi nhà cung cấp ngoài Anthropic (OpenAI API, Gemini/API ảnh).
    Anthropic API chỉ dùng trong credits cố định của gói Max (auto-reload tắt, CEO 16/12/2026) nên không tính vào đây.
    Là phạm vi TÙY CHỌN của reserve_budget_v2: chưa có dòng ngân sách CEO duyệt → không chặn; có dòng → vượt là chặn (fail closed). */
export const EXTRA_MONTH_SCOPE = "ai:extra:month";
export const extraMonthScopes = (provider: string | null | undefined): string[] => (provider && provider !== "anthropic" ? [EXTRA_MONTH_SCOPE] : []);

/** Notify CEO/Admin once per scope, period and level when spend+reserved crosses 80% / 100% of an approved cap. */
export async function checkBudgetAlerts(c: PoolClient, orgId: string): Promise<number> {
  const rows = (await c.query(
    `select scope, period_start, limit_amount, spent, reserved from kmc.budgets
      where limit_amount > 0 and approved_by is not null and period_start = kmc.budget_period(scope)
        and (spent + reserved) >= 0.8 * limit_amount`,
  )).rows;
  let n = 0;
  for (const b of rows) {
    const used = (Number(b.spent) + Number(b.reserved)) / Number(b.limit_amount);
    for (const lvl of ALERT_LEVELS) {
      if (used < lvl) continue;
      const pct = Math.round(lvl * 100);
      const period = new Date(b.period_start).toISOString().slice(0, 10);
      const r = await c.query(
        `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
         select $1, u.id, 'budget_alert', $2, $3, '/analytics/cost', $4 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('ceo','admin')
         on conflict do nothing`,
        [orgId, `${pct >= 100 ? "ĐÃ CHẠM" : "Đã dùng"} ${pct}% ngân sách ${b.scope}`,
          `Đã dùng ${Math.round(used * 100)}% (${Math.round(Number(b.spent)).toLocaleString("vi-VN")} đ + giữ chỗ ${Math.round(Number(b.reserved)).toLocaleString("vi-VN")} đ / ${Number(b.limit_amount).toLocaleString("vi-VN")} đ). ${pct >= 100 ? "Mọi lệnh gọi AI trả phí trong phạm vi này đang bị chặn." : ""}`,
          `budget${pct}:${b.scope}:${period}`],
      );
      if (r.rowCount) {
        n += r.rowCount;
        await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:budget','budget.alert','budget',$2,$3)",
          [orgId, b.scope, JSON.stringify({ level: pct, used: Math.round(used * 1000) / 10 })]);
      }
    }
  }
  return n;
}

export interface CostSummary {
  period: string;
  totals: { calls: number; paid_calls: number; cache_hits: number; batch_calls: number; blocked: number; escalations: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cost_vnd: number; saved_vnd: number };
  byModel: { provider: string; model: string; tier: string; calls: number; input_tokens: number; output_tokens: number; cost_vnd: number }[];
  byAgent: { agent_id: string; calls: number; cache_hits: number; escalations: number; cost_vnd: number }[];
  byCampaign: { campaign_id: string | null; name: string | null; cost_vnd: number; calls: number }[];
  topTasks: { task_id: string; root_id: string; title: string; status: string; cost_vnd: number; calls: number }[];
  perOutcome: { tasks_succeeded: number; cost_per_succeeded_task: number | null; qualified_leads: number; cost_per_qualified_lead: number | null };
}

export async function costSummary(c: PoolClient, days = 30): Promise<CostSummary> {
  const since = `now() - interval '${Math.max(1, Math.min(365, days))} days'`;
  const t = (await c.query(`select count(*)::int calls, count(*) filter (where mode in ('real','batch'))::int paid_calls, count(*) filter (where mode = 'cache_hit')::int cache_hits,
      count(*) filter (where mode = 'batch')::int batch_calls, count(*) filter (where mode = 'blocked')::int blocked, count(*) filter (where escalated and mode <> 'blocked')::int escalations,
      coalesce(sum(input_tokens),0)::int input_tokens, coalesce(sum(output_tokens),0)::int output_tokens, coalesce(sum(cache_read_tokens),0)::int cache_read_tokens,
      coalesce(sum(cost_vnd),0)::float cost_vnd, coalesce(sum(saved_vnd),0)::float saved_vnd from kmc.llm_calls where created_at > ${since}`)).rows[0];
  const byModel = (await c.query(`select provider, model, tier, count(*)::int calls, sum(input_tokens)::int input_tokens, sum(output_tokens)::int output_tokens, coalesce(sum(cost_vnd),0)::float cost_vnd
      from kmc.llm_calls where created_at > ${since} and provider is not null group by 1,2,3 order by cost_vnd desc`)).rows;
  const byAgent = (await c.query(`select agent_id, count(*)::int calls, count(*) filter (where mode = 'cache_hit')::int cache_hits, count(*) filter (where escalated)::int escalations, coalesce(sum(cost_vnd),0)::float cost_vnd
      from kmc.llm_calls where created_at > ${since} group by 1 order by cost_vnd desc`)).rows;
  const byCampaign = (await c.query(`select l.campaign_id, cp.name, coalesce(sum(l.cost_vnd),0)::float cost_vnd, count(*)::int calls
      from kmc.llm_calls l left join kmc.campaigns cp on cp.id = l.campaign_id where l.created_at > ${since} group by 1,2 order by cost_vnd desc`)).rows;
  const topTasks = (await c.query(`select l.task_id, t.root_id, t.title, t.status, coalesce(sum(l.cost_vnd),0)::float cost_vnd, count(*)::int calls
      from kmc.llm_calls l join kmc.tasks t on t.id = l.task_id where l.created_at > ${since} group by 1,2,3,4 order by cost_vnd desc limit 10`)).rows;
  const done = (await c.query(`select count(*)::int n from kmc.tasks where status = 'succeeded' and finished_at > ${since}`)).rows[0].n as number;
  const ql = (await c.query(`select count(distinct lead_id)::int n from kmc.lead_events where to_stage in ('qualified','quoted','won') and actor like 'user:%' and created_at > ${since}`)).rows[0].n as number;
  return {
    period: `${days} ngày`,
    totals: t,
    byModel, byAgent, byCampaign, topTasks,
    perOutcome: { tasks_succeeded: done, cost_per_succeeded_task: done ? t.cost_vnd / done : null, qualified_leads: ql, cost_per_qualified_lead: ql ? t.cost_vnd / ql : null },
  };
}
