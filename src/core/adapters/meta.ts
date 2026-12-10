/** Meta (Facebook) read-only adapter: Marketing API insights for one ad account.
 *  Token = a system-user token of the business portfolio, stored ONLY in server env META_ACCESS_TOKEN
 *  (scopes ads_read, read_insights). Ad account id in META_AD_ACCOUNT_ID (digits, with or without "act_").
 *  Nothing here creates, edits or pays for ads. */
import type { MetricRow } from "./google";

// v21.0 bị Meta gỡ ngày 21/01/2027 → dùng v25.0 (ổn định).
export const GRAPH = `https://graph.facebook.com/${(process.env.META_API_VERSION ?? "v25.0").trim()}`;

export interface MetaConfig { token: string; adAccountId: string }

export function metaConfigFromEnv(env: Record<string, string | undefined> = process.env): MetaConfig | null {
  const token = (env.META_ACCESS_TOKEN ?? "").trim();
  const raw = (env.META_AD_ACCOUNT_ID ?? "").trim().replace(/^act_/, "");
  if (!token || !/^\d{5,}$/.test(raw)) return null;
  return { token, adAccountId: raw };
}

async function graph<T>(cfg: MetaConfig, path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${GRAPH}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  // Token goes in the Authorization header, never in the logged URL.
  const res = await fetch(url, { headers: { Authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(20_000) });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
  if (!res.ok || body.error) throw new Error(`Meta API ${res.status}: ${body.error?.message ?? "lỗi không rõ"}`);
  return body;
}

/** Account name/currency/status — a free permission check. */
export async function metaAccountInfo(cfg: MetaConfig): Promise<{ name: string; currency: string; status: number }> {
  const r = await graph<{ name: string; currency: string; account_status: number }>(cfg, `act_${cfg.adAccountId}`, { fields: "name,currency,account_status" });
  return { name: r.name, currency: r.currency, status: r.account_status };
}

const LEAD_ACTIONS = new Set(["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead"]);
const MSG_ACTIONS = new Set(["onsite_conversion.messaging_conversation_started_7d"]);

/** Daily account-level spend/clicks/impressions/leads/messages for [from, to] (YYYY-MM-DD, account time zone).
 *  Days with no delivery are skipped (Meta returns no row). Spend is converted to VND only if the account is VND. */
export async function metaDaily(cfg: MetaConfig, from: string, to: string): Promise<MetricRow[]> {
  const info = await metaAccountInfo(cfg);
  if (info.currency !== "VND") throw new Error(`Tài khoản quảng cáo dùng ${info.currency}, hệ thống chỉ ghi VND`);
  type Row = { date_start: string; spend?: string; impressions?: string; clicks?: string; actions?: { action_type: string; value: string }[] };
  const out: MetricRow[] = [];
  let after: string | undefined;
  for (let page = 0; page < 10; page++) {
    const r = await graph<{ data: Row[]; paging?: { cursors?: { after?: string }; next?: string } }>(cfg, `act_${cfg.adAccountId}/insights`, {
      level: "account",
      time_increment: "1",
      time_range: JSON.stringify({ since: from, until: to }),
      fields: "spend,impressions,clicks,actions",
      limit: "100",
      ...(after ? { after } : {}),
    });
    for (const d of r.data ?? []) {
      const sum = (set: Set<string>) => (d.actions ?? []).filter((a) => set.has(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0);
      const vals: [string, number][] = [
        ["ad_spend_vnd", Number(d.spend ?? 0)],
        ["clicks", Number(d.clicks ?? 0)],
        ["impressions", Number(d.impressions ?? 0)],
        ["leads", sum(LEAD_ACTIONS)],
        ["messages", sum(MSG_ACTIONS)],
      ];
      for (const [metric, value] of vals) if (Number.isFinite(value) && value > 0) out.push({ date: d.date_start, metric, dimension: "", value, channel: "meta_ads" });
    }
    if (!r.paging?.next || !r.paging.cursors?.after) break;
    after = r.paging.cursors.after;
  }
  return out;
}
