import { z } from "zod";
import { apiHandler } from "@/lib/api";
import { requireAction, assertSameOrigin, db } from "@/lib/session";
import { setKillSwitch } from "@/core/control";

const Body = z.object({ scope: z.enum(["all", "channel:wordpress", "channel:social", "channel:email", "ads"]).default("all"), active: z.boolean(), reason: z.string().min(3).max(300) });

/** POST /api/control/kill-switch — CEO/Admin stop external actions. */
export const POST = apiHandler(async (req: Request) => {
  await assertSameOrigin();
  const u = await requireAction("killswitch.set");
  const b = Body.parse(await req.json());
  await db(u, (c) => setKillSwitch(c, u.orgId, b.scope, b.active, b.reason, `user:${u.userId}`));
  return { scope: b.scope, active: b.active };
});
