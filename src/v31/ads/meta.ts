/* V3.1 — Meta Marketing API (Graph v25.0, bản ổn định). Bí mật chỉ ở biến môi trường máy chủ:
   META_ADS_TOKEN (system user kmc-reader, quyền ads_management + ads_read; nếu trống dùng META_ACCESS_TOKEN — chỉ đọc),
   META_AD_ACCOUNT_ID, META_PAGE_ID, META_PAGE_TOKEN (leads_retrieval — đọc Lead Ads), META_APP_SECRET (ký webhook).
   File này chỉ gọi API; được ghi hay không do guard.ts quyết định. */
import { createHmac, timingSafeEqual } from "node:crypto";

export const META_VERSION = (process.env.META_API_VERSION ?? "v25.0").trim();
const GRAPH = () => `https://graph.facebook.com/${META_VERSION}`;

export interface MetaAdsConfig { token: string; adAccountId: string; pageId: string | null; pageToken: string | null; canWrite: boolean }

export function metaAdsConfigFromEnv(env: Record<string, string | undefined> = process.env): MetaAdsConfig | null {
  const w = (env.META_ADS_TOKEN ?? "").trim();
  const token = w || (env.META_ACCESS_TOKEN ?? "").trim();
  const acc = (env.META_AD_ACCOUNT_ID ?? "").trim().replace(/^act_/, "");
  if (!token || !/^\d{5,}$/.test(acc)) return null;
  const page = (env.META_PAGE_ID ?? "").trim();
  return { token, adAccountId: acc, pageId: /^\d{5,}$/.test(page) ? page : null, pageToken: (env.META_PAGE_TOKEN ?? "").trim() || null, canWrite: !!w };
}

type Fetch = typeof fetch;
async function graph<T>(token: string, method: "GET" | "POST", path: string, params: Record<string, string>, f: Fetch = fetch): Promise<T> {
  const url = new URL(`${GRAPH()}/${path}`);
  const init: RequestInit = { method, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) };
  if (method === "GET") for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  else init.body = new URLSearchParams(params);
  const res = await f(url, init);
  const j = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; error_user_msg?: string } };
  if (!res.ok || j.error) throw new Error(`Meta API ${res.status}: ${j.error?.error_user_msg ?? j.error?.message ?? "lỗi không rõ"}`);
  return j;
}

export interface MetaInsightRow { date: string; level: "campaign" | "adgroup" | "ad"; id: string; parent: string | null; campaign: string; name: string; spend: number; impressions: number; clicks: number; leads: number }
const LEAD_ACTIONS = new Set(["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead"]);

/** Số liệu theo ngày ở mức quảng cáo (gộp lên nhóm/chiến dịch ở sync.ts). Chỉ nhận tài khoản tính bằng VND. */
export async function metaAdInsights(cfg: MetaAdsConfig, from: string, to: string, f: Fetch = fetch): Promise<MetaInsightRow[]> {
  const acc = await graph<{ currency: string }>(cfg.token, "GET", `act_${cfg.adAccountId}`, { fields: "currency" }, f);
  if (acc.currency !== "VND") throw new Error(`Tài khoản quảng cáo dùng ${acc.currency}, hệ thống chỉ ghi VND`);
  type R = { date_start: string; ad_id: string; ad_name: string; adset_id: string; campaign_id: string; spend?: string; impressions?: string; clicks?: string; actions?: { action_type: string; value: string }[] };
  const out: MetaInsightRow[] = [];
  let after: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r = await graph<{ data?: R[]; paging?: { cursors?: { after?: string }; next?: string } }>(cfg.token, "GET", `act_${cfg.adAccountId}/insights`, {
      level: "ad", time_increment: "1", time_range: JSON.stringify({ since: from, until: to }), limit: "200",
      fields: "ad_id,ad_name,adset_id,campaign_id,spend,impressions,clicks,actions", ...(after ? { after } : {}),
    }, f);
    for (const d of r.data ?? []) out.push({
      date: d.date_start, level: "ad", id: d.ad_id, parent: d.adset_id, campaign: d.campaign_id, name: d.ad_name ?? "",
      spend: Number(d.spend ?? 0), impressions: Number(d.impressions ?? 0), clicks: Number(d.clicks ?? 0),
      leads: (d.actions ?? []).filter((a) => LEAD_ACTIONS.has(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0),
    });
    after = r.paging?.cursors?.after;
    if (!r.paging?.next || !after) break;
  }
  return out;
}

export async function metaEntities(cfg: MetaAdsConfig, f: Fetch = fetch) {
  type E = { id: string; name: string; effective_status: string; campaign_id?: string; daily_budget?: string; objective?: string };
  const get = async (edge: string, fields: string) => (await graph<{ data?: E[] }>(cfg.token, "GET", `act_${cfg.adAccountId}/${edge}`, { fields, limit: "500" }, f)).data ?? [];
  return {
    campaigns: await get("campaigns", "id,name,effective_status,objective,daily_budget"),
    adsets: await get("adsets", "id,name,effective_status,campaign_id,daily_budget"),
  };
}

// ---------- Ghi (guard.ts kiểm duyệt trước) ----------
export async function metaSetStatus(cfg: MetaAdsConfig, objectId: string, status: "PAUSED" | "ACTIVE", f: Fetch = fetch) {
  if (!cfg.canWrite) throw new Error("Chưa có META_ADS_TOKEN quyền ads_management");
  if (!/^\d{5,}$/.test(objectId)) throw new Error("Mã đối tượng Meta không hợp lệ");
  return graph<{ success?: boolean }>(cfg.token, "POST", objectId, { status }, f);
}

export async function metaSetDailyBudget(cfg: MetaAdsConfig, objectId: string, dailyVnd: number, f: Fetch = fetch) {
  if (!cfg.canWrite) throw new Error("Chưa có META_ADS_TOKEN quyền ads_management");
  if (!/^\d{5,}$/.test(objectId) || !(dailyVnd > 0)) throw new Error("Ngân sách Meta không hợp lệ");
  return graph<{ success?: boolean }>(cfg.token, "POST", objectId, { daily_budget: String(Math.round(dailyVnd)) }, f);
}

/** Tạo chiến dịch khung (Lead / Traffic / Awareness) ở trạng thái TẠM DỪNG. Nhóm quảng cáo, mẫu quảng cáo tạo sau khi CEO duyệt nội dung. */
export async function metaCreateCampaign(cfg: MetaAdsConfig, p: { name: string; objective: "OUTCOME_LEADS" | "OUTCOME_TRAFFIC" | "OUTCOME_AWARENESS" }, f: Fetch = fetch) {
  if (!cfg.canWrite) throw new Error("Chưa có META_ADS_TOKEN quyền ads_management");
  return graph<{ id: string }>(cfg.token, "POST", `act_${cfg.adAccountId}/campaigns`, {
    name: p.name.slice(0, 200), objective: p.objective, status: "PAUSED", special_ad_categories: "[]", is_adset_budget_sharing_enabled: "false",
  }, f);
}

// ---------- Lead Ads ----------
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret = process.env.META_APP_SECRET ?? ""): boolean {
  if (!appSecret || !header?.startsWith("sha256=")) return false;
  const want = Buffer.from(createHmac("sha256", appSecret).update(rawBody).digest("hex"));
  const got = Buffer.from(header.slice(7));
  return want.length === got.length && timingSafeEqual(want, got);
}

export interface MetaLead { id: string; created_time: string; ad_id?: string; adset_id?: string; campaign_id?: string; form_id?: string; field_data: { name: string; values: string[] }[] }
export async function metaFetchLead(cfg: MetaAdsConfig, leadgenId: string, f: Fetch = fetch): Promise<MetaLead> {
  if (!cfg.pageToken) throw new Error("Chưa có META_PAGE_TOKEN (leads_retrieval)");
  if (!/^\d{5,}$/.test(leadgenId)) throw new Error("Mã lead Meta không hợp lệ");
  return graph<MetaLead>(cfg.pageToken, "GET", leadgenId, { fields: "id,created_time,ad_id,adset_id,campaign_id,form_id,field_data" }, f);
}

/** Đổi field_data của form Lead Ads sang lead KMC. Tên ô theo mẫu form Kavix (xem docs/v31/03_THU_VIEN_QUANG_CAO.md). */
export function metaLeadToInbound(l: MetaLead) {
  const v = (...names: string[]) => l.field_data.find((x) => names.includes(x.name.toLowerCase()))?.values?.[0]?.trim() || null;
  const kind = (v("ban_la", "loai_khach", "you_are") ?? "").toLowerCase();
  const form = /dai ly|đại lý|phan phoi|phân phối/.test(kind) ? "dealer_application" : /mau|mẫu/.test(v("nhu_cau", "need") ?? "") ? "sample_request" : "rfq";
  return {
    event_id: `meta_lead:${l.id}`, form: form as "rfq" | "dealer_application" | "sample_request",
    company_name: v("company_name", "ten_cong_ty", "công ty"), contact_name: v("full_name", "ho_ten"), phone: v("phone_number", "so_dien_thoai"),
    email: ((e) => (e && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 160 ? e : null))(v("email")), province: v("city", "tinh_thanh", "province"),
    need: [kind && `Khách là: ${kind}`, v("nhu_cau", "need"), v("du_an", "project") && `Dự án: ${v("du_an", "project")}`, v("so_luong", "quantity") && `Số lượng: ${v("so_luong", "quantity")}`].filter(Boolean).join(". ") || null,
    product_interest: "Cáp tín hiệu PCCC KAVIX", consent: true, utm: { utm_source: "facebook", utm_medium: "lead_ads", ...(l.campaign_id ? { utm_id: l.campaign_id } : {}) },
    page_url: null, submitted_at: l.created_time,
  };
}
