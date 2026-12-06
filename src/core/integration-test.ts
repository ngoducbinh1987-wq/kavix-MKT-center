/** Real permission checks for each connection (read-only: no post, no email, no paid model call). */
import type { PoolClient } from "pg";
import { testConnection, wpDraftConfig } from "./adapters/wordpress";
import { serviceAccountFromEnv } from "./adapters/google";
import { smtpConfigFromEnv, verifySmtp } from "./adapters/email";
import { fetchProvider } from "./sync";
import { AppError, ictDate } from "@/lib/util";

export const TESTABLE = ["wordpress", "anthropic", "openai", "website_form", "gsc", "ga4", "email_internal"];

export async function testIntegration(c: PoolClient, provider: string): Promise<{ ok: boolean; detail: string }> {
  if (provider === "wordpress") {
    const cfg = wpDraftConfig();
    if (!cfg) return { ok: false, detail: "Chưa đặt WP_PRODUCTION_URL/USER/APP_PASSWORD + WP_DRAFTS_ON_PRODUCTION=yes (hoặc WP_STAGING_*)" };
    const r = await testConnection(cfg).catch((e) => ({ ok: false, detail: String(e.message ?? e) }));
    if (r.ok && cfg.draftOnly) {
      r.detail = `${cfg.baseUrl} (chỉ bản nháp) — ${r.detail}${/publish_posts=true/.test(r.detail) ? " — CẢNH BÁO: user này có quyền đăng bài, nên đổi sang vai trò Contributor" : ""}`;
    }
    return r;
  }
  if (provider === "anthropic" || provider === "openai") {
    const has = !!process.env[provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"];
    return { ok: has, detail: has ? "Có API key trên máy chủ (chưa gọi model — tránh phát sinh chi phí)" : "Chưa có API key trên máy chủ" };
  }
  if (provider === "website_form") {
    const has = !!process.env.WEBHOOK_SECRET_WEBSITE_FORM;
    return { ok: has, detail: has ? "Có secret ký webhook" : "Chưa đặt WEBHOOK_SECRET_WEBSITE_FORM" };
  }
  if (provider === "gsc" || provider === "ga4") {
    const sa = serviceAccountFromEnv();
    if (!sa) return { ok: false, detail: "Chưa đặt GOOGLE_SA_JSON trên máy chủ" };
    const config = (await c.query("select config from kmc.integrations where provider = $1", [provider])).rows[0]?.config ?? {};
    const to = ictDate(new Date(Date.now() - 24 * 3600_000));
    const from = ictDate(new Date(Date.now() - 7 * 24 * 3600_000));
    return fetchProvider(sa, provider, config, from, to)
      .then((r) => ({ ok: true, detail: `${sa.client_email} đọc được ${r.source}: ${r.rows.length} giá trị (7 ngày)` }))
      .catch((e) => ({ ok: false, detail: String(e.message ?? e) }));
  }
  if (provider === "email_internal") {
    const cfg = smtpConfigFromEnv();
    return cfg ? verifySmtp(cfg) : { ok: false, detail: "Chưa đặt SMTP_USER/SMTP_PASS trên máy chủ" };
  }
  throw new AppError("UNSUPPORTED", `Chưa có bộ kiểm tra cho ${provider}`, 400);
}

export async function recordTest(c: PoolClient, orgId: string, actor: string, provider: string, result: { ok: boolean; detail: string }) {
  await c.query("update kmc.integrations set health = $2, last_error = $3, updated_at = now() where provider = $1", [provider, result.ok ? "ok" : "error", result.detail]);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, result, detail) values ($1,$2,'integration.test','integration',$3,$4,$5)",
    [orgId, actor, provider, result.ok ? "ok" : "error", JSON.stringify(result)]);
}
