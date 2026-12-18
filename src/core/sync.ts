/** Daily read-only sync of Google Search Console + GA4 into kmc.metrics_daily.
 *  Runs from the worker tick; does real work at most once every SYNC_EVERY_H hours per provider.
 *  Config (non-secret) lives in kmc.integrations.config: gsc.site_url, ga4.property_id. Key: env GOOGLE_SA_JSON. */
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { ictDate } from "@/lib/util";
import { metaAccountInfo, metaConfigFromEnv, metaDaily } from "./adapters/meta";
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

export async function saveRows(c: PoolClient, orgId: string, provider: GoogleProvider | "meta_ads", rows: MetricRow[], source: string) {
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
            // 18/12/2026: giữ lịch sử thứ hạng từng truy vấn (bản trên bị ghi đè mỗi ngày) → A01/CEO so tuần này với tuần trước. 0 đ AI.
            for (const q of queries.slice(0, 200)) for (const [m, v] of [["position", q.position], ["impressions", q.impressions], ["clicks", q.clicks]] as const) {
              if (!Number.isFinite(Number(v))) continue;
              await c.query(
                `insert into kmc.metrics_daily (org_id, date, channel, metric_name, dimension, value, source_ref, synced_at) values ($1,$2,'gsc_query',$3,$4,$5,'gsc:28d',now())
                 on conflict (org_id, date, channel, coalesce(campaign_id, '00000000-0000-0000-0000-000000000000'::uuid), metric_name, dimension) do update set value = excluded.value, synced_at = now()`,
                [orgId, to, m, String(q.query).slice(0, 200), Number(v)]);
            }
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

/** Daily read-only sync of Meta Ads (account level) into kmc.metrics_daily, channel 'meta_ads'.
 *  First successful run imports the last 365 days of history; later runs re-read 30 days (Meta revises recent days).
 *  Never throws. Does nothing until META_ACCESS_TOKEN + META_AD_ACCOUNT_ID are set. */
export async function syncMeta(orgId: string, opts: { force?: boolean; now?: Date } = {}): Promise<{ provider: string; ok: boolean; rows: number; detail: string }[]> {
  const ctx = { orgId, actor: "system:sync", role: "kmc_worker" as const };
  const cfg = metaConfigFromEnv();
  const due = await withOrg(ctx, async (c) =>
    (await c.query(
      `select config from kmc.integrations
        where provider = 'meta_ads'
          and ($1 or coalesce((config->>'last_attempt_at')::timestamptz, last_sync_at, '-infinity') < now() - make_interval(hours => $2))`,
      [!!opts.force, SYNC_EVERY_H],
    )).rows[0] as { config: Record<string, unknown> } | undefined,
  );
  if (!due) return [];
  if (!cfg) return [{ provider: "meta_ads", ok: false, rows: 0, detail: "Chưa đặt META_ACCESS_TOKEN / META_AD_ACCOUNT_ID" }];
  const now = opts.now ?? new Date();
  const backfilled = !!due.config?.backfilled_at;
  const to = ictDate(now);
  const from = ictDate(new Date(now.getTime() - (backfilled ? LOOKBACK_DAYS : 365) * 24 * 3600_000));
  try {
    const info = await metaAccountInfo(cfg);
    const rows = await metaDaily(cfg, from, to);
    const spend = Math.round(rows.filter((r) => r.metric === "ad_spend_vnd").reduce((a, r) => a + r.value, 0));
    await withOrg(ctx, async (c) => {
      await saveRows(c, orgId, "meta_ads", rows, `Meta Marketing API act_${cfg.adAccountId}`);
      await c.query(
        `update kmc.integrations set mode = 'read', health = 'ok', last_sync_at = now(), last_error = $1,
           config = config || jsonb_build_object('last_attempt_at', now(), 'ad_account_id', $2::text, 'account_name', $3::text)
                    || case when $4 then '{}'::jsonb else jsonb_build_object('backfilled_at', now()) end,
           updated_at = now()
         where provider = 'meta_ads'`,
        [`${info.name} (act_${cfg.adAccountId}) ${from}→${to}: chi phí ${spend.toLocaleString("vi-VN")} đ${spend ? "" : " — chưa có quảng cáo chạy"}`, cfg.adAccountId, info.name, backfilled],
      );
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:sync','metrics.sync','integration','meta_ads',$2)",
        [orgId, JSON.stringify({ from, to, values: rows.length, spend_vnd: spend })]);
    });
    return [{ provider: "meta_ads", ok: true, rows: rows.length, detail: `act_${cfg.adAccountId}` }];
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    await withOrg(ctx, (c) => c.query("update kmc.integrations set health = 'error', last_error = $1, config = config || jsonb_build_object('last_attempt_at', now()), updated_at = now() where provider = 'meta_ads'", [msg])).catch(() => undefined);
    return [{ provider: "meta_ads", ok: false, rows: 0, detail: msg }];
  }
}
