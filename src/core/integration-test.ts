/** Real permission checks for each connection (read-only: no post, no email, no paid model call). */
import type { PoolClient } from "pg";
import { testConnection, wpDraftConfig } from "./adapters/wordpress";
import { serviceAccountFromEnv } from "./adapters/google";
import { smtpConfigFromEnv, verifySmtp } from "./adapters/email";
import { fetchProvider } from "./sync";
import { fbConfigFromEnv, testPage } from "./adapters/facebook";
import { metaAccountInfo, metaConfigFromEnv } from "./adapters/meta";
import { aiMode, providerHeaders, providerUrl } from "./ai/gateway";
import { AppError, ictDate } from "@/lib/util";

export const TESTABLE = ["wordpress", "anthropic", "openai", "website_form", "gsc", "ga4", "email_internal", "meta_ads", "facebook"];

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
    const env = provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY";
    if (!process.env[env]) return { ok: false, detail: `Chưa có ${env} trên máy chủ` };
    // Free check: list models (no tokens billed). Also confirm the routed models exist for this key.
    const res = await fetch(providerUrl(provider, "/v1/models?limit=1000"), { headers: providerHeaders(provider), signal: AbortSignal.timeout(15_000) }).catch((e) => e as Error);
    if (res instanceof Error) return { ok: false, detail: `Không gọi được ${provider}: ${res.message}` };
    if (!res.ok) return { ok: false, detail: `${provider} từ chối key: HTTP ${res.status}` };
    const ids = new Set((((await res.json().catch(() => ({}))) as { data?: { id: string }[] }).data ?? []).map((m) => m.id));
    const wanted = (await c.query("select distinct model from kmc.model_prices where provider = $1", [provider])).rows.map((r) => r.model as string);
    const missing = wanted.filter((m) => !ids.has(m));
    const routes = (await c.query("select tier, model from kmc.model_routes where enabled and provider = $1 order by tier", [provider])).rows.map((r) => `${r.tier}=${r.model}`);
    return {
      ok: true, // key works; an unlisted model is only a warning (aliases may not appear in the list)
      detail: `Key hợp lệ (${ids.size} model, AI_MODE=${aiMode()}). ${routes.length ? `Đang dùng: ${routes.join(", ")}.` : "Chưa gán tầng nào."}${missing.length ? ` Lưu ý: danh sách model của key không có ${missing.join(", ")} — kiểm tra tên model` : ""}`,
    };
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
  if (provider === "facebook") {
    const cfg = fbConfigFromEnv();
    return cfg ? testPage(cfg).catch((e) => ({ ok: false, detail: String(e.message ?? e) })) : { ok: false, detail: "Chưa nhập mã truy cập Facebook trên máy chủ (FB_ACCESS_TOKEN)" };
  }
  if (provider === "meta_ads") {
    const cfg = metaConfigFromEnv();
    if (!cfg) return { ok: false, detail: "Chưa đặt META_ACCESS_TOKEN / META_AD_ACCOUNT_ID trên máy chủ" };
    const STATUS: Record<number, string> = { 1: "đang hoạt động", 2: "bị vô hiệu hóa", 3: "chưa thanh toán", 7: "đang xét duyệt rủi ro", 9: "trong thời gian ân hạn", 101: "đã đóng" };
    return metaAccountInfo(cfg)
      .then((i) => ({ ok: true, detail: `Đọc được tài khoản quảng cáo ${i.name} (act_${cfg.adAccountId}, ${i.currency}, ${STATUS[i.status] ?? `trạng thái ${i.status}`})` }))
      .catch((e) => ({ ok: false, detail: String(e.message ?? e) }));
  }
  throw new AppError("UNSUPPORTED", `Chưa có bộ kiểm tra cho ${provider}`, 400);
}

export async function recordTest(c: PoolClient, orgId: string, actor: string, provider: string, result: { ok: boolean; detail: string }) {
  await c.query("update kmc.integrations set health = $2, last_error = $3, updated_at = now() where provider = $1", [provider, result.ok ? "ok" : "error", result.detail]);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, result, detail) values ($1,$2,'integration.test','integration',$3,$4,$5)",
    [orgId, actor, provider, result.ok ? "ok" : "error", JSON.stringify(result)]);
}
