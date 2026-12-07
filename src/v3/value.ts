/* KMC V3 — cổng giá trị: tiền AI phải đi vào việc kinh doanh. Kiểm trước khi gọi, bằng SQL, 0 đồng.
   Số thật 06–07/12/2026 (V2.3): 26% tiền AI là benchmark/đề thi, 30% là lượt gọi lỗi. */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { positionOf } from "./positions";
import type { V3Config } from "./config";

/** Bước chỉ để tự đánh giá hệ thống, không tạo kết quả kinh doanh. */
export const EVAL_PURPOSES = ["work_answer", "grade", "direct_answer", "judge"];
const MONTH = "date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'";

export async function evalSpend(c: PoolClient): Promise<number> {
  return Number((await c.query(
    `select coalesce(sum(l.cost_vnd),0)::float v from kmc.llm_calls l left join kmc.tasks t on t.id = l.task_id left join kmc.tasks r on r.id = t.root_id
      where l.created_at >= ${MONTH} and (l.purpose = any($1) or t.workflow_id in ('W16','W23') or coalesce(r.input_json->>'benchmark','') in ('true','1'))`, [EVAL_PURPOSES])).rows[0].v);
}

/** Ném lỗi khi lượt gọi không được phép chi. `est` = ước tính trần của lượt gọi. */
export async function assertWorthSpending(c: PoolClient, cfg: V3Config, agentId: string, purpose: string, taskId: string | null, est: number): Promise<void> {
  if (!cfg.enabled) return;
  const t = taskId ? (await c.query("select t.workflow_id wf, coalesce(r.input_json->>'benchmark','') in ('true','1') bench from kmc.tasks t left join kmc.tasks r on r.id = t.root_id where t.id = $1", [taskId])).rows[0] : null;
  if (EVAL_PURPOSES.includes(purpose) || t?.bench || ["W16", "W23"].includes(t?.wf ?? "")) {
    const used = await evalSpend(c);
    if (used + est > cfg.eval_month_cap_vnd) throw new AppError("EVAL_CAP", `Việc tự đánh giá đã dùng ${Math.round(used)} đ / trần ${cfg.eval_month_cap_vnd} đ tháng này — nhường ngân sách cho việc kinh doanh`);
    const d = (await c.query("select limit_amount::float lim, (spent + reserved)::float used from kmc.budgets where scope = 'ai:day' and period_start = kmc.budget_period('ai:day')")).rows[0];
    if (d && d.used + est > d.lim * 0.5) throw new AppError("EVAL_CAP", "Việc tự đánh giá chỉ chạy khi hạn mức ngày còn trên 50%");
  }
  const pos = cfg.position_caps ? positionOf(agentId) : null;
  if (pos) {
    const r = (await c.query(
      `select p.month_cap_vnd::float cap, (select coalesce(sum(cost_vnd),0)::float from kmc.llm_calls where agent_id = any($2) and created_at >= ${MONTH}) used from kmc.positions p where p.id = $1`, [pos.id, pos.agents])).rows[0];
    if (r && r.used + est > r.cap) throw new AppError("BUDGET_EXCEEDED", `BUDGET_EXCEEDED:ai:position:${pos.id}:month — ${pos.name} đã dùng ${Math.round(r.used)} đ / ${Math.round(r.cap)} đ tháng này`);
  }
}
