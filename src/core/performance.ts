/* Học từ số liệu từng bài đăng (CEO duyệt 14/12/2026 07:43): "tốt hơn sau mỗi bài đăng cho cả web và facebook".
   1. Thu số (0 đ AI, ngày 1 lần): mọi bài trên kavix.vn và trang Facebook Kavix Việt Nam, kể cả bài không do KMC viết.
      Web: Search Console + GA4 theo từng trang, theo ngày. Facebook: số cộng dồn của từng bài tại ngày đọc.
   2. Chấm điểm sau 7 và 28 ngày: so từng chỉ số với trung vị các bài cùng kênh; 100 = ngang trung vị.
   3. Tìm lý do bằng code: so điểm bài CÓ và KHÔNG CÓ từng đặc điểm (tiêu đề có số, có bảng tra, có video…).
      Chênh rõ và nhất quán → bài học "ứng viên" trong kmc.lessons. A01 áp dụng qua quy trình bài học sẵn có (kiểm tra năng lực ≥ 85).
   4. Bài học viết được (độ dài, mở bài, bảng, ví dụ…) đưa vào lệnh viết bài web (W03) và bài Facebook (W24).
      Đo lại: bài đăng sau khi áp dụng kém hơn trước → A01 thu hồi.
   5. Báo cáo tháng cho CEO.
   Không bịa số: chỉ số nào nguồn không có (vd GA4 trước ngày tạo) thì để trống, không coi là 0. */
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { ictDate } from "@/lib/util";
import { serviceAccountFromEnv, gscByPage, ga4ByPage, type PageDayRow } from "./adapters/google";
import { fbConfigFromEnv, pagePostsWithStats } from "./adapters/facebook";
import { articleTag } from "./pillars";

export type Channel = "website" | "facebook";
export const WINDOWS = [7, 28] as const;
/** Cửa sổ dùng để rút bài học: Facebook phản ứng trong vài ngày; Google cần vài tuần. */
export const LESSON_WINDOW: Record<Channel, 7 | 28> = { facebook: 7, website: 28 };
export const MIN_UNITS = 8;      // cần ít nhất 8 bài có điểm mới so sánh
export const MIN_GROUP = 3;      // mỗi nhóm (có / không có đặc điểm) ít nhất 3 bài
export const MIN_RATIO = 1.3;    // chênh ít nhất 30% giữa trung vị hai nhóm
export const MIN_AFTER = 5;      // đo hiệu quả bài học khi đã có ≥ 5 bài đăng sau khi áp dụng
const GSC_LAG_DAYS = 3;          // Search Console có số sau 2–3 ngày
const DAY = 86_400_000;

/* ------------------------------------------------------------------ đặc điểm bài (thuần code) */
export interface UnitInput { channel: Channel; external_id: string; url: string | null; title: string; published_at: Date; text: string; html?: string; media?: string }

const hourIct = (d: Date) => (d.getUTCHours() + 7) % 24;
const words = (t: string) => (t.trim().match(/\S+/g) ?? []).length;
const PRODUCT = /\b(F120|HOMESAFE|HOME-KV|CTRL-KV|KV\d{2,3}[SUX]\d)/i;

export interface FeatureDef { key: string; channel: Channel; label: string; actionable: boolean; test: (u: UnitInput) => boolean; positive: string; negative: string }
/** actionable = người viết (A04/A06) làm theo được trong bài; còn lại (giờ đăng, loại media, chọn chủ đề) chỉ đưa vào báo cáo cho người quyết. */
export const FEATURES: FeatureDef[] = [
  { key: "title_number", channel: "website", label: "Tiêu đề có con số", actionable: true, test: (u) => /\d/.test(u.title),
    positive: "Web: tiêu đề nên có con số cụ thể (số bước, cỡ cáp, giá trị)", negative: "Web: tiêu đề có con số chưa giúp bài được đọc nhiều hơn — không cần cố đưa số vào tiêu đề" },
  { key: "title_howto", channel: "website", label: "Tiêu đề dạng \"cách / hướng dẫn\"", actionable: true, test: (u) => /(^|\s)(cách|hướng dẫn)\s/i.test(u.title),
    positive: "Web: ưu tiên tiêu đề dạng \"Cách …\" / \"Hướng dẫn …\" nói rõ việc người đọc làm được", negative: "Web: tiêu đề dạng \"cách / hướng dẫn\" đang kém hơn các kiểu tiêu đề khác — thử nêu thẳng vấn đề hoặc kết quả" },
  { key: "title_question", channel: "website", label: "Tiêu đề là câu hỏi", actionable: true, test: (u) => /\?/.test(u.title),
    positive: "Web: tiêu đề dạng câu hỏi (đúng câu khách gõ trên Google) đang hiệu quả", negative: "Web: tiêu đề dạng câu hỏi đang kém hơn — ưu tiên tiêu đề khẳng định" },
  { key: "long_article", channel: "website", label: "Bài dài từ 1.500 từ", actionable: true, test: (u) => words(u.text) >= 1500,
    positive: "Web: bài chuyên sâu từ 1.500 từ đang được đọc nhiều hơn — giữ độ sâu", negative: "Web: bài trên 1.500 từ chưa hơn bài ngắn — cắt phần lặp, đưa kết luận lên đầu" },
  { key: "has_table", channel: "website", label: "Có bảng tra", actionable: true, test: (u) => /<table|\|\s*-{3,}/i.test(u.html ?? u.text),
    positive: "Web: mỗi bài nên có ít nhất một bảng tra dùng được ngay", negative: "Web: bảng tra chưa làm bài tốt hơn — chỉ dùng bảng khi thật cần" },
  { key: "has_example", channel: "website", label: "Có ví dụ tính toán", actionable: true, test: (u) => /ví dụ\s*\d|ví dụ tính/i.test(u.text),
    positive: "Web: bài có ví dụ tính toán bằng số thật đang hiệu quả — mỗi bài kỹ thuật nên có ít nhất một ví dụ", negative: "Web: ví dụ tính toán chưa làm bài tốt hơn — giữ ngắn, đặt sau phần kết luận" },
  { key: "mentions_product", channel: "website", label: "Nêu mã sản phẩm KAVIX", actionable: true, test: (u) => PRODUCT.test(`${u.title} ${u.text}`),
    positive: "Web: nối bài với mã sản phẩm KAVIX cụ thể đang hiệu quả", negative: "Web: bài nêu mã sản phẩm đang kém hơn bài kiến thức chung — giữ phần sản phẩm ngắn, ở cuối bài" },
  { key: "news_topic", channel: "website", label: "Chủ đề tin tức (giá đồng, nhà máy, tin nội bộ)", actionable: false, test: (u) => /giá đồng|nhà máy|tin nội bộ|hôm nay/i.test(u.title),
    positive: "Web: bài tin tức (giá đồng, nhà máy) được đọc nhiều hơn bài kỹ thuật — cân nhắc tăng tỷ lệ tin", negative: "Web: bài tin tức kém hơn bài kỹ thuật — ưu tiên bài kỹ thuật" },
  { key: "has_video", channel: "facebook", label: "Có video", actionable: false, test: (u) => /video/.test(u.media ?? ""),
    positive: "Facebook: bài có video được xem và tương tác nhiều hơn — ưu tiên quay video ngắn", negative: "Facebook: bài video chưa hơn bài ảnh/chữ — không cần mặc định làm video" },
  { key: "has_photo", channel: "facebook", label: "Có ảnh", actionable: false, test: (u) => /photo|album/.test(u.media ?? ""),
    positive: "Facebook: bài có ảnh thật (nhà máy, công trình) hiệu quả hơn — luôn kèm ảnh thật", negative: "Facebook: bài ảnh chưa hơn các dạng khác" },
  { key: "long_post", channel: "facebook", label: "Bài dài trên 700 ký tự", actionable: true, test: (u) => u.text.length > 700,
    positive: "Facebook: bài dài 700–900 ký tự đang hiệu quả hơn bài ngắn", negative: "Facebook: bài trên 700 ký tự kém hơn — viết ngắn, dưới 700 ký tự" },
  { key: "opens_question", channel: "facebook", label: "Mở đầu bằng câu hỏi", actionable: true, test: (u) => /^[^.!?\n]{5,160}\?/.test(u.text.trim()),
    positive: "Facebook: mở bài bằng một câu hỏi người làm nghề hay gặp", negative: "Facebook: mở bài bằng câu hỏi đang kém hơn — mở bằng tình huống hoặc con số" },
  { key: "has_hashtag", channel: "facebook", label: "Có hashtag", actionable: true, test: (u) => /#[\p{L}\d_]+/u.test(u.text),
    positive: "Facebook: giữ 1–3 hashtag cuối bài", negative: "Facebook: hashtag không giúp gì — bỏ hashtag" },
  { key: "mentions_product", channel: "facebook", label: "Nêu sản phẩm KAVIX", actionable: true, test: (u) => PRODUCT.test(u.text) || /KAVIX\s+(F120|HOMESAFE|CTRL)/i.test(u.text),
    positive: "Facebook: nêu đúng dòng sản phẩm KAVIX liên quan trong bài", negative: "Facebook: bài nêu sản phẩm kém hơn bài chia sẻ kiến thức — giữ phần sản phẩm 1 câu cuối" },
  { key: "factory_topic", channel: "facebook", label: "Chủ đề nhà máy / sản xuất", actionable: false, test: (u) => /nhà máy|xưởng|dây chuyền|sản xuất tại/i.test(u.text),
    positive: "Facebook: bài về nhà máy, sản xuất được quan tâm hơn — tăng tỷ lệ bài hậu trường nhà máy", negative: "Facebook: bài nhà máy kém hơn bài kỹ thuật" },
  { key: "posted_morning", channel: "facebook", label: "Đăng buổi sáng (6–11 giờ)", actionable: false, test: (u) => { const h = hourIct(u.published_at); return h >= 6 && h < 11; },
    positive: "Facebook: đăng buổi sáng (6–11 giờ) hiệu quả hơn", negative: "Facebook: đăng buổi sáng kém hơn giờ khác — thử đổi giờ đăng" },
];

export function featuresOf(u: UnitInput): Record<string, boolean> {
  return Object.fromEntries(FEATURES.filter((f) => f.channel === u.channel).map((f) => [f.key, f.test(u)]));
}

/* ------------------------------------------------------------------ điểm (thuần code) */
export const SCORE_METRICS: Record<Channel, string[]> = {
  website: ["gsc_impressions", "gsc_clicks", "ga4_views", "ga4_engaged_per_view", "ga4_key_events", "crm_leads"],
  facebook: ["fb_viewers", "fb_post_clicks", "fb_engagement"],
};
/** CEO 14/12/2026: lead nặng hơn lượt xem. Lượt bấm / sự kiện chính nặng gấp đôi lượt xem.
 *  Lead (form gắn mã bài) không trộn trung bình: bài có lead luôn xếp trên mọi bài không có lead (xem scoreUnits). */
export const METRIC_WEIGHT: Record<string, number> = { ga4_key_events: 2, fb_post_clicks: 2 };
export const LEAD_METRIC = "crm_leads";
export const METRIC_LABEL: Record<string, string> = {
  gsc_impressions: "Lượt hiện Google", gsc_clicks: "Lượt bấm Google", gsc_position: "Vị trí TB", ga4_views: "Lượt xem", ga4_engaged_per_view: "Giây đọc / lượt xem", ga4_key_events: "Sự kiện chính",
  fb_viewers: "Người xem", fb_views: "Lượt xem", fb_post_clicks: "Lượt bấm", fb_engagement: "Tương tác", fb_reactions: "Cảm xúc", fb_comments: "Bình luận", fb_shares: "Chia sẻ",
};

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Điểm từng bài: trung bình nhân của (giá trị + 1) / (trung vị + 1) trên các chỉ số có số; 100 = ngang trung vị.
 *  Chỉ số cần ≥ 3 bài có số mới được tính. Bài không có chỉ số nào đủ điều kiện → null. */
export function scoreUnits(units: { id: string; metrics: Record<string, number | undefined> }[], metricKeys: string[], weights: Record<string, number> = METRIC_WEIGHT): Map<string, number | null> {
  const med = new Map<string, number>();
  for (const k of metricKeys.filter((x) => x !== LEAD_METRIC)) {
    const xs = units.map((u) => u.metrics[k]).filter((x): x is number => typeof x === "number" && isFinite(x));
    if (xs.length >= 3) med.set(k, median(xs));
  }
  const out = new Map<string, number | null>();
  for (const u of units) {
    const parts = [...med].filter(([k]) => typeof u.metrics[k] === "number").map(([k, m]) => ({ w: weights[k] ?? 1, l: Math.log((u.metrics[k]! + 1) / (m + 1)) }));
    const W = parts.reduce((a, p) => a + p.w, 0);
    out.set(u.id, parts.length ? Math.round(100 * Math.exp(parts.reduce((a, p) => a + p.w * p.l, 0) / W)) : null);
  }
  // Bài có lead: đặt trên bài cao điểm nhất không có lead, cộng 50 điểm mỗi lead.
  if (metricKeys.includes(LEAD_METRIC)) {
    const top = Math.max(0, ...units.filter((u) => !(u.metrics[LEAD_METRIC]! > 0)).map((u) => out.get(u.id) ?? 0));
    for (const u of units) { const n = u.metrics[LEAD_METRIC] ?? 0; if (n > 0) out.set(u.id, Math.max(out.get(u.id) ?? 0, top) + 50 * n); }
  }
  return out;
}

export interface FeatureFinding { key: string; direction: "positive" | "negative"; medWith: number; medWithout: number; nWith: number; nWithout: number; consistency: number; unitIds: string[] }
/** So điểm bài có / không có từng đặc điểm. Chỉ nêu khi đủ mẫu, chênh ≥ 30% và nhất quán (≥ 60% bài của nhóm nằm đúng phía trung vị chung). */
export function featureFindings(channel: Channel, units: { id: string; score: number; features: Record<string, boolean> }[]): FeatureFinding[] {
  if (units.length < MIN_UNITS) return [];
  const all = median(units.map((u) => u.score));
  const out: FeatureFinding[] = [];
  for (const f of FEATURES.filter((x) => x.channel === channel)) {
    const a = units.filter((u) => u.features[f.key] === true), b = units.filter((u) => u.features[f.key] === false);
    if (a.length < MIN_GROUP || b.length < MIN_GROUP) continue;
    const ma = median(a.map((u) => u.score)), mb = median(b.map((u) => u.score));
    const ratio = (ma + 1) / (mb + 1);
    const dir = ratio >= MIN_RATIO ? "positive" : ratio <= 1 / MIN_RATIO ? "negative" : null;
    if (!dir) continue;
    const consistency = a.filter((u) => (dir === "positive" ? u.score > all : u.score < all)).length / a.length;
    if (consistency < 0.6) continue;
    out.push({ key: f.key, direction: dir, medWith: Math.round(ma), medWithout: Math.round(mb), nWith: a.length, nWithout: b.length, consistency: Math.round(consistency * 100) / 100, unitIds: [...a, ...b].map((u) => u.id) });
  }
  return out;
}

/* ------------------------------------------------------------------ thu số (gọi mạng, ngày 1 lần) */
const normPath = (u: string) => {
  try { const x = new URL(u, "https://kavix.vn"); return decodeURIComponent(x.pathname).toLowerCase().replace(/\/+$/, "") || "/"; } catch { return u.toLowerCase(); }
};
const plain = (h: string) => h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&#0?38;|&amp;/g, "&").replace(/&#82(16|17|20|21);|&quot;/g, "\"").replace(/&#8211;|&#8212;/g, "–").replace(/\s+/g, " ").trim();

async function wpPosts(base: string): Promise<UnitInput[]> {
  const out: UnitInput[] = [];
  for (let page = 1; page <= 5; page++) {
    const r = await fetch(`${base.replace(/\/+$/, "")}/wp-json/wp/v2/posts?per_page=100&page=${page}&_fields=id,link,title,date_gmt,content`, { signal: AbortSignal.timeout(25_000), headers: { Accept: "application/json" } });
    if (r.status === 400 && page > 1) break;
    if (!r.ok) throw new Error(`kavix.vn trả HTTP ${r.status}`);
    const rows = (await r.json()) as { id: number; link: string; title: { rendered: string }; date_gmt: string; content: { rendered: string } }[];
    for (const p of rows) out.push({ channel: "website", external_id: String(p.id), url: p.link, title: plain(p.title.rendered), published_at: new Date(`${p.date_gmt}Z`), text: plain(p.content.rendered), html: p.content.rendered });
    if (rows.length < 100) break;
  }
  return out;
}

async function upsertUnit(c: PoolClient, orgId: string, u: UnitInput): Promise<string> {
  const link = u.channel === "website"
    ? (await c.query("select content_item_id from kmc.publications where channel = 'wordpress' and environment = 'production' and status = 'published' and url is not null and rtrim(lower(url),'/') = rtrim(lower($1),'/') limit 1", [u.url ?? ""])).rows[0]?.content_item_id
    : (await c.query("select content_item_id from kmc.publications where channel = 'facebook' and status = 'published' and (external_id = $1 or url like '%' || $1) limit 1", [u.external_id])).rows[0]?.content_item_id;
  return (await c.query(
    `insert into kmc.content_units (org_id, channel, external_id, url, title, published_at, features, text_len, content_item_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict (org_id, channel, external_id) do update set url = excluded.url, title = excluded.title, published_at = excluded.published_at, features = excluded.features,
       text_len = excluded.text_len, content_item_id = coalesce(excluded.content_item_id, kmc.content_units.content_item_id), updated_at = now() returning id`,
    [orgId, u.channel, u.external_id, u.url, u.title.slice(0, 300), u.published_at, JSON.stringify(featuresOf(u)), u.channel === "website" ? words(u.text) : u.text.length, link ?? null])).rows[0].id;
}

async function saveMetric(c: PoolClient, orgId: string, unitId: string, date: string, metric: string, value: number, kind: "daily" | "lifetime", source: string) {
  await c.query(`insert into kmc.content_metrics (org_id, unit_id, date, metric, value, kind, source_ref) values ($1,$2,$3,$4,$5,$6,$7)
    on conflict (unit_id, date, metric) do update set value = excluded.value, source_ref = excluded.source_ref, synced_at = now()`, [orgId, unitId, date, metric, value, kind, source]);
}

export interface PerfSyncResult { ran: boolean; reason?: string; web?: string; facebook?: string; scored?: number }

/** Ngày 1 lần (sau 06:00), không gọi AI. Mỗi nguồn lỗi riêng không làm hỏng nguồn khác; trạng thái ghi ở org_settings.content_perf. */
export async function syncContentPerformance(orgId: string, opts: { force?: boolean; now?: Date } = {}): Promise<PerfSyncResult> {
  const now = opts.now ?? new Date();
  const ctx = { orgId, actor: "system:content-perf", role: "kmc_worker" as const };
  const st = await withOrg(ctx, async (c) => (await c.query("select value from kmc.org_settings where key = 'content_perf'")).rows[0]?.value ?? null) as { last_sync_at?: string; first_done?: boolean } | null;
  if (!opts.force) {
    if (hourIct(now) < 6) return { ran: false, reason: "chưa đến 06:00" };
    if (st?.last_sync_at && now.getTime() - new Date(st.last_sync_at).getTime() < 20 * 3600_000) return { ran: false, reason: "đã chạy trong 20 giờ qua" };
  }
  const lookback = st?.first_done ? 40 : 200; // lần đầu lấy số cũ (Search Console giữ 16 tháng) để có mốc so sánh ngay
  const from = ictDate(new Date(now.getTime() - lookback * DAY)), to = ictDate(new Date(now.getTime() - DAY)), today = ictDate(now);
  const res: PerfSyncResult = { ran: true };

  // Web
  try {
    const posts = await wpPosts(process.env.WP_PRODUCTION_URL || "https://kavix.vn");
    const cfg = await withOrg(ctx, async (c) => Object.fromEntries((await c.query("select provider, config from kmc.integrations where provider in ('gsc','ga4')")).rows.map((r) => [r.provider, r.config ?? {}]))) as Record<string, Record<string, unknown>>;
    const sa = serviceAccountFromEnv();
    const rows: (PageDayRow & { src: string })[] = [];
    const notes: string[] = [`${posts.length} bài trên kavix.vn`];
    if (sa && cfg.gsc?.site_url) rows.push(...(await gscByPage(sa, String(cfg.gsc.site_url), from, to).catch((e) => { notes.push(`GSC lỗi: ${String(e.message ?? e).slice(0, 120)}`); return []; })).map((r) => ({ ...r, src: "GSC API theo trang" })));
    else notes.push("chưa có GSC");
    if (sa && cfg.ga4?.property_id) rows.push(...(await ga4ByPage(sa, String(cfg.ga4.property_id), from, to).catch((e) => { notes.push(`GA4 lỗi: ${String(e.message ?? e).slice(0, 120)}`); return []; })).map((r) => ({ ...r, src: "GA4 API theo trang" })));
    else notes.push("chưa có GA4");
    await withOrg(ctx, async (c) => {
      const byPath = new Map<string, string>();
      for (const p of posts) byPath.set(normPath(p.url ?? ""), await upsertUnit(c, orgId, p));
      let n = 0;
      for (const r of rows) {
        const id = byPath.get(normPath(r.page));
        if (!id) continue;
        await saveMetric(c, orgId, id, r.date, r.metric, r.value, "daily", r.src); n++;
      }
      // Ngày bắt đầu có số của từng nguồn (trước ngày này là "chưa có số", không phải 0).
      const cover = { gsc: rows.filter((r) => r.metric.startsWith("gsc_")).map((r) => r.date).sort()[0] ?? null, ga4: rows.filter((r) => r.metric.startsWith("ga4_")).map((r) => r.date).sort()[0] ?? null };
      await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'content_perf_cover',$2,'approved','system:content-perf')
        on conflict (org_id, key) do update set value = (select jsonb_build_object('gsc', least(nullif(kmc.org_settings.value->>'gsc',''), $3), 'ga4', least(nullif(kmc.org_settings.value->>'ga4',''), $4))), updated_at = now()`,
        [orgId, JSON.stringify(cover), cover.gsc, cover.ga4]);
      notes.push(`${n} giá trị theo trang`);
    });
    res.web = notes.join("; ");
  } catch (e) { res.web = `lỗi: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`; }

  // Facebook
  const fb = fbConfigFromEnv();
  if (!fb) res.facebook = "chưa có mã truy cập Facebook";
  else {
    try {
      const posts = await pagePostsWithStats(fb, st?.first_done ? 60 : 180);
      await withOrg(ctx, async (c) => {
        for (const p of posts) {
          const id = await upsertUnit(c, orgId, { channel: "facebook", external_id: p.id, url: p.permalink, title: p.message.split("\n")[0].slice(0, 120) || "(bài không có chữ)", published_at: new Date(p.created_time), text: p.message, media: p.media });
          const m = p.metrics;
          for (const [k, v] of Object.entries(m)) await saveMetric(c, orgId, id, today, k, v, "lifetime", "Graph API bài đăng trên trang");
          await saveMetric(c, orgId, id, today, "fb_engagement", (m.fb_reactions ?? 0) + (m.fb_comments ?? 0) + (m.fb_shares ?? 0), "lifetime", "Graph API (cảm xúc + bình luận + chia sẻ)");
        }
      });
      res.facebook = `${posts.length} bài trên trang`;
    } catch (e) { res.facebook = `lỗi: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`; }
  }

  res.scored = await withOrg(ctx, (c) => scoreAll(c, orgId, now));
  await withOrg(ctx, (c) => c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'content_perf',$2,'approved','system:content-perf')
    on conflict (org_id, key) do update set value = excluded.value, updated_at = now()`,
    [orgId, JSON.stringify({ last_sync_at: now.toISOString(), first_done: true, web: res.web, facebook: res.facebook, scored: res.scored })]));
  return res;
}

/* ------------------------------------------------------------------ tính số theo cửa sổ + chấm điểm */
const addDays = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * DAY).toISOString().slice(0, 10);

export async function windowMetrics(c: PoolClient, unit: { id: string; channel: Channel; published_at: Date }, w: number, now: Date, cover: { gsc?: string | null; ga4?: string | null }): Promise<Record<string, number> | null> {
  const start = ictDate(unit.published_at), end = addDays(start, w - 1);
  if (unit.channel === "website") {
    if (ictDate(now) < addDays(end, GSC_LAG_DAYS + 1)) return null; // chưa đủ ngày
    const r = (await c.query("select metric, sum(value)::float8 v from kmc.content_metrics where unit_id = $1 and kind = 'daily' and date between $2 and $3 group by 1", [unit.id, start, end])).rows as { metric: string; v: number }[];
    const g = (k: string) => r.find((x) => x.metric === k)?.v ?? 0;
    const out: Record<string, number> = {};
    if (cover.gsc && cover.gsc <= start) { out.gsc_impressions = g("gsc_impressions"); out.gsc_clicks = g("gsc_clicks"); if (g("gsc_impressions") > 0) out.gsc_position = Math.round((g("gsc_pos_x_impr") / g("gsc_impressions")) * 10) / 10; }
    if (cover.ga4 && cover.ga4 <= start) { out.ga4_views = g("ga4_views"); out.ga4_key_events = g("ga4_key_events"); if (g("ga4_views") > 0) out.ga4_engaged_per_view = Math.round(g("ga4_engaged_sec") / g("ga4_views")); }
    // Lead form gắn mã bài (utm_content) — chỉ bài KMC viết từ 14/12 mới có mã; bài khác để trống, không coi là 0.
    const kw = (await c.query("select i.keyword from kmc.content_units u join kmc.content_items i on i.id = u.content_item_id where u.id = $1 and i.keyword is not null and i.created_at >= '2026-12-14'", [unit.id])).rows[0]?.keyword as string | undefined;
    if (kw) out.crm_leads = Number((await c.query(`select count(*) n from kmc.leads where not coalesce(is_test, false) and utm->>'utm_content' = $1
      and (created_at at time zone 'Asia/Ho_Chi_Minh')::date between $2 and $3`, [articleTag(kw), start, end])).rows[0].n);
    return Object.keys(out).length ? out : null;
  }
  // Facebook: lấy lần đọc đầu tiên vào/sau ngày cuối cửa sổ. Bài cũ hơn lúc bắt đầu đọc: dùng cho 28 ngày (số sau 28 ngày gần như không tăng), không dùng cho 7 ngày.
  const snap = (await c.query("select min(date)::text d from kmc.content_metrics where unit_id = $1 and kind = 'lifetime' and date >= $2", [unit.id, addDays(start, w)])).rows[0]?.d as string | null;
  if (!snap || (w === 7 && snap > addDays(start, w + 2))) return null;
  const r = (await c.query("select metric, value::float8 v from kmc.content_metrics where unit_id = $1 and date = $2", [unit.id, snap])).rows as { metric: string; v: number }[];
  const out: Record<string, number> = {};
  for (const x of r) out[x.metric] = x.v;
  if (typeof out.fb_post_total_media_view_unique === "number") out.fb_viewers = out.fb_post_total_media_view_unique;
  if (typeof out.fb_post_media_view === "number") out.fb_views = out.fb_post_media_view;
  return out;
}

export async function scoreAll(c: PoolClient, orgId: string, now = new Date()): Promise<number> {
  const cover = ((await c.query("select value from kmc.org_settings where key = 'content_perf_cover'")).rows[0]?.value ?? {}) as { gsc?: string | null; ga4?: string | null };
  let n = 0;
  for (const ch of ["website", "facebook"] as Channel[]) {
    const units = (await c.query("select id, channel, published_at from kmc.content_units where channel = $1", [ch])).rows as { id: string; channel: Channel; published_at: Date }[];
    for (const w of WINDOWS) {
      const rows: { id: string; metrics: Record<string, number> }[] = [];
      for (const u of units) { const m = await windowMetrics(c, u, w, now, cover); if (m) rows.push({ id: u.id, metrics: m }); }
      const scores = scoreUnits(rows, SCORE_METRICS[ch]);
      for (const r of rows) {
        await c.query(`insert into kmc.content_scores (org_id, unit_id, window_days, metrics, score, n_peers) values ($1,$2,$3,$4,$5,$6)
          on conflict (unit_id, window_days) do update set metrics = excluded.metrics, score = excluded.score, n_peers = excluded.n_peers, scored_at = now()`,
          [orgId, r.id, w, JSON.stringify(r.metrics), scores.get(r.id), rows.length]);
        n++;
      }
    }
  }
  return n;
}

/* ------------------------------------------------------------------ bài học (chạy trong engine, 0 đ AI) */
export async function analyzePerformance(c: PoolClient, orgId: string): Promise<{ candidates: number; retired: number }> {
  let candidates = 0, retired = 0;
  for (const ch of ["website", "facebook"] as Channel[]) {
    const w = LESSON_WINDOW[ch];
    const units = (await c.query(
      `select u.id, u.features, s.score::float8 score, u.published_at from kmc.content_units u join kmc.content_scores s on s.unit_id = u.id
        where u.channel = $1 and s.window_days = $2 and s.score is not null`, [ch, w])).rows as { id: string; features: Record<string, boolean>; score: number; published_at: Date }[];
    const found = featureFindings(ch, units);
    const scope = `channel:${ch}`;
    for (const f of FEATURES.filter((x) => x.channel === ch)) {
      const hit = found.find((x) => x.key === f.key);
      for (const dir of ["positive", "negative"] as const) {
        const text = dir === "positive" ? f.positive : f.negative;
        const cur = (await c.query("select id, status from kmc.lessons where scope = $1 and lesson = $2", [scope, text])).rows[0] as { id: string; status: string } | undefined;
        if (hit?.direction === dir) {
          const effect = { kind: "performance", feature: f.key, label: f.label, actionable: f.actionable, window: w, med_with: hit.medWith, med_without: hit.medWithout, n_with: hit.nWith, n_without: hit.nWithout, consistency: hit.consistency, measured_at: new Date().toISOString() };
          const r = await c.query(
            `insert into kmc.lessons (org_id, scope, lesson, source, evidence, support, created_by, effect) values ($1,$2,$3,'performance',$4,$5,'agent:A10',$6)
             on conflict (org_id, scope, lesson) do update set evidence = excluded.evidence, support = excluded.support,
               effect = coalesce(kmc.lessons.effect, '{}'::jsonb) || excluded.effect, updated_at = now() returning (xmax = 0) ins`,
            [orgId, scope, text, JSON.stringify(hit.unitIds.map((id) => `unit:${id}`)), Math.min(hit.nWith, hit.nWithout), JSON.stringify(effect)]);
          if (r.rows[0]?.ins) candidates++;
        } else if (cur?.status === "candidate") {
          // Số mới không còn ủng hộ → không cho lên "đang áp dụng".
          await c.query("update kmc.lessons set support = 0, updated_at = now() where id = $1", [cur.id]);
        } else if (cur?.status === "active" && hit && hit.direction !== dir) {
          // Số mới cho thấy điều ngược lại → thu hồi.
          await c.query("update kmc.lessons set status = 'retired', updated_at = now() where id = $1", [cur.id]);
          await c.query("insert into kmc.a01_decisions (org_id, agent_id, level, action, reason, detail) values ($1,'A01','a01','retire',$2,$3)",
            [orgId, `Thu hồi bài học: số liệu bài đăng mới cho kết quả ngược lại — ${text}`.slice(0, 1000), JSON.stringify({ lesson_id: cur.id, finding: hit })]);
          retired++;
        }
      }
    }
    // Đo hiệu quả bài học viết được: bài đăng sau khi áp dụng có điểm tốt hơn bài trước không.
    const active = (await c.query("select id, lesson, activated_at, effect from kmc.lessons where status = 'active' and source = 'performance' and scope = $1 and activated_at is not null", [scope])).rows as { id: string; lesson: string; activated_at: Date; effect: Record<string, unknown> | null }[];
    for (const l of active) {
      if (!l.effect?.actionable) continue;
      const before = units.filter((u) => u.published_at < l.activated_at).map((u) => u.score), after = units.filter((u) => u.published_at >= l.activated_at).map((u) => u.score);
      let verdict = "measuring";
      if (after.length >= MIN_AFTER && before.length >= MIN_GROUP) verdict = median(after) >= median(before) * 1.05 ? "effective" : median(after) < median(before) * 0.9 ? "ineffective" : "no_change";
      const measured = { after_effect: { verdict, before: { n: before.length, median: before.length ? Math.round(median(before)) : null }, after: { n: after.length, median: after.length ? Math.round(median(after)) : null }, measured_at: new Date().toISOString() } };
      await c.query("update kmc.lessons set effect = coalesce(effect, '{}'::jsonb) || $2::jsonb, updated_at = now() where id = $1", [l.id, JSON.stringify(measured)]);
      if (verdict === "ineffective") {
        await c.query("update kmc.lessons set status = 'retired', updated_at = now() where id = $1", [l.id]);
        await c.query("insert into kmc.a01_decisions (org_id, agent_id, level, action, reason, detail) values ($1,'A01','a01','retire',$2,$3)",
          [orgId, `Thu hồi bài học không hiệu quả (điểm trung vị ${Math.round(median(before))} → ${Math.round(median(after))}): ${l.lesson}`.slice(0, 1000), JSON.stringify({ lesson_id: l.id, ...measured })]);
        retired++;
      }
    }
  }
  return { candidates, retired };
}

/** Bài học từ số liệu đang áp dụng, chỉ loại người viết làm theo được. Dùng trong lệnh viết bài web (W03) và Facebook (W24). */
export async function performanceLessons(c: PoolClient, channel: Channel, limit = 4): Promise<string[]> {
  return (await c.query(`select lesson from kmc.lessons where status = 'active' and source = 'performance' and scope = $1 and coalesce((effect->>'actionable')::boolean, false)
    order by support desc limit $2`, [`channel:${channel}`, limit])).rows.map((r) => r.lesson as string);
}

/* ------------------------------------------------------------------ màn hình + báo cáo tháng */
export interface PerfUnitRow { id: string; channel: Channel; title: string; url: string | null; published_at: Date; kmc: boolean; s7: number | null; s28: number | null; m7: Record<string, number> | null; m28: Record<string, number> | null }
export async function loadPerformance(c: PoolClient, opts: { from?: string; to?: string; limit?: number } = {}): Promise<{ units: PerfUnitRow[]; lessons: { id: string; scope: string; lesson: string; status: string; support: number; effect: Record<string, unknown> | null; updated_at: Date }[]; status: Record<string, unknown> | null }> {
  const units = (await c.query(
    `select u.id, u.channel, u.title, u.url, u.published_at, u.content_item_id is not null kmc,
            s7.score::float8 s7, s28.score::float8 s28, s7.metrics m7, s28.metrics m28
       from kmc.content_units u left join kmc.content_scores s7 on s7.unit_id = u.id and s7.window_days = 7 left join kmc.content_scores s28 on s28.unit_id = u.id and s28.window_days = 28
      where ($1::date is null or (u.published_at at time zone 'Asia/Ho_Chi_Minh')::date >= $1::date) and ($2::date is null or (u.published_at at time zone 'Asia/Ho_Chi_Minh')::date <= $2::date)
      order by u.published_at desc limit $3`, [opts.from ?? null, opts.to ?? null, opts.limit ?? 200])).rows as PerfUnitRow[];
  const lessons = (await c.query("select id, scope, lesson, status, support, effect, updated_at from kmc.lessons where source = 'performance' order by status, support desc, updated_at desc")).rows;
  const status = (await c.query("select value from kmc.org_settings where key = 'content_perf'")).rows[0]?.value ?? null;
  return { units, lessons, status };
}

/** Ngày 1 hằng tháng: báo cáo tháng trước (bài tốt nhất, kém nhất, bài học mới / đang áp dụng / thu hồi). Lưu kèm số tại lúc lập. */
export async function runMonthlyContentReport(c: PoolClient, orgId: string, now = new Date()): Promise<number> {
  const today = ictDate(now);
  if (today.slice(8, 10) !== "01" || hourIct(now) < 7) return 0;
  if ((await c.query("select 1 from kmc.reports where report_type = 'content_monthly' and report_date = $1::date", [today])).rowCount) return 0;
  const to = addDays(today, -1), from = `${to.slice(0, 7)}-01`;
  const d = await loadPerformance(c, { from, to });
  const pick = (ch: Channel) => {
    const xs = d.units.filter((u) => u.channel === ch);
    const scored = xs.map((u) => ({ ...u, best: u.s28 ?? u.s7 })).filter((u) => u.best !== null).sort((a, b) => b.best! - a.best!);
    return { posts: xs.length, scored: scored.length, top: scored.slice(0, 3), bottom: scored.slice(-3).reverse() };
  };
  const body = { period: { from, to }, website: pick("website"), facebook: pick("facebook"), lessons: d.lessons, status: d.status, note: "Điểm 100 = ngang trung vị các bài cùng kênh. Bài mới chưa đủ 7/28 ngày chưa có điểm." };
  const ins = await c.query("insert into kmc.reports (org_id, report_type, report_date, data_as_of, body) values ($1,'content_monthly',$2::date,now(),$3) on conflict (org_id, report_type, report_date) do nothing returning id", [orgId, today, JSON.stringify(body)]);
  if (!ins.rowCount) return 0;
  const active = d.lessons.filter((l) => l.status === "active").length;
  await c.query(
    `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
     select $1, u.id, 'content_report', $2, $3, $4, $5 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = any($6) on conflict do nothing`,
    [orgId, `Báo cáo hiệu quả bài đăng tháng ${from.slice(5, 7)}/${from.slice(0, 4)}`, `Web ${body.website.posts} bài, Facebook ${body.facebook.posts} bài. Bài học đang áp dụng: ${active}.`,
      `/content/hieu-qua?bc=${ins.rows[0].id}`, `content_monthly:${today}`, ["ceo", "marketing"]]);
  return 1;
}
