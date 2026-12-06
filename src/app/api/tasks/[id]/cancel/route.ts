import { apiHandler } from "@/lib/api";
import { requireAction, assertSameOrigin, db } from "@/lib/session";
import { cancelTree } from "@/core/workflows";

/** POST /api/tasks/:id/cancel — CEO/Admin. */
export const POST = apiHandler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  await assertSameOrigin();
  const { id } = await ctx.params;
  const u = await requireAction("task.cancel");
  const n = await db(u, async (c) => {
    const k = await cancelTree(c, id, `user:${u.userId}`);
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,'task.cancel','task',$3)", [u.orgId, `user:${u.userId}`, id]);
    return k;
  });
  return { cancelled: n };
});
