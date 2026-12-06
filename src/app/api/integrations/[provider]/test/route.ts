import { apiHandler } from "@/lib/api";
import { requireAction, assertSameOrigin, db } from "@/lib/session";
import { testConnection, wpConfigFromEnv } from "@/core/adapters/wordpress";
import { AppError } from "@/lib/util";

/** POST /api/integrations/:provider/test — Admin checks real permissions (no writes). */
export const POST = apiHandler(async (_req: Request, ctx: { params: Promise<{ provider: string }> }) => {
  await assertSameOrigin();
  const { provider } = await ctx.params;
  const u = await requireAction("integration.manage");
  let result: { ok: boolean; detail: string };
  if (provider === "wordpress") {
    const cfg = wpConfigFromEnv("staging");
    result = cfg ? await testConnection(cfg).catch((e) => ({ ok: false, detail: String(e.message ?? e) })) : { ok: false, detail: "Chưa đặt WP_STAGING_URL/USER/APP_PASSWORD" };
  } else if (provider === "anthropic" || provider === "openai") {
    const has = !!process.env[provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"];
    result = { ok: has, detail: has ? "Có API key trên máy chủ (chưa gọi model — tránh phát sinh chi phí)" : "Chưa có API key trên máy chủ" };
  } else if (provider === "website_form") {
    result = { ok: !!process.env.WEBHOOK_SECRET_WEBSITE_FORM, detail: process.env.WEBHOOK_SECRET_WEBSITE_FORM ? "Có secret ký webhook" : "Chưa đặt WEBHOOK_SECRET_WEBSITE_FORM" };
  } else throw new AppError("UNSUPPORTED", `Chưa có bộ kiểm tra cho ${provider}`, 400);
  await db(u, async (c) => {
    await c.query("update kmc.integrations set health = $2, last_error = $3, updated_at = now() where provider = $1", [provider, result.ok ? "ok" : "error", result.ok ? null : result.detail]);
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, result, detail) values ($1,$2,'integration.test','integration',$3,$4,$5)", [u.orgId, `user:${u.userId}`, provider, result.ok ? "ok" : "error", JSON.stringify(result)]);
  });
  return result;
});
