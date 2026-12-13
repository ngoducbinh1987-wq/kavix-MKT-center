/* V3.1 — Meta Marketing API (Graph v25.0, bản ổn định). Bí mật chỉ ở biến môi trường máy chủ:
   META_ADS_TOKEN (system user kmc-reader, quyền ads_management + ads_read; nếu trống dùng META_ACCESS_TOKEN — chỉ đọc),
   META_AD_ACCOUNT_ID, META_PAGE_ID, META_PAGE_TOKEN (leads_retrieval — đọc Lead Ads), META_APP_SECRET (ký webhook).
   File này chỉ gọi API; được ghi hay không do guard.ts quyết định. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { KAVIX_PAGE_ID } from "@/core/adapters/facebook";

export const META_VERSION = (process.env.META_API_VERSION ?? "v25.0").trim();
const GRAPH = () => `https://graph.facebook.com/${META_VERSION}`;

export interface MetaAdsConfig { token: string; adAccountId: string; pageId: string | null; pageToken: string | null; canWrite: boolean }

export function metaAdsConfigFromEnv(env: Record<string, string | undefined> = process.env): MetaAdsConfig | null {
  const w = (env.META_ADS_TOKEN ?? "").trim();
  const token = w || (env.META_ACCESS_TOKEN ?? "").trim();
  const acc = (env.META_AD_ACCOUNT_ID ?? "").trim().replace(/^act_/, "");
  if (!token || !/^\d{5,}$/.test(acc)) return null;
  // Trang mặc định: Kavix Việt Nam (CEO cấp quyền 08/12/2026). META_PAGE_ID chỉ để đổi khi thật cần.
  const page = (env.META_PAGE_ID ?? "").trim() || KAVIX_PAGE_ID;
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

export interface MetaInsightRow { date: string; level: "campaign" | "adgroup" | "ad"; id: string; parent: string | null; campaign: string; name: string; spend: number; impressions: number; clicks: number; leads: number; conversations: number }
/** Số lead của một dòng insights. "lead" là tổng (mọi nguồn) nên trùng với "onsite_conversion.lead_grouped" và
    "offsite_conversion.fb_pixel_lead": cộng cả ba sẽ đếm một lead nhiều lần (PoC 13/12/2026). Có "lead" thì lấy "lead";
    không có thì lấy lớn nhất của các loại con. */
export function metaLeadCount(actions: { action_type: string; value: string }[] = []): number {
  const v = (t: string) => actions.filter((a) => a.action_type === t).reduce((s, a) => s + Number(a.value || 0), 0);
  if (actions.some((a) => a.action_type === "lead")) return v("lead");
  return Math.max(v("onsite_conversion.lead_grouped"), v("offsite_conversion.fb_pixel_lead"));
}
/** Cuộc trò chuyện Messenger bắt đầu từ quảng cáo tin nhắn (chỉ số tối ưu của chiến dịch "Tin nhắn"). */
const MSG_ACTIONS = new Set(["onsite_conversion.messaging_conversation_started_7d"]);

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
      leads: metaLeadCount(d.actions),
      conversations: (d.actions ?? []).filter((a) => MSG_ACTIONS.has(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0),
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
/** Mã của trang: META_PAGE_TOKEN nếu có, không thì lấy từ mã người dùng hệ thống (cần quyền trên trang). */
export async function metaPageToken(cfg: MetaAdsConfig, f: Fetch = fetch): Promise<string> {
  if (cfg.pageToken) return cfg.pageToken;
  if (!cfg.pageId) throw new Error("Chưa có mã trang Facebook");
  const r = await graph<{ access_token?: string }>(cfg.token, "GET", cfg.pageId, { fields: "access_token" }, f);
  if (!r.access_token) throw new Error("Mã truy cập không có quyền trên trang Kavix Việt Nam");
  return r.access_token;
}

export async function metaFetchLead(cfg: MetaAdsConfig, leadgenId: string, f: Fetch = fetch): Promise<MetaLead> {
  if (!/^\d{5,}$/.test(leadgenId)) throw new Error("Mã lead Meta không hợp lệ");
  return graph<MetaLead>(await metaPageToken(cfg, f), "GET", leadgenId, { fields: "id,created_time,ad_id,adset_id,campaign_id,form_id,field_data" }, f);
}

export const KAVIX_META_APP_ID = "1510629334253135"; // ứng dụng KAVIX Marketing Center
/** Mã xác minh webhook: META_WEBHOOK_VERIFY_TOKEN nếu có, không thì suy ra từ App Secret (không cần CEO tự đặt thêm mã). */
export function metaWebhookVerifyToken(env: Record<string, string | undefined> = process.env): string {
  const own = (env.META_WEBHOOK_VERIFY_TOKEN ?? "").trim();
  if (own) return own;
  const secret = (env.META_APP_SECRET ?? "").trim();
  return secret ? createHmac("sha256", secret).update("kmc-meta-leadgen-webhook").digest("hex").slice(0, 40) : "";
}

/** Khai báo webhook "leadgen" của ứng dụng (đối tượng Page) trỏ về KMC. Meta gọi GET xác minh ngay lúc này. */
export async function metaSubscribeAppWebhook(callbackUrl: string, env: Record<string, string | undefined> = process.env, f: Fetch = fetch) {
  const appId = (env.META_APP_ID ?? "").trim() || KAVIX_META_APP_ID;
  const secret = (env.META_APP_SECRET ?? "").trim();
  if (!secret) throw new Error("Chưa có META_APP_SECRET");
  if (!/^https:\/\//.test(callbackUrl)) throw new Error("Địa chỉ webhook phải là https");
  return graph<{ success?: boolean }>(`${appId}|${secret}`, "POST", `${appId}/subscriptions`, {
    object: "page", callback_url: callbackUrl, fields: "leadgen", include_values: "true", verify_token: metaWebhookVerifyToken(env),
  }, f);
}

/** Đăng ký ứng dụng nhận sự kiện "leadgen" của trang (một lần; gọi lại không sao). */
export async function metaSubscribeLeadgen(cfg: MetaAdsConfig, f: Fetch = fetch) {
  if (!cfg.pageId) throw new Error("Chưa có mã trang Facebook");
  return graph<{ success?: boolean }>(await metaPageToken(cfg, f), "POST", `${cfg.pageId}/subscribed_apps`, { subscribed_fields: "leadgen" }, f);
}

// ---------- Chiến dịch Lead Ads đầy đủ (form + chiến dịch + nhóm + ảnh + mẫu + quảng cáo) ----------
export interface MetaLeadQuestion { type: "FULL_NAME" | "PHONE" | "COMPANY_NAME" | "CITY" | "EMAIL" | "CUSTOM"; key?: string; label?: string; options?: { key: string; value: string }[] }
export interface MetaLeadAdsPlan {
  type: "lead_ads"; name: string; dailyBudgetVnd: number; ageMin: number; ageMax: number; countries: string[];
  form: { name: string; questions: MetaLeadQuestion[]; privacyUrl: string; privacyText: string; thankYouTitle: string; thankYouBody: string; websiteUrl: string };
  ads: { name: string; imageUrl: string; message: string; headline: string; description: string; link: string; cta: "GET_QUOTE" | "SIGN_UP" | "LEARN_MORE" }[];
  /** Lần trước dừng giữa chừng: dùng lại form / chiến dịch đã tạo, không tạo trùng. */
  reuse?: { form_id?: string; campaign_id?: string };
}

export function validateLeadAdsPlan(p: MetaLeadAdsPlan) {
  const https = (u: string) => /^https:\/\/kavix\.vn\//.test(u);
  if (p.type !== "lead_ads") throw new Error("Kế hoạch không phải Lead Ads");
  if (!(p.dailyBudgetVnd >= 10_000)) throw new Error("Ngân sách ngày Meta tối thiểu 10.000 đ");
  if (!(p.ageMin >= 18 && p.ageMax <= 65 && p.ageMin < p.ageMax)) throw new Error("Độ tuổi không hợp lệ");
  if (!https(p.form.privacyUrl) || !https(p.form.websiteUrl)) throw new Error("Đường dẫn chính sách/website phải thuộc https://kavix.vn/");
  if (!p.form.questions.some((q) => q.type === "PHONE")) throw new Error("Form phải có số điện thoại");
  if (!p.ads.length || p.ads.length > 6) throw new Error("Cần 1–6 mẫu quảng cáo");
  for (const a of p.ads) {
    if (!https(a.imageUrl) || !https(a.link)) throw new Error(`Mẫu "${a.name}": ảnh và đường dẫn phải thuộc https://kavix.vn/`);
    if (!a.message.trim() || a.message.length > 1500 || !a.headline.trim() || [...a.headline].length > 60) throw new Error(`Mẫu "${a.name}": nội dung hoặc tiêu đề không hợp lệ`);
  }
}

/** Thực hiện sau khi CEO duyệt. Chiến dịch TẠM DỪNG (nhóm + quảng cáo để sẵn, chỉ chạy khi CEO duyệt bật chiến dịch).
    Lỗi giữa chừng: các phần đã tạo vẫn ở chiến dịch tạm dừng, không chi tiền; lỗi ghi rõ bước. */
export async function metaCreateLeadAdsCampaign(cfg: MetaAdsConfig, p: MetaLeadAdsPlan, f: Fetch = fetch, fetchImage: (url: string) => Promise<Buffer> = defaultFetchImage) {
  if (!cfg.canWrite) throw new Error("Chưa có META_ADS_TOKEN quyền ads_management");
  if (!cfg.pageId) throw new Error("Chưa có mã trang Facebook");
  validateLeadAdsPlan(p);
  const act = `act_${cfg.adAccountId}`;
  const done: Record<string, unknown> = {};
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    try { return await fn(); } catch (e) { throw new Error(`Bước "${label}": ${(e as Error).message}. Đã tạo: ${JSON.stringify(done)}`); }
  };
  const pageToken = await step("lấy mã trang", () => metaPageToken(cfg, f));
  const okId = (x?: string) => (x && /^\d{5,}$/.test(x) ? x : null);
  const reForm = okId(p.reuse?.form_id), reCamp = okId(p.reuse?.campaign_id);
  const form = reForm ? { id: reForm } : await step("tạo form Lead Ads", () => graph<{ id: string }>(pageToken, "POST", `${cfg.pageId}/leadgen_forms`, {
    name: p.form.name.slice(0, 100), locale: "vi_VN", block_display_for_non_targeted_viewer: "false",
    questions: JSON.stringify(p.form.questions.map((q) => (q.type === "CUSTOM" ? { type: "CUSTOM", key: q.key, label: q.label, ...(q.options ? { options: q.options } : {}) } : { type: q.type }))),
    privacy_policy: JSON.stringify({ url: p.form.privacyUrl, link_text: p.form.privacyText }),
    thank_you_page: JSON.stringify({ title: p.form.thankYouTitle, body: p.form.thankYouBody, button_type: "VIEW_WEBSITE", button_text: "Xem kavix.vn", website_url: p.form.websiteUrl }),
  }, f));
  done.form_id = form.id;
  const camp = reCamp ? { id: reCamp } : await step("tạo chiến dịch", () => graph<{ id: string }>(cfg.token, "POST", `${act}/campaigns`, {
    name: p.name.slice(0, 200), objective: "OUTCOME_LEADS", status: "PAUSED", special_ad_categories: "[]", is_adset_budget_sharing_enabled: "false",
  }, f));
  done.campaign_id = camp.id;
  const adset = await step("tạo nhóm quảng cáo", () => graph<{ id: string }>(cfg.token, "POST", `${act}/adsets`, {
    name: `${p.name} — nhóm 1`.slice(0, 200), campaign_id: camp.id, status: "ACTIVE", daily_budget: String(Math.round(p.dailyBudgetVnd)),
    billing_event: "IMPRESSIONS", optimization_goal: "LEAD_GENERATION", bid_strategy: "LOWEST_COST_WITHOUT_CAP", destination_type: "ON_AD",
    promoted_object: JSON.stringify({ page_id: cfg.pageId }),
    targeting: JSON.stringify({ geo_locations: { countries: p.countries }, age_min: p.ageMin, age_max: p.ageMax, publisher_platforms: ["facebook"], facebook_positions: ["feed"], targeting_automation: { advantage_audience: 0 } }), // Meta bắt buộc khai báo; 0 = giữ đúng nhóm khách đã chọn (nhà thầu), không để Meta tự mở rộng
  }, f));
  done.adset_id = adset.id;
  const ads: string[] = [];
  for (const a of p.ads) {
    const bytes = await step(`tải ảnh ${a.name}`, () => fetchImage(a.imageUrl));
    const img = await step(`đưa ảnh ${a.name} lên Meta`, () => graph<{ images?: Record<string, { hash: string }> }>(cfg.token, "POST", `${act}/adimages`, { bytes: bytes.toString("base64") }, f));
    const hash = Object.values(img.images ?? {})[0]?.hash;
    if (!hash) throw new Error(`Meta không trả mã ảnh cho ${a.name}. Đã tạo: ${JSON.stringify(done)}`);
    const cr = await step(`tạo mẫu ${a.name}`, () => graph<{ id: string }>(cfg.token, "POST", `${act}/adcreatives`, {
      name: a.name.slice(0, 100),
      object_story_spec: JSON.stringify({ page_id: cfg.pageId, link_data: { image_hash: hash, link: a.link, message: a.message, name: a.headline, description: a.description, call_to_action: { type: a.cta, value: { lead_gen_form_id: form.id } } } }),
    }, f));
    const ad = await step(`tạo quảng cáo ${a.name}`, () => graph<{ id: string }>(cfg.token, "POST", `${act}/ads`, {
      name: a.name.slice(0, 200), adset_id: adset.id, creative: JSON.stringify({ creative_id: cr.id }), status: "ACTIVE",
    }, f));
    ads.push(ad.id);
    done.ad_ids = ads;
  }
  return { form_id: form.id, campaign_id: camp.id, adset_id: adset.id, ad_ids: ads, status: "PAUSED (chiến dịch)" };
}

async function defaultFetchImage(url: string): Promise<Buffer> {
  if (!/^https:\/\/kavix\.vn\//.test(url)) throw new Error("Chỉ lấy ảnh từ kavix.vn");
  const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Không tải được ảnh (${r.status})`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > 8_000_000) throw new Error("Ảnh quá 8 MB");
  return b;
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
