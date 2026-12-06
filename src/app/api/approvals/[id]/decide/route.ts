import { z } from "zod";
import { apiHandler, auditDenied } from "@/lib/api";
import { requireAction, assertSameOrigin, db } from "@/lib/session";
import { decideApproval } from "@/core/approvals";
import { kickAfterResponse } from "@/worker/kick-after";

const Body = z.object({ decision: z.enum(["approved", "rejected"]), hash: z.string().min(16), note: z.string().max(1000).default("") });

/** POST /api/approvals/:id/decide — approve/reject exactly one hash. */
export const POST = apiHandler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  await assertSameOrigin();
  const { id } = await ctx.params;
  const u = await requireAction("approval.read");
  const b = Body.parse(await req.json());
  try {
    const r = await db(u, (c) => decideApproval(c, { userId: u.userId, role: u.role, orgId: u.orgId }, id, b.decision, b.note, b.hash));
    kickAfterResponse();
    return { id, status: r.status };
  } catch (e) {
    await auditDenied(u, e);
    throw e;
  }
});
