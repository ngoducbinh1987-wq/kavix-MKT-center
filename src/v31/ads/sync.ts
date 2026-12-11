/* V3.1 — đồng bộ quảng cáo (chỉ đọc) vào kmc.ad_entities / kmc.ad_daily, 30 ngày gần nhất, mỗi 6 giờ.
   Chưa có khóa API thì bỏ qua và ghi rõ thiếu gì (không giả lập số liệu). */
import { withOrg } from "@/lib/db";
import { gadsConfigFromEnv, gadsMissing, gadsSearch, Q, toVnd, type GadsConfig } from "./google";
import { metaAdsConfigFromEnv, metaAdInsights, metaEntities, type MetaAdsConfig } from "./meta";
import { ictDate } from "./guard";
import type { PoolClient } from "pg";

const EVERY_H = 1; // CEO 10/12: kiểm tra chi phí, trạng thái chiến dịch mỗi giờ (Explorer: 2.880 thao tác/ngày, mỗi lần đồng bộ ~4 thao tác)
type Row = { platform: "google" | "meta"; level: string; id: string; date: string; spend: number; impressions: number; clicks: number; conversions: number; leads: number };
type Ent = { platform: "google" | "meta"; level: string; id: string; parent: string | null; campaign: string | null; name: string; status: string; meta: Record<string, unknown> };

async function save(c: PoolClient, orgId: string, ents: Ent[], rows: Row[]) {
  for (const e of ents) await c.query(
    `insert into kmc.ad_entities (org_id, platform, level, external_id, parent_external_id, campaign_external_id, name, status, meta, synced_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
     on conflict (org_id, platform, level, external_id) do update set parent_external_id = excluded.parent_external_id, campaign_external_id = excluded.campaign_external_id,
       name = excluded.name, status = excluded.status, meta = kmc.ad_entities.meta || excluded.meta, synced_at = now()`,
    [orgId, e.platform, e.level, e.id.slice(0, 200), e.parent, e.campaign, e.name.slice(0, 300), e.status, JSON.stringify(e.meta)]);
  for (const r of rows) await c.query(
    `insert into kmc.ad_daily (org_id, platform, level, external_id, date, spend_vnd, impressions, clicks, conversions, platform_leads, synced_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
     on conflict (org_id, platform, level, external_id, date) do update set spend_vnd = excluded.spend_vnd, impressions = excluded.impressions, clicks = excluded.clicks,
       conversions = excluded.conversions, platform_leads = excluded.platform_leads, synced_at = now()`,
    [orgId, r.platform, r.level, r.id.slice(0, 200), r.date, Math.round(r.spend * 100) / 100, r.impressions, r.clicks, r.conversions, r.leads]);
}

/** Gộp dòng mức con lên mức cha theo ngày (Meta trả mức quảng cáo). */
export function rollup(rows: Row[], key: (r: Row) => string | null, level: string): Row[] {
  const m = new Map<string, Row>();
  for (const r of rows) {
    const id = key(r);
    if (!id) continue;
    const k = `${id}|${r.date}`;
    const a = m.get(k) ?? { ...r, id, level, spend: 0, impressions: 0, clicks: 0, conversions: 0, leads: 0 };
    a.spend += r.spend; a.impressions += r.impressions; a.clicks += r.clicks; a.conversions += r.conversions; a.leads += r.leads;
    m.set(k, a);
  }
  return [...m.values()];
}

export async function pullGoogle(cfg: GadsConfig, from: string, to: string, f: typeof fetch = fetch): Promise<{ ents: Ent[]; rows: Row[] }> {
  const acc = (await gadsSearch<{ customer: { currencyCode: string } }>(cfg, Q.account, f))[0];
  if (acc?.customer?.currencyCode !== "VND") throw new Error(`Tài khoản Google Ads dùng ${acc?.customer?.currencyCode ?? "?"}, hệ thống chỉ ghi VND`);
  type C = { campaign: { id: string; name: string; status: string; campaignBudget?: string }; campaignBudget?: { amountMicros?: string }; segments: { date: string }; metrics: { costMicros?: string; impressions?: string; clicks?: string; conversions?: number } };
  type K = { campaign: { id: string }; adGroup: { id: string }; adGroupCriterion: { criterionId: string; status: string; keyword: { text: string; matchType: string } }; segments: { date: string }; metrics: C["metrics"] };
  type S = { campaign: { id: string }; adGroup: { id: string }; searchTermView: { searchTerm: string }; segments: { date: string }; metrics: C["metrics"] };
  const ents: Ent[] = [], rows: Row[] = [];
  const m = (x: C["metrics"]) => ({ spend: toVnd(x.costMicros), impressions: Number(x.impressions ?? 0), clicks: Number(x.clicks ?? 0), conversions: Number(x.conversions ?? 0), leads: 0 });
  // Danh sách chiến dịch KHÔNG kèm ngày: chiến dịch tạm dừng / chưa có lượt hiển thị vẫn phải hiện (GAQL có segments.date bỏ qua chúng).
  for (const r of await gadsSearch<Omit<C, "segments" | "metrics">>(cfg, Q.campaignList, f)) ents.push({ platform: "google", level: "campaign", id: r.campaign.id, parent: null, campaign: r.campaign.id, name: r.campaign.name, status: r.campaign.status,
    meta: { daily_budget_vnd: toVnd(r.campaignBudget?.amountMicros), budget_id: r.campaign.campaignBudget?.split("/").pop() ?? null } });
  for (const r of await gadsSearch<C>(cfg, Q.campaigns(from, to), f)) {
    ents.push({ platform: "google", level: "campaign", id: r.campaign.id, parent: null, campaign: r.campaign.id, name: r.campaign.name, status: r.campaign.status,
      meta: { daily_budget_vnd: toVnd(r.campaignBudget?.amountMicros), budget_id: r.campaign.campaignBudget?.split("/").pop() ?? null } });
    rows.push({ platform: "google", level: "campaign", id: r.campaign.id, date: r.segments.date, ...m(r.metrics) });
  }
  for (const r of await gadsSearch<K>(cfg, Q.keywords(from, to), f)) {
    const id = `${r.adGroup.id}~${r.adGroupCriterion.criterionId}`;
    ents.push({ platform: "google", level: "keyword", id, parent: r.adGroup.id, campaign: r.campaign.id, name: r.adGroupCriterion.keyword.text, status: r.adGroupCriterion.status, meta: { match: r.adGroupCriterion.keyword.matchType } });
    rows.push({ platform: "google", level: "keyword", id, date: r.segments.date, ...m(r.metrics) });
  }
  for (const r of await gadsSearch<S>(cfg, Q.searchTerms(from, to), f)) {
    const id = `${r.campaign.id}~${r.searchTermView.searchTerm}`.slice(0, 200);
    ents.push({ platform: "google", level: "search_term", id, parent: r.adGroup.id, campaign: r.campaign.id, name: r.searchTermView.searchTerm, status: "SEEN", meta: {} });
    rows.push({ platform: "google", level: "search_term", id, date: r.segments.date, ...m(r.metrics) });
  }
  const lv = (l: string) => rollup(rows.filter((r) => r.level === l), (r) => r.id, l);
  return { ents: dedupe(ents), rows: [...lv("campaign"), ...lv("keyword"), ...lv("search_term")] };
}

export async function pullMeta(cfg: MetaAdsConfig, from: string, to: string, f: typeof fetch = fetch): Promise<{ ents: Ent[]; rows: Row[] }> {
  const e = await metaEntities(cfg, f);
  const ents: Ent[] = [
    ...e.campaigns.map((x) => ({ platform: "meta" as const, level: "campaign", id: x.id, parent: null, campaign: x.id, name: x.name, status: x.effective_status, meta: { objective: x.objective ?? null, daily_budget_vnd: x.daily_budget ? Number(x.daily_budget) : null } })),
    ...e.adsets.map((x) => ({ platform: "meta" as const, level: "adgroup", id: x.id, parent: x.campaign_id ?? null, campaign: x.campaign_id ?? null, name: x.name, status: x.effective_status, meta: { daily_budget_vnd: x.daily_budget ? Number(x.daily_budget) : null } })),
  ];
  const ins = await metaAdInsights(cfg, from, to, f);
  // conversions của Meta = số cuộc trò chuyện Messenger bắt đầu từ quảng cáo (chiến dịch "Tin nhắn"); lead form vẫn ở platform_leads.
  const adRows: Row[] = ins.map((r) => ({ platform: "meta", level: "ad", id: r.id, date: r.date, spend: r.spend, impressions: r.impressions, clicks: r.clicks, conversions: r.conversations ?? 0, leads: r.leads }));
  for (const r of ins) ents.push({ platform: "meta", level: "ad", id: r.id, parent: r.parent, campaign: r.campaign, name: r.name, status: "SEEN", meta: {} });
  const parentOf = new Map(ins.map((r) => [r.id, r]));
  return { ents: dedupe(ents), rows: [...adRows, ...rollup(adRows, (r) => parentOf.get(r.id)?.parent ?? null, "adgroup"), ...rollup(adRows, (r) => parentOf.get(r.id)?.campaign ?? null, "campaign")] };
}

function dedupe(ents: Ent[]): Ent[] {
  const m = new Map<string, Ent>();
  for (const e of ents) m.set(`${e.level}|${e.id}`, e);
  return [...m.values()];
}

export async function syncAds(orgId: string, opts: { force?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const ctx = { orgId, actor: "system:ads-sync", role: "kmc_worker" as const };
  const from = ictDate(new Date(now.getTime() - 30 * 86400_000)), to = ictDate(now);
  const out: { platform: string; ok: boolean; detail: string }[] = [];
  // Hẹn giờ theo lần THỬ gần nhất (không theo dữ liệu), để tài khoản chưa có quảng cáo không bị gọi API mỗi phút.
  const due = await withOrg(ctx, async (c) => (await c.query(
    `select coalesce((select (value->>'at')::timestamptz from kmc.org_settings where key = 'ads_sync_last'), '-infinity') < $1::timestamptz - make_interval(hours => $2) d`, [now, EVERY_H])).rows[0].d as boolean);
  if (!due && !opts.force) return out;
  await withOrg(ctx, (c) => c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'ads_sync_last',$2,'approved','system:ads-sync')
                                     on conflict (org_id, key) do update set value = excluded.value, updated_at = now()`, [orgId, JSON.stringify({ at: now.toISOString() })]));
  const g = gadsConfigFromEnv();
  if (!g) out.push({ platform: "google", ok: false, detail: `Thiếu ${gadsMissing().join(", ")}` });
  else {
    try { const r = await pullGoogle(g, from, to); await withOrg(ctx, (c) => save(c, orgId, r.ents, r.rows)); out.push({ platform: "google", ok: true, detail: `${r.ents.length} đối tượng, ${r.rows.length} dòng` }); }
    catch (e) { out.push({ platform: "google", ok: false, detail: (e as Error).message.slice(0, 300) }); }
  }
  const m = metaAdsConfigFromEnv();
  if (!m) out.push({ platform: "meta", ok: false, detail: "Thiếu META_ACCESS_TOKEN / META_AD_ACCOUNT_ID" });
  else {
    try { const r = await pullMeta(m, from, to); await withOrg(ctx, (c) => save(c, orgId, r.ents, r.rows)); out.push({ platform: "meta", ok: true, detail: `${r.ents.length} đối tượng, ${r.rows.length} dòng${m.canWrite ? "" : " (chỉ đọc)"}` }); }
    catch (e) { out.push({ platform: "meta", ok: false, detail: (e as Error).message.slice(0, 300) }); }
  }
  await withOrg(ctx, (c) => c.query(
    `update kmc.integrations set last_sync_at = case when $1 then now() else last_sync_at end, last_error = $2, updated_at = now() where provider = 'google_ads'`,
    [out.find((o) => o.platform === "google")?.ok ?? false, `Ads API: ${out.find((o) => o.platform === "google")?.detail ?? ""}`]));
  return out;
}
