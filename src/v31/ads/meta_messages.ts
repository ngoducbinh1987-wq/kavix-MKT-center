/* V3.1 — Meta "Tin nhắn" (Click-to-Messenger) cho nhà thầu / nhà cung cấp thiết bị PCCC. CEO giao 11/12/2026 11:40:
   - Đối tượng: tệp khách nhà thầu / NCC PCCC lấy từ DATA KHÁCH HÀNG CHUNG kmc.customer_master (đã bỏ khách đã mua Heizka)
     + đối tượng TƯƠNG TỰ 1% Việt Nam. CEO 11/12/2026 12:52: cả hệ thống chỉ dùng một bộ data (migration 0035).
   - Ngân sách 75.000 đ/ngày. Bài ngắn, kêu gọi Gọi/Zalo hotline hoặc nhắn tin Page; có video và ảnh thật nhà máy.
   Dữ liệu khách KHÔNG đi qua mã nguồn: chỉ lấy mã băm SHA-256 qua hàm kmc.ad_audience_hashes() (data chung, tính mỗi lần chạy).
   Mọi lệnh ghi vẫn qua guard.ts (phiếu duyệt + trần ngân sách); chiến dịch tạo ở trạng thái TẠM DỪNG. */
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { metaPageToken, type MetaAdsConfig } from "./meta";
import { META_VERSION } from "./meta";

type Fetch = typeof fetch;
const GRAPH = () => `https://graph.facebook.com/${META_VERSION}`;

async function graph<T>(token: string, method: "GET" | "POST" | "DELETE", path: string, params: Record<string, string>, f: Fetch = fetch): Promise<T> {
  const url = new URL(`${GRAPH()}/${path}`);
  const init: RequestInit = { method, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) };
  if (method === "GET") for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  else init.body = new URLSearchParams(params);
  const res = await f(url, init);
  const j = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; error_user_msg?: string; code?: number; error_subcode?: number } };
  if (!res.ok || j.error) {
    const e = new Error(`Meta API ${res.status}: ${j.error?.error_user_msg ?? j.error?.message ?? "lỗi không rõ"}`) as Error & { code?: number; subcode?: number };
    e.code = j.error?.code; e.subcode = j.error?.error_subcode;
    throw e;
  }
  return j;
}

// ---------- Số điện thoại → mã băm theo chuẩn Meta (chữ số, có mã nước 84, không dấu +, không số 0 đầu) ----------
export function normalizeVnPhone(raw: string): string | null {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.startsWith("0084")) d = d.slice(2);
  if (d.startsWith("0")) d = "84" + d.slice(1);
  return /^84(3|5|7|8|9)\d{8}$/.test(d) ? d : null; // chỉ di động (Facebook không khớp được số bàn)
}
export const hashPhone = (normalized: string) => createHash("sha256").update(normalized).digest("hex");

// ---------- Kế hoạch ----------
export const MEDIA_HOSTS = /^https:\/\/(kavix\.vn|kavix-mkt-center\.vercel\.app)\//;
export interface MessagesAd { name: string; kind: "video" | "image"; mediaUrl: string; thumbUrl?: string; message: string; headline: string; description?: string }
export interface MessagesAdSet { name: string; dailyBudgetVnd: number; audience: "seed" | "lookalike" }
export interface MetaMessagesPlan {
  type: "messages"; name: string; ageMin: number; ageMax: number; countries: string[];
  adsets: MessagesAdSet[]; ads: MessagesAd[];
  /** Mã đối tượng trên Meta, điền khi đã tạo xong (seed = tệp khách, exclude = đã mua Heizka, lookalike = tương tự 1% VN,
   *  messaged = "Đã nhắn Fanpage – 90 ngày": CEO 13/12/2026 22:01 yêu cầu luôn chạy thêm, gộp vào nhóm tệp khách). */
  audiences?: { seed?: string; exclude?: string; lookalike?: string; messaged?: string };
  reuse?: { campaign_id?: string };
}

export function messagesDailyTotal(p: MetaMessagesPlan) { return p.adsets.reduce((s, a) => s + a.dailyBudgetVnd, 0); }

export function validateMessagesPlan(p: MetaMessagesPlan, needAudiences = true) {
  if (p.type !== "messages") throw new Error("Kế hoạch không phải quảng cáo tin nhắn");
  if (!(p.ageMin >= 18 && p.ageMax <= 65 && p.ageMin < p.ageMax)) throw new Error("Độ tuổi không hợp lệ");
  if (!p.adsets.length || p.adsets.length > 4) throw new Error("Cần 1–4 nhóm quảng cáo");
  for (const s of p.adsets) if (!(s.dailyBudgetVnd >= 26_000)) throw new Error(`Nhóm "${s.name}": ngân sách ngày tối thiểu 26.000 đ (Meta yêu cầu 25.975 đ)`);
  if (!p.ads.length || p.ads.length > 6) throw new Error("Cần 1–6 mẫu quảng cáo");
  for (const a of p.ads) {
    if (!MEDIA_HOSTS.test(a.mediaUrl) || (a.thumbUrl && !MEDIA_HOSTS.test(a.thumbUrl))) throw new Error(`Mẫu "${a.name}": video/ảnh phải thuộc kavix.vn hoặc kavix-mkt-center.vercel.app`);
    if (a.kind === "video" && !a.thumbUrl) throw new Error(`Mẫu "${a.name}": video cần ảnh bìa`);
    if (!a.message.trim() || a.message.length > 1500 || !a.headline.trim() || [...a.headline].length > 60) throw new Error(`Mẫu "${a.name}": nội dung hoặc tiêu đề không hợp lệ`);
  }
  if (needAudiences) {
    const au = p.audiences ?? {};
    if (!au.exclude) throw new Error("Thiếu đối tượng loại trừ (khách đã mua Heizka)");
    for (const s of p.adsets) if (!au[s.audience]) throw new Error(`Nhóm "${s.name}": chưa có đối tượng ${s.audience === "seed" ? "tệp khách" : "tương tự"}`);
  }
}

// ---------- Đối tượng (không chi tiền: chạy ngay, có nhật ký) ----------
export type AudienceKey = "seed" | "exclude";
const AUDIENCE_NAMES: Record<AudienceKey, string> = {
  seed: "KMC — Nhà thầu & NCC PCCC (data Kavix, bỏ khách đã mua Heizka)",
  exclude: "KMC — Loại trừ: khách đã mua Heizka",
};
export const TOS_HINT = (act: string) => `Cần CEO chấp nhận Điều khoản đối tượng tùy chỉnh của Meta một lần: https://business.facebook.com/ads/manage/customaudiences/tos/?act=${act}`;

export async function metaCreateCustomAudience(cfg: MetaAdsConfig, key: AudienceKey, f: Fetch = fetch) {
  return graph<{ id: string }>(cfg.token, "POST", `act_${cfg.adAccountId}/customaudiences`, {
    name: AUDIENCE_NAMES[key], subtype: "CUSTOM", customer_file_source: "USER_PROVIDED_ONLY",
    description: "Tạo bởi KMC từ mã băm SHA-256 số điện thoại (không gửi số gốc).",
  }, f);
}

/** Gửi mã băm lên đối tượng, mỗi lần tối đa 10.000. */
export async function metaAddAudienceHashes(cfg: MetaAdsConfig, audienceId: string, hashes: string[], f: Fetch = fetch) {
  if (!/^\d{5,}$/.test(audienceId)) throw new Error("Mã đối tượng không hợp lệ");
  if (hashes.some((h) => !/^[0-9a-f]{64}$/.test(h))) throw new Error("Chỉ gửi mã băm SHA-256");
  let received = 0;
  for (let i = 0; i < hashes.length; i += 10_000) {
    const r = await graph<{ num_received?: number }>(cfg.token, "POST", `${audienceId}/users`, {
      payload: JSON.stringify({ schema: "PHONE", data: hashes.slice(i, i + 10_000) }),
    }, f);
    received += Number(r.num_received ?? 0);
  }
  return received;
}

/** Thay TOÀN BỘ thành viên đối tượng bằng danh sách mới (Meta "usersreplace"): khách bị gỡ khỏi tệp (vd. xuống hạng Loại) cũng bị gỡ trên Meta. */
export async function metaReplaceAudienceHashes(cfg: MetaAdsConfig, audienceId: string, hashes: string[], f: Fetch = fetch) {
  if (!/^\d{5,}$/.test(audienceId)) throw new Error("Mã đối tượng không hợp lệ");
  if (!hashes.length || hashes.some((h) => !/^[0-9a-f]{64}$/.test(h))) throw new Error("Chỉ gửi mã băm SHA-256, không rỗng");
  const session = Math.floor(Math.random() * 9e15) + 1;
  const batches = Math.ceil(hashes.length / 10_000);
  let received = 0;
  for (let i = 0; i < batches; i++) {
    const r = await graph<{ num_received?: number }>(cfg.token, "POST", `${audienceId}/usersreplace`, {
      session: JSON.stringify({ session_id: session, batch_seq: i + 1, last_batch_flag: i === batches - 1, estimated_num_total: hashes.length }),
      payload: JSON.stringify({ schema: "PHONE", data: hashes.slice(i * 10_000, (i + 1) * 10_000) }),
    }, f);
    received += Number(r.num_received ?? 0);
  }
  return received;
}

/** Gỡ mã băm khỏi đối tượng (Meta DELETE /{id}/users), mỗi lần tối đa 10.000. Không làm Meta đối chiếu lại cả tệp. */
export async function metaRemoveAudienceHashes(cfg: MetaAdsConfig, audienceId: string, hashes: string[], f: Fetch = fetch) {
  if (!/^\d{5,}$/.test(audienceId)) throw new Error("Mã đối tượng không hợp lệ");
  if (hashes.some((h) => !/^[0-9a-f]{64}$/.test(h))) throw new Error("Chỉ gửi mã băm SHA-256");
  let removed = 0;
  for (let i = 0; i < hashes.length; i += 10_000) {
    const r = await graph<{ num_received?: number }>(cfg.token, "DELETE", `${audienceId}/users`, {
      payload: JSON.stringify({ schema: "PHONE", data: hashes.slice(i, i + 10_000) }),
    }, f);
    removed += Number(r.num_received ?? 0);
  }
  return removed;
}

export interface AudienceSyncState { sig?: string; at?: string; full_at?: string; seed?: number; exclude?: number; error?: string; tried?: string;
  last?: { mode: "delta" | "full"; added: number; removed: number } }
export const FULL_SYNC_DAYS = 7;

/** Đồng bộ tệp khách + loại trừ với data chung THEO PHẦN THAY ĐỔI (CEO 13/12/2026 22:57).
 *  kmc.ad_audience_synced = danh sách đang có trên Meta. Thêm số mới, gỡ số bị loại; chỉ gửi lại toàn bộ khi bảng rỗng
 *  hoặc lần gửi toàn bộ gần nhất đã quá 7 ngày. Không có gì đổi → không gọi Meta. Lỗi → giữ bảng như cũ, nhịp sau làm lại. */
export async function syncAudiencesDelta(c: PoolClient, orgId: string, cfg: MetaAdsConfig, au: AudienceState, prev: AudienceSyncState, now = new Date(), f: Fetch = fetch): Promise<AudienceSyncState> {
  const fullDue = !prev.full_at || now.getTime() - new Date(prev.full_at).getTime() > FULL_SYNC_DAYS * 86400_000;
  const out: AudienceSyncState = { ...prev, error: undefined, tried: undefined };
  let added = 0, removed = 0, full = false;
  const counts: Record<AudienceKey, number> = { seed: 0, exclude: 0 };
  for (const key of ["seed", "exclude"] as AudienceKey[]) {
    const id = au[key];
    if (!id) continue;
    const want = (await c.query("select h from kmc.ad_audience_hashes($1) h", [key])).rows.map((r) => r.h as string);
    const have = new Set((await c.query("select member_hash from kmc.ad_audience_synced where org_id = $1 and audience_key = $2", [orgId, key])).rows.map((r) => r.member_hash as string));
    counts[key] = want.length;
    if (!want.length) continue; // data chung rỗng bất thường → không xóa sạch tệp trên Meta
    if (fullDue || !have.size) {
      await metaReplaceAudienceHashes(cfg, id, want, f);
      await c.query("delete from kmc.ad_audience_synced where org_id = $1 and audience_key = $2", [orgId, key]);
      await c.query("insert into kmc.ad_audience_synced (org_id, audience_key, member_hash) select $1, $2, unnest($3::text[])", [orgId, key, want]);
      full = true; added += want.length;
      continue;
    }
    const wantSet = new Set(want);
    const add = want.filter((h) => !have.has(h));
    const rem = [...have].filter((h) => !wantSet.has(h));
    if (add.length) {
      await metaAddAudienceHashes(cfg, id, add, f);
      await c.query("insert into kmc.ad_audience_synced (org_id, audience_key, member_hash) select $1, $2, unnest($3::text[]) on conflict do nothing", [orgId, key, add]);
    }
    if (rem.length) {
      await metaRemoveAudienceHashes(cfg, id, rem, f);
      await c.query("delete from kmc.ad_audience_synced where org_id = $1 and audience_key = $2 and member_hash = any($3::text[])", [orgId, key, rem]);
    }
    added += add.length; removed += rem.length;
  }
  out.seed = counts.seed; out.exclude = counts.exclude;
  if (full) out.full_at = now.toISOString();
  if (full || added || removed) { out.at = now.toISOString(); out.last = { mode: full ? "full" : "delta", added, removed }; }
  return out;
}

export async function metaCreateLookalike(cfg: MetaAdsConfig, originId: string, f: Fetch = fetch) {
  return graph<{ id: string }>(cfg.token, "POST", `act_${cfg.adAccountId}/customaudiences`, {
    name: "KMC — Tương tự 1% VN: nhà thầu & NCC PCCC", subtype: "LOOKALIKE", origin_audience_id: originId,
    // Meta (12/2026) bỏ country/location_spec trong lookalike_spec: vị trí lấy theo targeting của nhóm quảng cáo (Việt Nam).
    lookalike_spec: JSON.stringify({ ratio: 0.01 }),
  }, f);
}

export interface AudienceState {
  seed?: string; exclude?: string; lookalike?: string; messaged?: string; uploaded?: Partial<Record<AudienceKey, number>>;
  last_error?: string | null; tried_at?: string; tos_url?: string;
}

/** Tạo / cập nhật đối tượng từng bước, lưu tiến độ; lần sau làm tiếp phần còn thiếu. Không bao giờ gửi số gốc. */
export async function ensureMetaAudiences(c: PoolClient, orgId: string, cfg: MetaAdsConfig, st: AudienceState, f: Fetch = fetch): Promise<AudienceState> {
  const s: AudienceState = { ...st, uploaded: { ...(st.uploaded ?? {}) }, last_error: null, tos_url: undefined };
  try {
    for (const key of ["seed", "exclude"] as AudienceKey[]) {
      if (!s[key]) s[key] = (await metaCreateCustomAudience(cfg, key, f)).id;
      // Lấy từ data chung mỗi nhịp; số lượng đổi (khách mới từ lead / KMC / Sheet) thì gửi lại cả tệp (Meta tự bỏ trùng).
      const hashes = (await c.query("select h as member_hash from kmc.ad_audience_hashes($1) h", [key])).rows.map((r) => r.member_hash as string);
      if (!hashes.length) throw new Error(`Data chung chưa có khách cho tệp "${key}"`);
      if (s.uploaded![key] !== hashes.length) {
        await metaAddAudienceHashes(cfg, s[key]!, hashes, f);
        s.uploaded![key] = hashes.length;
      }
    }
    // Meta cần xử lý tệp nguồn (khớp ≥ 100 người) trước khi tạo được đối tượng tương tự → lỗi ở đây là bình thường, thử lại nhịp sau.
    if (!s.lookalike) s.lookalike = (await metaCreateLookalike(cfg, s.seed!, f)).id;
  } catch (e) {
    const msg = (e as Error).message.slice(0, 400);
    s.last_error = msg;
    if (/term|điều khoản|tos/i.test(msg)) s.tos_url = TOS_HINT(cfg.adAccountId);
  }
  s.tried_at = new Date().toISOString();
  return s;
}

async function uploadVideo(cfg: MetaAdsConfig, act: string, name: string, bytes: Buffer, f: Fetch): Promise<{ id: string }> {
  const form = new FormData();
  form.append("name", name.slice(0, 100));
  form.append("source", new Blob([new Uint8Array(bytes)], { type: "video/mp4" }), "video.mp4");
  const res = await f(`${GRAPH()}/${act}/advideos`, { method: "POST", headers: { Authorization: `Bearer ${cfg.token}` }, body: form, signal: AbortSignal.timeout(120_000) });
  const j = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string; error_user_msg?: string } };
  if (!res.ok || j.error || !j.id) throw new Error(`Meta API ${res.status}: ${j.error?.error_user_msg ?? j.error?.message ?? "không trả mã video"}`);
  return { id: j.id };
}

// ---------- Tạo chiến dịch tin nhắn (sau khi CEO duyệt; chiến dịch TẠM DỪNG) ----------
const MSG_CTA = { type: "MESSAGE_PAGE", value: { app_destination: "MESSENGER" } };

async function defaultFetchMedia(url: string, max = 8_000_000): Promise<Buffer> {
  if (!MEDIA_HOSTS.test(url)) throw new Error("Chỉ lấy ảnh từ kavix.vn / kavix-mkt-center.vercel.app");
  const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Không tải được ảnh (${r.status})`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > max) throw new Error(`File quá ${Math.round(max / 1e6)} MB`);
  return b;
}

export interface MessagesDeps { fetchVideo?: (url: string) => Promise<Buffer>; fetchImage?: (url: string) => Promise<Buffer>; sleep?: (ms: number) => Promise<void>; videoWaitMs?: number }

type StepFn = <T>(label: string, fn: () => Promise<T>) => Promise<T>;

/** Đưa video + ảnh lên Meta. Video chỉ dùng khi Meta báo "ready"; lỗi xử lý → dừng, ghi rõ lý do. */
async function prepareMessagesMedia(cfg: MetaAdsConfig, ads: MessagesAd[], f: Fetch, deps: MessagesDeps, step: StepFn) {
  const fetchImage = deps.fetchImage ?? defaultFetchMedia;
  const fetchVideo = deps.fetchVideo ?? ((u: string) => defaultFetchMedia(u, 60_000_000));
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const act = `act_${cfg.adAccountId}`;
  const imageHash = async (url: string, label: string) => {
    const bytes = await step(`tải ảnh ${label}`, () => fetchImage(url));
    const img = await step(`đưa ảnh ${label} lên Meta`, () => graph<{ images?: Record<string, { hash: string }> }>(cfg.token, "POST", `${act}/adimages`, { bytes: bytes.toString("base64") }, f));
    const h = Object.values(img.images ?? {})[0]?.hash;
    if (!h) throw new Error(`Meta không trả mã ảnh cho ${label}`);
    return h;
  };
  const media: { video_id?: string; image_hash: string }[] = [];
  for (const a of ads) {
    if (a.kind === "image") { media.push({ image_hash: await imageHash(a.mediaUrl, a.name) }); continue; }
    // Tải file về rồi gửi thẳng lên Meta (multipart "source"): lỗi nào cũng thấy rõ ở đây.
    const bytes = await step(`tải video ${a.name}`, () => fetchVideo(a.mediaUrl));
    const v = await step(`đưa video ${a.name} lên Meta`, () => uploadVideo(cfg, act, a.name, bytes, f));
    const limit = Date.now() + (deps.videoWaitMs ?? 150_000);
    for (;;) {
      await sleep(5_000);
      type Ph = { status?: string; errors?: { message?: string }[] };
      const s = await step(`kiểm tra video ${a.name}`, () => graph<{ status?: { video_status?: string; processing_phase?: Ph } }>(cfg.token, "GET", v.id, { fields: "status" }, f));
      if (s.status?.video_status === "ready") break;
      // 11/12: video_status "error" là lỗi thật (quảng cáo báo "Không thể xử lý video", mã 1487713) — không được bỏ qua.
      if (s.status?.video_status === "error") throw new Error(`Meta không xử lý được video ${a.name}: ${(s.status.processing_phase?.errors ?? []).map((x) => x.message).join("; ") || JSON.stringify(s.status).slice(0, 300)}`);
      if (Date.now() > limit) throw new Error(`Video ${a.name} chưa xử lý xong sau ${Math.round((deps.videoWaitMs ?? 150_000) / 1000)} giây (thử lại sau)`);
    }
    media.push({ video_id: v.id, image_hash: await imageHash(a.thumbUrl!, `${a.name} (ảnh bìa)`) });
  }
  return media;
}

function messagesStorySpec(pageId: string, a: MessagesAd, m: { video_id?: string; image_hash: string }) {
  return a.kind === "video"
    ? { page_id: pageId, video_data: { video_id: m.video_id, image_hash: m.image_hash, message: a.message, title: a.headline, link_description: a.description ?? "", call_to_action: MSG_CTA } }
    : { page_id: pageId, link_data: { image_hash: m.image_hash, link: "https://fb.com/messenger_doc/", message: a.message, name: a.headline, description: a.description ?? "", call_to_action: MSG_CTA } };
}

export async function metaCreateMessagesCampaign(cfg: MetaAdsConfig, p: MetaMessagesPlan, f: Fetch = fetch, deps: MessagesDeps = {}) {
  if (!cfg.canWrite) throw new Error("Chưa có META_ADS_TOKEN quyền ads_management");
  if (!cfg.pageId) throw new Error("Chưa có mã trang Facebook");
  validateMessagesPlan(p, true);
  const act = `act_${cfg.adAccountId}`;
  const done: Record<string, unknown> = {};
  const step: StepFn = async (label, fn) => {
    try { return await fn(); } catch (e) { throw new Error(`Bước "${label}": ${(e as Error).message}. Đã tạo: ${JSON.stringify(done)}`); }
  };
  await step("kiểm tra quyền trang", () => metaPageToken(cfg, f));
  // Đưa video + ảnh lên TRƯỚC khi tạo chiến dịch: lỗi media không để lại chiến dịch rỗng.
  const media = await prepareMessagesMedia(cfg, p.ads, f, deps, step);
  const reCamp = p.reuse?.campaign_id && /^\d{5,}$/.test(p.reuse.campaign_id) ? p.reuse.campaign_id : null;
  const camp = reCamp ? { id: reCamp } : await step("tạo chiến dịch", () => graph<{ id: string }>(cfg.token, "POST", `${act}/campaigns`, {
    name: p.name.slice(0, 200), objective: "OUTCOME_ENGAGEMENT", status: "PAUSED", special_ad_categories: "[]", is_adset_budget_sharing_enabled: "false",
  }, f));
  done.campaign_id = camp.id;
  const creatives: string[] = [];
  for (const [i, a] of p.ads.entries()) {
    const spec = messagesStorySpec(cfg.pageId!, a, media[i]);
    creatives.push((await step(`tạo mẫu ${a.name}`, () => graph<{ id: string }>(cfg.token, "POST", `${act}/adcreatives`, { name: a.name.slice(0, 100), object_story_spec: JSON.stringify(spec) }, f))).id);
  }
  const adsets: { id: string; name: string; ads: string[] }[] = [];
  done.adsets = adsets;
  for (const s of p.adsets) {
    const audienceId = p.audiences![s.audience]!;
    // CEO 13/12/2026 22:01: luôn chạy thêm tệp "Đã nhắn Fanpage – 90 ngày" → gộp vào nhóm tệp khách (không đưa vào nhóm tương tự).
    const include = s.audience === "seed" && p.audiences!.messaged ? [{ id: audienceId }, { id: p.audiences!.messaged }] : [{ id: audienceId }];
    const set = await step(`tạo nhóm ${s.name}`, () => graph<{ id: string }>(cfg.token, "POST", `${act}/adsets`, {
      name: `${p.name} — ${s.name}`.slice(0, 200), campaign_id: camp.id, status: "ACTIVE", daily_budget: String(Math.round(s.dailyBudgetVnd)),
      billing_event: "IMPRESSIONS", optimization_goal: "CONVERSATIONS", bid_strategy: "LOWEST_COST_WITHOUT_CAP", destination_type: "MESSENGER",
      promoted_object: JSON.stringify({ page_id: cfg.pageId }),
      targeting: JSON.stringify({
        geo_locations: { countries: p.countries }, age_min: p.ageMin, age_max: p.ageMax,
        custom_audiences: include, excluded_custom_audiences: [{ id: p.audiences!.exclude }],
        publisher_platforms: ["facebook"], facebook_positions: ["feed"], // "video_feeds" đã bị Meta bỏ ở API mới
        targeting_automation: { advantage_audience: 0 }, // giữ đúng tệp nhà thầu / tương tự, không để Meta tự mở rộng
      }),
    }, f));
    const row = { id: set.id, name: s.name, ads: [] as string[] };
    adsets.push(row);
    for (const [i, a] of p.ads.entries()) {
      const ad = await step(`tạo quảng cáo ${a.name} (${s.name})`, () => graph<{ id: string }>(cfg.token, "POST", `${act}/ads`, {
        name: `${a.name} — ${s.name}`.slice(0, 200), adset_id: set.id, creative: JSON.stringify({ creative_id: creatives[i] }), status: "ACTIVE",
      }, f));
      row.ads.push(ad.id);
    }
  }
  return { campaign_id: camp.id, adsets, creatives, status: "PAUSED (chiến dịch)" };
}

/** Tình trạng tài khoản quảng cáo (chỉ đọc): trạng thái, số dư, đã chi, nguồn tiền. Để KMC báo CEO khi tài khoản không chạy được. */
export interface MetaAccountInfo { account_status?: number; disable_reason?: number; balance?: string; amount_spent?: string; spend_cap?: string; currency?: string; funding_source_details?: { display_string?: string; type?: number } }
export async function metaAccountInfo(cfg: MetaAdsConfig, f: Fetch = fetch): Promise<MetaAccountInfo> {
  return graph<MetaAccountInfo>(cfg.token, "GET", `act_${cfg.adAccountId}`, { fields: "account_status,disable_reason,balance,amount_spent,spend_cap,currency,funding_source_details" }, f);
}

/** Tình trạng từng quảng cáo của chiến dịch (chỉ đọc): trạng thái hiệu lực, lỗi, phản hồi duyệt của Meta. */
export interface MetaAdStatus { id: string; name: string; effective_status?: string; configured_status?: string; issues_info?: { error_message?: string; error_summary?: string; level?: string }[]; ad_review_feedback?: { global?: Record<string, string> } }
export async function metaCampaignAds(cfg: MetaAdsConfig, campaignId: string, f: Fetch = fetch): Promise<MetaAdStatus[]> {
  if (!/^\d{5,}$/.test(campaignId)) throw new Error("Mã chiến dịch không hợp lệ");
  const r = await graph<{ data?: MetaAdStatus[] }>(cfg.token, "GET", `${campaignId}/ads`, { fields: "name,effective_status,configured_status,issues_info,ad_review_feedback", limit: "50" }, f);
  return r.data ?? [];
}
export function adProblems(ads: MetaAdStatus[]): string[] {
  const out: string[] = [];
  for (const a of ads) {
    if (a.configured_status === "PAUSED" || a.configured_status === "ARCHIVED") continue; // đã tắt (vd. video lỗi đã thay) → không báo lại
    const why = [...(a.issues_info ?? []).map((i) => i.error_message || i.error_summary || ""), ...Object.values(a.ad_review_feedback?.global ?? {})].filter(Boolean);
    if (why.length || ["DISAPPROVED", "WITH_ISSUES"].includes(a.effective_status ?? "")) out.push(`${a.name} [${a.effective_status}]: ${why.join("; ") || "Meta không ghi lý do"}`);
  }
  return out;
}

/** Thêm mẫu vào nhóm quảng cáo đã có (vd. thay video lỗi). Không đổi ngân sách; vẫn qua phiếu duyệt của guard. */
export interface MessagesAddAdsPlan { type: "messages_add_ads"; campaign_id: string; adset_ids: string[]; ads: MessagesAd[]; pause_ad_ids?: string[] }
export async function metaAddMessagesAds(cfg: MetaAdsConfig, p: MessagesAddAdsPlan, f: Fetch = fetch, deps: MessagesDeps = {}) {
  if (!cfg.canWrite) throw new Error("Chưa có META_ADS_TOKEN quyền ads_management");
  if (!cfg.pageId) throw new Error("Chưa có mã trang Facebook");
  if (![p.campaign_id, ...p.adset_ids, ...(p.pause_ad_ids ?? [])].every((x) => /^\d{5,}$/.test(x)) || !p.adset_ids.length || p.adset_ids.length > 4) throw new Error("Mã chiến dịch / nhóm / quảng cáo không hợp lệ");
  for (const a of p.ads) if (!MEDIA_HOSTS.test(a.mediaUrl) || (a.thumbUrl && !MEDIA_HOSTS.test(a.thumbUrl)) || (a.kind === "video" && !a.thumbUrl)) throw new Error(`Mẫu "${a.name}": media không hợp lệ`);
  const act = `act_${cfg.adAccountId}`;
  const done: Record<string, unknown> = {};
  const step: StepFn = async (label, fn) => {
    try { return await fn(); } catch (e) { throw new Error(`Bước "${label}": ${(e as Error).message}. Đã tạo: ${JSON.stringify(done)}`); }
  };
  // Nhóm phải thuộc đúng chiến dịch đã duyệt.
  for (const id of p.adset_ids) {
    const s = await step(`kiểm tra nhóm ${id}`, () => graph<{ campaign_id?: string }>(cfg.token, "GET", id, { fields: "campaign_id" }, f));
    if (s.campaign_id !== p.campaign_id) throw new Error(`Nhóm ${id} không thuộc chiến dịch ${p.campaign_id}`);
  }
  const media = await prepareMessagesMedia(cfg, p.ads, f, deps, step);
  const creatives: string[] = [];
  for (const [i, a] of p.ads.entries()) creatives.push((await step(`tạo mẫu ${a.name}`, () => graph<{ id: string }>(cfg.token, "POST", `${act}/adcreatives`, { name: a.name.slice(0, 100), object_story_spec: JSON.stringify(messagesStorySpec(cfg.pageId!, a, media[i])) }, f))).id);
  done.creatives = creatives;
  const ads: string[] = []; done.ads = ads;
  for (const set of p.adset_ids) for (const [i, a] of p.ads.entries()) {
    ads.push((await step(`tạo quảng cáo ${a.name}`, () => graph<{ id: string }>(cfg.token, "POST", `${act}/ads`, { name: `${a.name} — nhóm ${set}`.slice(0, 200), adset_id: set, creative: JSON.stringify({ creative_id: creatives[i] }), status: "ACTIVE" }, f))).id);
  }
  for (const id of p.pause_ad_ids ?? []) await step(`tạm dừng quảng cáo lỗi ${id}`, () => graph(cfg.token, "POST", id, { status: "PAUSED" }, f));
  return { campaign_id: p.campaign_id, creatives, ads, paused: p.pause_ad_ids ?? [] };
}

/** Xóa quảng cáo đã tắt của chiến dịch (CEO yêu cầu). Chỉ xóa quảng cáo thuộc đúng chiến dịch và đang TẠM DỪNG; không đụng quảng cáo đang chạy. */
export async function metaDeletePausedAds(cfg: MetaAdsConfig, campaignId: string, ids: string[], f: Fetch = fetch) {
  if (!cfg.canWrite) throw new Error("Chưa có META_ADS_TOKEN quyền ads_management");
  if (![campaignId, ...ids].every((x) => /^\d{5,}$/.test(x)) || !ids.length || ids.length > 10) throw new Error("Mã không hợp lệ");
  const deleted: string[] = [];
  for (const id of ids) {
    const a = await graph<{ campaign_id?: string; configured_status?: string }>(cfg.token, "GET", id, { fields: "campaign_id,configured_status" }, f);
    if (a.campaign_id !== campaignId) throw new Error(`Quảng cáo ${id} không thuộc chiến dịch ${campaignId}`);
    if (a.configured_status !== "PAUSED") throw new Error(`Quảng cáo ${id} chưa tạm dừng (${a.configured_status}) — không xóa`);
    await graph(cfg.token, "POST", id, { status: "DELETED" }, f);
    deleted.push(id);
  }
  return deleted;
}

/** Bỏ dấu, chữ thường, bỏ tiền tố/hậu tố hành chính → so khớp tên tỉnh Meta với tên CEO đưa. */
export function normProvince(x: string) {
  return x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase()
    .replace(/\b(province|city|tinh|thanh pho|tp\.?)\b/g, "").replace(/[^a-z]/g, "");
}

/** Tìm mã vùng (region) Việt Nam trên Meta cho từng tên tỉnh; chỉ nhận tên khớp đúng sau khi chuẩn hóa. */
export async function metaFindRegions(cfg: MetaAdsConfig, names: string[], f: Fetch = fetch) {
  const found: { name: string; key: string; meta_name: string }[] = []; const missing: string[] = [];
  for (const name of names) {
    const r = await graph<{ data?: { key: string; name: string; type: string; country_code?: string }[] }>(cfg.token, "GET", "search",
      { type: "adgeolocation", location_types: JSON.stringify(["region"]), country_code: "VN", q: name, limit: "25" }, f);
    const hit = (r.data ?? []).find((d) => d.type === "region" && (d.country_code ?? "VN") === "VN" && normProvince(d.name) === normProvince(name));
    if (hit) found.push({ name, key: String(hit.key), meta_name: hit.name }); else missing.push(name);
  }
  return { found, missing };
}

/** Đổi khu vực của nhóm quảng cáo sang danh sách tỉnh; giữ nguyên mọi phần đối tượng khác (tệp khách, tuổi, loại trừ, vị trí hiển thị). */
export async function metaSetAdsetRegions(cfg: MetaAdsConfig, adsetId: string, regionKeys: string[], f: Fetch = fetch) {
  if (!cfg.canWrite) throw new Error("Chưa có META_ADS_TOKEN quyền ads_management");
  if (!/^\d{5,}$/.test(adsetId) || !regionKeys.length || regionKeys.length > 20) throw new Error("Tham số khu vực không hợp lệ");
  const cur = await graph<{ targeting?: Record<string, unknown> }>(cfg.token, "GET", adsetId, { fields: "targeting" }, f);
  if (!cur.targeting) throw new Error(`Không đọc được đối tượng của nhóm ${adsetId}`);
  const before = cur.targeting.geo_locations ?? null;
  const targeting = { ...cur.targeting, geo_locations: { regions: regionKeys.map((key) => ({ key })), location_types: ["home", "recent"] } };
  await graph(cfg.token, "POST", adsetId, { targeting: JSON.stringify(targeting) }, f);
  return { adset: adsetId, before, after: targeting.geo_locations };
}

/** Đăng video kèm bài viết lên trang Kavix Việt Nam (bài thường, không phải quảng cáo). CEO yêu cầu 11/12/2026 15:59. */
export async function metaPagePostVideo(cfg: MetaAdsConfig, bytes: Buffer, title: string, description: string, f: Fetch = fetch): Promise<{ id: string; url: string }> {
  if (!cfg.pageId) throw new Error("Chưa có mã trang Facebook");
  const pageToken = await metaPageToken(cfg, f);
  const form = new FormData();
  form.append("title", title.slice(0, 100));
  form.append("description", description.slice(0, 5000));
  form.append("published", "true");
  form.append("source", new Blob([new Uint8Array(bytes)], { type: "video/mp4" }), "video.mp4");
  const res = await f(`https://graph-video.facebook.com/${META_VERSION}/${cfg.pageId}/videos`, { method: "POST", headers: { Authorization: `Bearer ${pageToken}` }, body: form, signal: AbortSignal.timeout(180_000) });
  const j = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string; error_user_msg?: string } };
  if (!res.ok || j.error || !j.id) throw new Error(`Meta API ${res.status}: ${j.error?.error_user_msg ?? j.error?.message ?? "không trả mã video"}`);
  return { id: j.id, url: `https://www.facebook.com/${cfg.pageId}/videos/${j.id}` };
}
export const fetchAdMedia = (url: string, max = 60_000_000) => defaultFetchMedia(url, max);
