/** Daily read-only sync of Google Search Console + GA4 into kmc.metrics_daily.
 *  Runs from the worker tick; does real work at most once every SYNC_EVERY_H hours per provider.
 *  Config (non-secret) lives in kmc.integrations.config: gsc.site_url, ga4.property_id. Key: env GOOGLE_SA_JSON. */
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { ictDate } from "@/lib/util";
import { ga4AdsLinks, ga4Daily, gscDaily, gscTopQueries, serviceAccountFromEnv, type MetricRow, type ServiceAccount } from "./adapters/google";

const SYNC_EVERY_H = 20;
const LOOKBACK_DAYS = 30; // re-read the last 30 days every run: GSC data lands 2–3 days late and gets revised

export type GoogleProvider = "gsc" | "ga4";

function range(now = new Date()) {
  const to = ictDate(new Date(now.getTime() - 24 * 3600_000));
  const from = ictDate(new Date(now.getTime() - LOOKBACK_DAYS * 24 * 3600_000));
  return { from, to };
}

export async function fetchProvider(sa: ServiceAccount, provider: GoogleProvider, config: Record<string, unknown>, from: string, to: string): Promise<{ rows: MetricRow[]; source: string }> {
  if (provider === "gsc") {
    const site = String(config.site_url ?? "");
    if (!site) throw new Error("Chưa đặt gsc.config.site_url");
    return { rows: await gscDaily(sa, site, from, to), source: `GSC API ${site}` };
  }
  const prop = String(config.property_id ?? "");
  if (!prop) throw new Error("Chưa đặt ga4.config.property_id");
  return { rows: await ga4Daily(sa, prop, from, to), source: `GA4 API property ${prop}` };
}

export async function saveRows(c: PoolClient, orgId: string, provider: GoogleProvider, rows: MetricRow[], source: string) {
  for (const r of rows) {
    await c.query(
      `insert into kmc.metrics_daily (org_id, date, channel, metric_name, dimension, value, source_ref, synced_at, coverage) values ($1,$2,$3,$4,$5,$6,$7, now(), 'full')
       on conflict (org_id, date, channel, coalesce(campaign_id, '00000000-0000-0000-0000-000000000000'::uuid), metric_name, dimension)
       do update set value = excluded.value, source_ref = excluded.source_ref, synced_at = now(), coverage = 'full'`,
      [orgId, r.date, r.channel ?? provider, r.metric, r.dimension, r.value, source],
    );
  }
}

/** Sync every due Google provider for one org. Never throws; errors are written to kmc.integrations. */
export async function syncGoogle(orgId: string, opts: { force?: boolean; now?: Date } = {}): Promise<{ provider: string; ok: boolean; rows: number; detail: string }[]> {
  const ctx = { orgId, actor: "system:sync", role: "kmc_worker" as const };
  const sa = serviceAccountFromEnv();
  const due = await withOrg(ctx, async (c) =>
    (await c.query(
      `select provider, config from kmc.integrations
        where provider in ('gsc','ga4') and mode = 'read'
          and ($1 or coalesce((config->>'last_attempt_at')::timestamptz, last_sync_at, '-infinity') < now() - make_interval(hours => $2))`,
      [!!opts.force, SYNC_EVERY_H],
    )).rows as { provider: GoogleProvider; config: Record<string, unknown> }[],
  );
  const out: { provider: string; ok: boolean; rows: number; detail: string }[] = [];
  if (!sa) {
    // Not configured yet: say so, but do not start the 20-hour back-off (sync runs as soon as the key is set).
    if (due.length) await withOrg(ctx, (c) => c.query("update kmc.integrations set health = 'not_configured', last_error = 'Chưa đặt GOOGLE_SA_JSON trên máy chủ' where provider = any($1) and health <> 'not_configured'", [due.map((d) => d.provider)]));
    return due.map((d) => ({ provider: d.provider, ok: false, rows: 0, detail: "Chưa đặt GOOGLE_SA_JSON trên máy chủ" }));
  }
  for (const d of due) {
    const { from, to } = range(opts.now);
    try {
      const { rows, source } = await fetchProvider(sa, d.provider, d.config ?? {}, from, to);
      await withOrg(ctx, async (c) => {
        await saveRows(c, orgId, d.provider, rows, source);
        if (d.provider === "gsc") {
          // Real search queries → A01 keyword proposals. A failure here must not break the daily metrics sync.
          const site = String(d.config?.site_url ?? "");
          const queries = await gscTopQueries(sa, site, from, to).catch(() => null);
          if (queries) {
            await c.query(
              `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'gsc_top_queries',$2,'approved','system:sync')
               on conflict (org_id, key) do update set value = excluded.value, status = 'approved', updated_by = 'system:sync', updated_at = now()`,
              [orgId, JSON.stringify({ site, from, to, synced_at: new Date().toISOString(), rows: queries })],
            );
          }
        }
        if (d.provider === "ga4") {
          const adRows = rows.filter((r) => r.channel === "google_ads" && r.metric === "ad_spend_vnd");
          const links = await ga4AdsLinks(sa, String(d.config?.property_id ?? "")).catch(() => null);
          if (adRows.length || links?.length) {
            const total = Math.round(adRows.reduce((a, r) => a + r.value, 0)).toLocaleString("vi-VN");
            await c.query("update kmc.integrations set mode = 'read', health = 'ok', last_sync_at = now(), last_error = $1, updated_at = now() where provider = 'google_ads'",
              [`Qua liên kết GA4${links?.length ? ` (Google Ads ${links.join(", ")})` : ""}: chi phí ${from}→${to} = ${total} đ${adRows.length ? ` (${adRows.length} ngày có chi)` : " — chưa có chiến dịch chạy"}`]);
          }
        }
        await c.query("update kmc.integrations set health = 'ok', last_sync_at = now(), last_error = $2, config = config || jsonb_build_object('last_attempt_at', now()), updated_at = now() where provider = $1",
          [d.provider, `${from}→${to}: ${rows.length} giá trị`]);
        await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:sync','metrics.sync','integration',$2,$3)",
          [orgId, d.provider, JSON.stringify({ from, to, values: rows.length })]);
      });
      out.push({ provider: d.provider, ok: true, rows: rows.length, detail: source });
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      // Back off: record the attempt so a broken config is retried after SYNC_EVERY_H, not every minute.
      await withOrg(ctx, (c) => c.query("update kmc.integrations set health = 'error', last_error = $2, config = config || jsonb_build_object('last_attempt_at', now()), updated_at = now() where provider = $1", [d.provider, msg])).catch(() => undefined);
      out.push({ provider: d.provider, ok: false, rows: 0, detail: msg });
    }
  }
  return out;
}
