import { z } from "zod";
import { apiHandler } from "@/lib/api";
import { requireAction, assertSameOrigin, db } from "@/lib/session";
import { changeLeadStage, STAGES } from "@/core/leads";

const Body = z.object({ to: z.enum(STAGES), note: z.string().max(1000).default("") });

/** POST /api/leads/:id/stage — assigned Sales (or CEO) moves the pipeline. */
export const POST = apiHandler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  await assertSameOrigin();
  const { id } = await ctx.params;
  const u = await requireAction("lead.stage");
  const b = Body.parse(await req.json());
  return db(u, (c) => changeLeadStage(c, { userId: u.userId, role: u.role, orgId: u.orgId }, id, b.to, b.note));
});
