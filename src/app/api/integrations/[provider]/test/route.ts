import { apiHandler } from "@/lib/api";
import { requireAction, assertSameOrigin, db } from "@/lib/session";
import { recordTest, testIntegration } from "@/core/integration-test";

/** POST /api/integrations/:provider/test — Admin checks real permissions (no writes). */
export const POST = apiHandler(async (_req: Request, ctx: { params: Promise<{ provider: string }> }) => {
  await assertSameOrigin();
  const { provider } = await ctx.params;
  const u = await requireAction("integration.manage");
  const result = await db(u, (c) => testIntegration(c, provider));
  await db(u, (c) => recordTest(c, u.orgId, `user:${u.userId}`, provider, result));
  return result;
});
