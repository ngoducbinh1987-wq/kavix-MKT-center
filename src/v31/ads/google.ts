/* V3.1 — Google Ads API (REST, bản chính thức). Bí mật chỉ nằm ở biến môi trường máy chủ.
   Từ 09/09/2026 Google bỏ developer token: quyền API gắn với dự án Google Cloud (kavix-mkt-center, mức Explorer/Basic).
   Cách xác thực, theo thứ tự:
   1. Tài khoản dịch vụ GOOGLE_SA_JSON (kmc-reader@kavix-mkt-center…) được thêm làm người dùng của tài khoản Google Ads 787-483-0498 — không cần mã nào thêm.
   2. Hoặc OAuth người dùng: GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET, GOOGLE_ADS_REFRESH_TOKEN.
   GOOGLE_ADS_DEVELOPER_TOKEN: không bắt buộc (có thì gửi kèm, máy chủ Google bỏ qua). GOOGLE_ADS_CUSTOMER_ID mặc định 7874830498 (KAVIX).
   File này chỉ gọi API; quyết định có được ghi hay không nằm ở guard.ts (duyệt, trần cứng, kill switch). */
import { accessToken as saAccessToken, serviceAccountFromEnv, type ServiceAccount } from "@/core/adapters/google";

export const GADS_VERSION = (process.env.GOOGLE_ADS_API_VERSION ?? "v26").trim();
const BASE = () => `https://googleads.googleapis.com/${GADS_VERSION}`;
const KAVIX_CUSTOMER_ID = "7874830498";
const ADS_SCOPE = ["https://www.googleapis.com/auth/adwords"];

export interface GadsConfig { developerToken: string; clientId: string; clientSecret: string; refreshToken: string; customerId: string; loginCustomerId: string | null; sa?: ServiceAccount | null }

export function gadsConfigFromEnv(env: Record<string, string | undefined> = process.env): GadsConfig | null {
  const d = (k: string) => (env[k] ?? "").trim();
  const cid = (d("GOOGLE_ADS_CUSTOMER_ID") || KAVIX_CUSTOMER_ID).replace(/-/g, "");
  const login = d("GOOGLE_ADS_LOGIN_CUSTOMER_ID").replace(/-/g, "");
  if (!/^\d{10}$/.test(cid)) return null;
  const base = { developerToken: d("GOOGLE_ADS_DEVELOPER_TOKEN"), clientId: d("GOOGLE_ADS_CLIENT_ID"), clientSecret: d("GOOGLE_ADS_CLIENT_SECRET"), refreshToken: d("GOOGLE_ADS_REFRESH_TOKEN"), customerId: cid, loginCustomerId: /^\d{10}$/.test(login) ? login : null };
  if (base.clientId && base.clientSecret && base.refreshToken) return base;
  const sa = serviceAccountFromEnv(env.GOOGLE_SA_JSON);
  return sa ? { ...base, sa } : null;
}

/** Những gì còn thiếu (để báo CEO, không lộ giá trị). */
export function gadsMissing(env: Record<string, string | undefined> = process.env): string[] {
  if (gadsConfigFromEnv(env)) return [];
  return ["GOOGLE_SA_JSON (tài khoản dịch vụ) hoặc GOOGLE_ADS_CLIENT_ID + GOOGLE_ADS_CLIENT_SECRET + GOOGLE_ADS_REFRESH_TOKEN"];
}

type Fetch = typeof fetch;
let cached: { token: string; exp: number; key: string } | null = null;

async function accessToken(cfg: GadsConfig, f: Fetch): Promise<string> {
  if (cfg.sa) return saAccessToken(cfg.sa, ADS_SCOPE);
  if (cached && cached.key === cfg.refreshToken && cached.exp > Date.now() + 60_000) return cached.token;
  const res = await f("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(20_000),
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken, grant_type: "refresh_token" }),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google OAuth ${res.status}: ${j.error_description ?? j.error ?? "không lấy được access token"}`);
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3000) * 1000, key: cfg.refreshToken };
  return j.access_token;
}

export async function gadsCall<T>(cfg: GadsConfig, path: string, body: unknown, f: Fetch = fetch): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${await accessToken(cfg, f)}`, "Content-Type": "application/json" };
  if (cfg.developerToken) headers["developer-token"] = cfg.developerToken; // optional since 09/09/2026
  if (cfg.loginCustomerId) headers["login-customer-id"] = cfg.loginCustomerId;
  const url = path.startsWith(":") ? `${BASE()}/customers/${cfg.customerId}${path}` : `${BASE()}/customers/${cfg.customerId}/${path}`; // ":uploadClickConversions", ":mutate" (CustomerService)
  const res = await f(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
  const j = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; details?: { errors?: { message?: string }[] }[] } };
  if (!res.ok || (j as { error?: unknown }).error) {
    const e = (j as { error?: { message?: string; details?: { errors?: { message?: string }[] }[] } }).error;
    const detail = e?.details?.flatMap((d) => d.errors ?? []).map((x) => x.message).filter(Boolean).slice(0, 3).join("; ");
    throw new Error(`Google Ads ${res.status}: ${detail || e?.message || "lỗi không rõ"}`);
  }
  return j;
}

/** GAQL, tự lật trang. */
export async function gadsSearch<T = Record<string, unknown>>(cfg: GadsConfig, query: string, f: Fetch = fetch): Promise<T[]> {
  const out: T[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < 50; i++) {
    const r = await gadsCall<{ results?: T[]; nextPageToken?: string }>(cfg, "googleAds:search", { query, ...(pageToken ? { pageToken } : {}) }, f);
    out.push(...(r.results ?? []));
    if (!r.nextPageToken) break;
    pageToken = r.nextPageToken;
  }
  return out;
}

/** Gửi một lô thao tác nguyên khối (GoogleAdsService.Mutate). validateOnly = chỉ kiểm tra, không đổi gì trên tài khoản. */
export async function gadsMutate(cfg: GadsConfig, mutateOperations: unknown[], opts: { validateOnly?: boolean } = {}, f: Fetch = fetch) {
  return gadsCall<{ mutateOperationResponses?: Record<string, { resourceName?: string }>[] }>(cfg, "googleAds:mutate",
    { mutateOperations, partialFailure: false, validateOnly: !!opts.validateOnly }, f);
}

export const Q = {
  campaignList: "SELECT campaign.id, campaign.name, campaign.status, campaign.campaign_budget, campaign_budget.amount_micros FROM campaign WHERE campaign.status != 'REMOVED'",
  account: "SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.test_account FROM customer LIMIT 1",
  campaigns: (from: string, to: string) => `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.campaign_budget, campaign_budget.amount_micros, segments.date,
    metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions FROM campaign WHERE segments.date BETWEEN '${from}' AND '${to}'`,
  keywords: (from: string, to: string) => `SELECT campaign.id, ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type,
    ad_group_criterion.status, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions
    FROM keyword_view WHERE segments.date BETWEEN '${from}' AND '${to}'`,
  searchTerms: (from: string, to: string) => `SELECT campaign.id, ad_group.id, search_term_view.search_term, segments.date, metrics.cost_micros, metrics.clicks, metrics.conversions
    FROM search_term_view WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.cost_micros > 0`,
};

const micros = (v: unknown) => Math.round(Number(v ?? 0)) / 1_000_000;
export const toVnd = micros;

// ---------- Thao tác ghi (chỉ dựng nội dung; guard.ts quyết định có gửi hay không) ----------
const cust = (cfg: Pick<GadsConfig, "customerId">) => `customers/${cfg.customerId}`;

export function opCampaignStatus(cfg: Pick<GadsConfig, "customerId">, campaignId: string, status: "PAUSED" | "ENABLED") {
  if (!/^\d+$/.test(campaignId)) throw new Error("Mã chiến dịch Google không hợp lệ");
  return [{ campaignOperation: { update: { resourceName: `${cust(cfg)}/campaigns/${campaignId}`, status }, updateMask: "status" } }];
}

export function opBudgetAmount(cfg: Pick<GadsConfig, "customerId">, budgetId: string, dailyVnd: number) {
  if (!/^\d+$/.test(budgetId) || !(dailyVnd > 0)) throw new Error("Ngân sách Google không hợp lệ");
  return [{ campaignBudgetOperation: { update: { resourceName: `${cust(cfg)}/campaignBudgets/${budgetId}`, amountMicros: String(Math.round(dailyVnd) * 1_000_000) }, updateMask: "amount_micros" } }];
}

export function opNegativeKeyword(cfg: Pick<GadsConfig, "customerId">, campaignId: string, text: string) {
  const t = text.trim().toLowerCase();
  if (!/^\d+$/.test(campaignId) || !t || t.length > 80) throw new Error("Từ khóa phủ định không hợp lệ");
  return [{ campaignCriterionOperation: { create: { campaign: `${cust(cfg)}/campaigns/${campaignId}`, negative: true, keyword: { text: t, matchType: "EXACT" } } } }];
}

export interface SearchCampaignPlan {
  name: string; dailyBudgetVnd: number; maxCpcVnd: number; finalUrl: string; finalUrlSuffix?: string; geoTargetConstants: string[]; languageConstants: string[];
  negatives: string[];
  adGroups: { name: string; keywords: { text: string; match: "EXACT" | "PHRASE" }[]; headlines: string[]; descriptions: string[]; path1?: string; path2?: string }[];
}

/** Dựng một chiến dịch Google Search hoàn chỉnh, TẠO Ở TRẠNG THÁI TẠM DỪNG (chỉ chạy khi CEO bấm bật).
    Một lô nguyên khối, dùng mã tạm âm: lỗi một phần thì không tạo gì. */
export function opCreateSearchCampaign(cfg: Pick<GadsConfig, "customerId">, p: SearchCampaignPlan) {
  const c = cust(cfg);
  if (!/^https:\/\/kavix\.vn\//.test(p.finalUrl)) throw new Error("Trang đích phải thuộc https://kavix.vn/");
  if (!(p.dailyBudgetVnd > 0) || !(p.maxCpcVnd > 0)) throw new Error("Thiếu ngân sách ngày hoặc giá thầu");
  for (const g of p.adGroups) {
    if (g.headlines.length < 3 || g.headlines.length > 15 || g.headlines.some((h) => !h.trim() || [...h].length > 30)) throw new Error(`Nhóm "${g.name}": cần 3–15 tiêu đề, mỗi tiêu đề ≤ 30 ký tự`);
    if (g.descriptions.length < 2 || g.descriptions.length > 4 || g.descriptions.some((d) => !d.trim() || [...d].length > 90)) throw new Error(`Nhóm "${g.name}": cần 2–4 mô tả, mỗi mô tả ≤ 90 ký tự`);
    if (!g.keywords.length) throw new Error(`Nhóm "${g.name}": chưa có từ khóa`);
  }
  const budget = `${c}/campaignBudgets/-1`, campaign = `${c}/campaigns/-2`;
  const ops: unknown[] = [
    { campaignBudgetOperation: { create: { resourceName: budget, name: `${p.name} — ngân sách`, amountMicros: String(Math.round(p.dailyBudgetVnd) * 1_000_000), deliveryMethod: "STANDARD", explicitlyShared: false } } },
    { campaignOperation: { create: {
      resourceName: campaign, name: p.name, status: "PAUSED", advertisingChannelType: "SEARCH", campaignBudget: budget,
      ...(p.finalUrlSuffix ? { finalUrlSuffix: p.finalUrlSuffix } : {}),
      manualCpc: { enhancedCpcEnabled: false },
      networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false },
      containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
    } } },
    ...p.geoTargetConstants.map((g) => ({ campaignCriterionOperation: { create: { campaign, location: { geoTargetConstant: g } } } })),
    ...p.languageConstants.map((l) => ({ campaignCriterionOperation: { create: { campaign, language: { languageConstant: l } } } })),
    ...p.negatives.map((t) => ({ campaignCriterionOperation: { create: { campaign, negative: true, keyword: { text: t.toLowerCase(), matchType: "PHRASE" } } } })),
  ];
  p.adGroups.forEach((g, i) => {
    const ag = `${c}/adGroups/-${10 + i}`;
    ops.push({ adGroupOperation: { create: { resourceName: ag, name: g.name, campaign, status: "ENABLED", type: "SEARCH_STANDARD", cpcBidMicros: String(Math.round(p.maxCpcVnd) * 1_000_000) } } });
    for (const k of g.keywords) ops.push({ adGroupCriterionOperation: { create: { adGroup: ag, status: "ENABLED", keyword: { text: k.text.toLowerCase(), matchType: k.match } } } });
    ops.push({ adGroupAdOperation: { create: { adGroup: ag, status: "ENABLED", ad: {
      finalUrls: [p.finalUrl],
      responsiveSearchAd: { headlines: g.headlines.map((text) => ({ text })), descriptions: g.descriptions.map((text) => ({ text })), ...(g.path1 ? { path1: g.path1 } : {}), ...(g.path2 ? { path2: g.path2 } : {}) },
    } } } });
  });
  return ops;
}
