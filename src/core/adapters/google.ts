/** Google read-only adapter: Search Console + GA4 Data API with a service account (no extra dependency).
 *  The service account key lives ONLY in the server env GOOGLE_SA_JSON (whole JSON, or base64 of it).
 *  Scopes are read-only. Nothing here writes to Google. */
import { createSign } from "node:crypto";

export interface ServiceAccount { client_email: string; private_key: string; token_uri?: string }

const SCOPES = ["https://www.googleapis.com/auth/webmasters.readonly", "https://www.googleapis.com/auth/analytics.readonly"];
const TOKEN_URI = "https://oauth2.googleapis.com/token";

export function serviceAccountFromEnv(raw = process.env.GOOGLE_SA_JSON): ServiceAccount | null {
  if (!raw || !raw.trim()) return null;
  let text = raw.trim();
  if (!text.startsWith("{")) {
    try { text = Buffer.from(text, "base64").toString("utf8"); } catch { return null; }
  }
  try {
    const j = JSON.parse(text) as Partial<ServiceAccount>;
    if (!j.client_email || !j.private_key) return null;
    return { client_email: j.client_email, private_key: j.private_key.replace(/\\n/g, "\n"), token_uri: j.token_uri };
  } catch {
    return null;
  }
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

/** Signed JWT assertion (RS256) for the OAuth2 token endpoint. Exported for tests. */
export function buildAssertion(sa: ServiceAccount, nowSec = Math.floor(Date.now() / 1000), scopes: string[] = SCOPES): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: scopes.join(" "), aud: sa.token_uri ?? TOKEN_URI, iat: nowSec, exp: nowSec + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
}

const cache = new Map<string, { token: string; exp: number }>();

/** Access token for the service account. Default scopes = read-only GSC + GA4; Google Ads passes its own scope. */
export async function accessToken(sa: ServiceAccount, scopes: string[] = SCOPES): Promise<string> {
  const key = `${sa.client_email}|${scopes.join(" ")}`;
  const cached = cache.get(key);
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const res = await fetch(sa.token_uri ?? TOKEN_URI, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: buildAssertion(sa, undefined, scopes) }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google token: HTTP ${res.status} ${j.error ?? ""} ${j.error_description ?? ""}`.trim());
  cache.set(key, { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}

async function gpost<T>(sa: ServiceAccount, url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${await accessToken(sa)}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const j = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; status?: string } };
  if (!res.ok) throw new Error(`Google API HTTP ${res.status}: ${j.error?.status ?? ""} ${j.error?.message ?? ""}`.trim().slice(0, 300));
  return j;
}

export interface MetricRow { date: string; metric: string; dimension: string; value: number; channel?: string }

/** Search Console: clicks and impressions per day (summable). siteUrl = "sc-domain:kavix.vn" or "https://kavix.vn/". */
export async function gscDaily(sa: ServiceAccount, siteUrl: string, from: string, to: string): Promise<MetricRow[]> {
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const j = await gpost<{ rows?: { keys: string[]; clicks: number; impressions: number }[] }>(sa, url, { startDate: from, endDate: to, dimensions: ["date"], rowLimit: 1000 });
  const out: MetricRow[] = [];
  for (const r of j.rows ?? []) {
    out.push({ date: r.keys[0], metric: "clicks", dimension: "", value: r.clicks });
    out.push({ date: r.keys[0], metric: "impressions", dimension: "", value: r.impressions });
  }
  return out;
}

export interface GscQuery { query: string; clicks: number; impressions: number; ctr: number; position: number }

/** Search Console: real search queries that showed kavix.vn (whole period, top 200 by impressions).
 *  Used by A01 to propose SEO keywords from actual demand instead of guessing. */
export async function gscTopQueries(sa: ServiceAccount, siteUrl: string, from: string, to: string): Promise<GscQuery[]> {
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const j = await gpost<{ rows?: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }[] }>(sa, url, { startDate: from, endDate: to, dimensions: ["query"], rowLimit: 200 });
  return (j.rows ?? []).map((r) => ({ query: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: Math.round(r.ctr * 10000) / 10000, position: Math.round(r.position * 10) / 10 }))
    .sort((a, b) => b.impressions - a.impressions);
}

const GA4_METRICS = ["sessions", "newUsers", "screenPageViews", "engagedSessions", "keyEvents"] as const;
const gaDate = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

type Ga4Report = { rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[] };

/** GA4: daily totals (summable metrics only) + sessions by default channel group. propertyId = digits only. */
export async function ga4Daily(sa: ServiceAccount, propertyId: string, from: string, to: string): Promise<MetricRow[]> {
  if (!/^\d+$/.test(propertyId)) throw new Error("GA4 property ID phải là dãy số");
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`;
  const totals = await gpost<Ga4Report>(sa, url, { dateRanges: [{ startDate: from, endDate: to }], dimensions: [{ name: "date" }], metrics: GA4_METRICS.map((name) => ({ name })), limit: 1000 });
  const byChannel = await gpost<Ga4Report>(sa, url, { dateRanges: [{ startDate: from, endDate: to }], dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }], metrics: [{ name: "sessions" }], limit: 10000 });
  const out: MetricRow[] = [];
  for (const r of totals.rows ?? []) {
    GA4_METRICS.forEach((m, i) => out.push({ date: gaDate(r.dimensionValues[0].value), metric: m, dimension: "", value: Number(r.metricValues[i].value) }));
  }
  for (const r of byChannel.rows ?? []) {
    out.push({ date: gaDate(r.dimensionValues[0].value), metric: "sessions_by_channel", dimension: r.dimensionValues[1].value || "(not set)", value: Number(r.metricValues[0].value) });
  }
  // Google Ads cost/clicks/impressions arrive through the Google Ads ↔ GA4 link (no Ads API developer token needed).
  // Cost is in the property currency (VND). An unlinked property returns no rows; any error here must not break the GA4 sync.
  const ads = await gpost<Ga4Report>(sa, url, {
    dateRanges: [{ startDate: from, endDate: to }], dimensions: [{ name: "date" }],
    metrics: [{ name: "advertiserAdCost" }, { name: "advertiserAdClicks" }, { name: "advertiserAdImpressions" }], limit: 1000,
  }).catch(() => ({ rows: [] }) as Ga4Report);
  for (const r of ads.rows ?? []) {
    const d = gaDate(r.dimensionValues[0].value);
    const [cost, clicks, impr] = r.metricValues.map((m) => Number(m.value));
    if (!cost && !clicks && !impr) continue;
    out.push({ channel: "google_ads", date: d, metric: "ad_spend_vnd", dimension: "", value: cost });
    out.push({ channel: "google_ads", date: d, metric: "clicks", dimension: "", value: clicks });
    out.push({ channel: "google_ads", date: d, metric: "impressions", dimension: "", value: impr });
  }
  return out;
}

async function gget<T>(sa: ServiceAccount, url: string): Promise<T> {
  const res = await fetch(url, { headers: { authorization: `Bearer ${await accessToken(sa)}` }, signal: AbortSignal.timeout(20_000) });
  const j = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; status?: string } };
  if (!res.ok) throw new Error(`Google API HTTP ${res.status}: ${j.error?.status ?? ""} ${j.error?.message ?? ""}`.trim().slice(0, 300));
  return j;
}

/** Google Ads accounts linked to the GA4 property (Analytics Admin API, read-only). Customer ids as "123-456-7890". */
export async function ga4AdsLinks(sa: ServiceAccount, propertyId: string): Promise<string[]> {
  const j = await gget<{ googleAdsLinks?: { customerId?: string }[] }>(sa, `https://analyticsadmin.googleapis.com/v1beta/properties/${propertyId}/googleAdsLinks`);
  return (j.googleAdsLinks ?? []).map((l) => (l.customerId ?? "").replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3")).filter(Boolean);
}

/* ---------- Số liệu theo từng trang (CEO 14/12/2026: học từ số liệu từng bài) ---------- */
export interface PageDayRow { date: string; page: string; metric: string; value: number }

/** Search Console theo ngày × trang: lượt bấm, lượt hiện, vị trí × lượt hiện (để tính vị trí trung bình có trọng số). */
export async function gscByPage(sa: ServiceAccount, siteUrl: string, from: string, to: string): Promise<PageDayRow[]> {
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const out: PageDayRow[] = [];
  for (let start = 0; start < 100_000; start += 25_000) {
    const j = await gpost<{ rows?: { keys: string[]; clicks: number; impressions: number; position: number }[] }>(sa, url,
      { startDate: from, endDate: to, dimensions: ["date", "page"], rowLimit: 25_000, startRow: start });
    for (const r of j.rows ?? []) {
      out.push({ date: r.keys[0], page: r.keys[1], metric: "gsc_clicks", value: r.clicks });
      out.push({ date: r.keys[0], page: r.keys[1], metric: "gsc_impressions", value: r.impressions });
      out.push({ date: r.keys[0], page: r.keys[1], metric: "gsc_pos_x_impr", value: Math.round(r.position * r.impressions * 100) / 100 });
    }
    if ((j.rows ?? []).length < 25_000) break;
  }
  return out;
}

const GA4_PAGE_METRICS = [["screenPageViews", "ga4_views"], ["userEngagementDuration", "ga4_engaged_sec"], ["keyEvents", "ga4_key_events"]] as const;
/** GA4 theo ngày × đường dẫn trang: lượt xem, tổng giây tương tác, sự kiện chính (gửi form, bấm gọi…). */
export async function ga4ByPage(sa: ServiceAccount, propertyId: string, from: string, to: string): Promise<PageDayRow[]> {
  if (!/^\d+$/.test(propertyId)) throw new Error("GA4 property ID phải là dãy số");
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`;
  const out: PageDayRow[] = [];
  for (let offset = 0; offset < 100_000; offset += 10_000) {
    const j = await gpost<Ga4Report>(sa, url, { dateRanges: [{ startDate: from, endDate: to }], dimensions: [{ name: "date" }, { name: "pagePath" }],
      metrics: GA4_PAGE_METRICS.map(([name]) => ({ name })), limit: 10_000, offset });
    for (const r of j.rows ?? []) GA4_PAGE_METRICS.forEach(([, m], i) => out.push({ date: gaDate(r.dimensionValues[0].value), page: r.dimensionValues[1].value, metric: m, value: Number(r.metricValues[i].value) }));
    if ((j.rows ?? []).length < 10_000) break;
  }
  return out;
}
