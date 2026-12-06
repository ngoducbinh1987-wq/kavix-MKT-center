import { z } from "zod";
import { apiHandler } from "@/lib/api";
import { requireAction, assertSameOrigin, db } from "@/lib/session";
import { createWorkflowRun } from "@/core/workflows";
import { kickAfterResponse } from "@/worker/kick-after";

const Body = z.object({ workflow_id: z.enum(["W01", "W02", "W03", "W09", "W10"]), params: z.record(z.string(), z.unknown()).default({}), title: z.string().max(120).optional(), idempotency_key: z.string().max(120).optional() });

/** POST /api/tasks — assign work, creates the DAG (CEO/Marketing/Admin). */
export const POST = apiHandler(async (req: Request) => {
  await assertSameOrigin();
  const u = await requireAction("task.create");
  const b = Body.parse(await req.json());
  const run = await db(u, (c) => createWorkflowRun(c, { orgId: u.orgId, workflowId: b.workflow_id, params: b.params, createdBy: `user:${u.userId}`, ownerUserId: u.userId, title: b.title, runKey: b.idempotency_key ? `api:${u.userId}:${b.idempotency_key}` : undefined }));
  kickAfterResponse();
  return { root_id: run.rootId, task_ids: run.taskIds, duplicate: run.duplicate };
});

/** GET /api/tasks — recent runs. */
export const GET = apiHandler(async () => {
  const u = await requireAction("task.read");
  return db(u, async (c) => ({ tasks: (await c.query("select id, root_id, workflow_id, step_key, agent_id, title, status, due_at, created_at from kmc.tasks order by created_at desc limit 100")).rows }));
});
