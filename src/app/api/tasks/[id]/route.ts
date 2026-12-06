import { apiHandler } from "@/lib/api";
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";

/** GET /api/tasks/:id — trace, artifacts, status (tenant scoped by RLS). */
export const GET = apiHandler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new AppError("BAD_ID", "ID không hợp lệ", 400);
  const u = await requireAction("task.read");
  return db(u, async (c) => {
    const t = (await c.query("select root_id from kmc.tasks where id = $1", [id])).rows[0];
    if (!t) throw new AppError("NOT_FOUND", "Không tìm thấy", 404);
    const tasks = (await c.query("select id, parent_id, workflow_id, step_key, agent_id, title, status, attempts, output_json, last_error, due_at, created_at, finished_at from kmc.tasks where root_id = $1 order by created_at", [t.root_id])).rows;
    const ids = tasks.map((x) => x.id);
    const runs = (await c.query("select task_id, attempt, mode, provider, model, status, input_tokens, output_tokens, cost_vnd, latency_ms, error_code, started_at, ended_at from kmc.agent_runs where task_id = any($1) order by started_at", [ids])).rows;
    const artifacts = (await c.query("select id, task_id, kind, title, hash, created_at from kmc.artifacts where task_id = any($1)", [ids])).rows;
    return { root_id: t.root_id, tasks, runs, artifacts };
  });
});
