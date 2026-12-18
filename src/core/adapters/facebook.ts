/** Đăng bài lên MỘT Fanpage (Kavix Việt Nam) qua Graph API. Không nhắn tin, không trả lời bình luận, không quảng cáo.
 *  Mã truy cập chỉ nằm ở biến môi trường máy chủ FB_ACCESS_TOKEN (mã người dùng hệ thống của Meta Business), đi trong header, không vào URL/nhật ký.
 *  Chống đăng trùng: trước MỖI lần đăng đều tìm bài cùng nội dung trên trang; đã có thì nhận lại bài đó, không đăng lần hai. */
import { UnknownOutcomeError } from "./wordpress";

export const FB_GRAPH = "https://graph.facebook.com/v24.0";
/** Trang CEO cấp quyền 08/12/2026: "Kavix Việt Nam". Đổi trang phải sửa mã, không đổi được bằng nội dung AI hay cấu hình trong giao diện. */
export const KAVIX_PAGE_ID = "1181988001674929";

export interface FbConfig { token: string; pageId: string }

export function fbConfigFromEnv(env: Record<string, string | undefined> = process.env): FbConfig | null {
  const token = (env.FB_ACCESS_TOKEN ?? "").trim();
  return token ? { token, pageId: KAVIX_PAGE_ID } : null;
}

type GraphError = { message?: string; code?: number; is_transient?: boolean };
async function graph<T>(token: string, path: string, params: Record<string, string>, method: "GET" | "POST" = "GET"): Promise<T> {
  const url = new URL(`${FB_GRAPH}/${path}`);
  if (method === "GET") for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}` }, body: method === "POST" ? new URLSearchParams(params) : undefined, signal: AbortSignal.timeout(25_000) });
  } catch (e) {
    throw method === "POST" ? new UnknownOutcomeError(`Facebook không trả lời: ${e instanceof Error ? e.message : e}`) : new Error(`Facebook không trả lời: ${e instanceof Error ? e.message : e}`);
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: GraphError }) | null;
  if (res.ok && body && !body.error) return body;
  const msg = `Facebook ${res.status}${body?.error?.code ? ` (mã ${body.error.code})` : ""}: ${body?.error?.message ?? "lỗi không rõ"}`;
  // POST: lỗi tạm thời hoặc phản hồi không đọc được → có thể đã đăng → phải tra lại trước khi thử tiếp.
  if (method === "POST" && (res.ok || res.status >= 500 || body?.error?.is_transient)) throw new UnknownOutcomeError(msg);
  throw new Error(msg);
}

/** Mã của riêng trang (đăng bài phải dùng mã này). */
async function page(cfg: FbConfig): Promise<{ name: string; token: string }> {
  const r = await graph<{ id: string; name: string; access_token?: string }>(cfg.token, cfg.pageId, { fields: "id,name,access_token" });
  if (!r.access_token) throw new Error(`Mã truy cập không có quyền trên trang ${r.name}`);
  return { name: r.name, token: r.access_token };
}

const norm = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

export async function findPost(cfg: FbConfig, pageToken: string, message: string): Promise<{ id: string; link: string } | null> {
  const r = await graph<{ data?: { id: string; message?: string; permalink_url?: string }[] }>(pageToken, `${cfg.pageId}/published_posts`, { fields: "id,message,permalink_url", limit: "50" });
  const p = (r.data ?? []).find((x) => x.message && norm(x.message) === norm(message));
  return p ? { id: p.id, link: p.permalink_url ?? `https://www.facebook.com/${p.id}` } : null;
}

export async function publishPost(cfg: FbConfig, a: { message: string; link?: string | null }): Promise<{ id: string; link: string; reconciled: boolean }> {
  const pg = await page(cfg);
  const old = await findPost(cfg, pg.token, a.message);
  if (old) return { ...old, reconciled: true };
  const r = await graph<{ id?: string }>(pg.token, `${cfg.pageId}/feed`, { message: a.message, ...(a.link ? { link: a.link } : {}) }, "POST");
  if (!r.id) throw new UnknownOutcomeError("Facebook nhận bài nhưng không trả mã bài");
  return { id: r.id, link: `https://www.facebook.com/${r.id}`, reconciled: false };
}

/** Bài ảnh (CEO 16/12/2026): tải ảnh đã chỉnh lên trang kèm lời bài (có đường dẫn trong lời). Tra bài trùng trước khi đăng. */
export async function publishPhotoPost(cfg: FbConfig, a: { message: string; jpeg: Buffer }): Promise<{ id: string; link: string; reconciled: boolean }> {
  const pg = await page(cfg);
  const old = await findPost(cfg, pg.token, a.message);
  if (old) return { ...old, reconciled: true };
  const form = new FormData();
  form.append("message", a.message);
  form.append("published", "true");
  form.append("source", new Blob([new Uint8Array(a.jpeg)], { type: "image/jpeg" }), "kavix.jpg");
  let res: Response;
  try {
    res = await fetch(`${FB_GRAPH}/${cfg.pageId}/photos`, { method: "POST", headers: { Authorization: `Bearer ${pg.token}` }, body: form, signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new UnknownOutcomeError(`Facebook không trả lời: ${e instanceof Error ? e.message : e}`);
  }
  const body = (await res.json().catch(() => null)) as { id?: string; post_id?: string; error?: GraphError } | null;
  if (!res.ok || !body || body.error) {
    const msg = `Facebook ${res.status}${body?.error?.code ? ` (mã ${body.error.code})` : ""}: ${body?.error?.message ?? "lỗi không rõ"}`;
    if (res.ok || res.status >= 500 || body?.error?.is_transient) throw new UnknownOutcomeError(msg);
    throw new Error(msg);
  }
  const id = body.post_id ?? body.id;
  if (!id) throw new UnknownOutcomeError("Facebook nhận ảnh nhưng không trả mã bài");
  return { id, link: `https://www.facebook.com/${id}`, reconciled: false };
}

/** Kiểm tra quyền, không đăng gì. */
export async function testPage(cfg: FbConfig): Promise<{ ok: boolean; detail: string }> {
  const pg = await page(cfg);
  const r = await graph<{ data?: { permission: string; status: string }[] }>(cfg.token, "me/permissions", {});
  const has = (p: string) => (r.data ?? []).some((x) => x.permission === p && x.status === "granted");
  return has("pages_manage_posts") ? { ok: true, detail: `Đăng được lên trang ${pg.name}` } : { ok: false, detail: `Thấy trang ${pg.name} nhưng mã thiếu quyền pages_manage_posts` };
}

/* ---------- Số liệu từng bài trên trang (CEO 14/12/2026: học từ số liệu từng bài). Chỉ đọc. ---------- */
export interface PagePostStats { id: string; message: string; created_time: string; permalink: string; media: string; metrics: Record<string, number> }

/** Chỉ số bài đăng còn dùng được sau đợt Meta bỏ "impressions" (15/11/2025, 06/2026): lượt xem và người xem nội dung, lượt bấm. */
export const FB_POST_METRICS = ["post_media_view", "post_total_media_view_unique", "post_clicks"] as const;
/** Chỉ số video (video_insights, theo video id): lượt xem, xem ≥ 10 s, xem hết, thời gian xem trung bình (ms). Meta bỏ chỉ số nào thì bỏ qua (không ghi 0). */
export const FB_VIDEO_METRICS = ["total_video_views", "total_video_10s_views", "total_video_complete_views", "total_video_avg_time_watched"] as const;

/** Bài đã đăng trên trang trong `days` ngày + số cộng dồn đến hiện tại. Chỉ số nào Meta không trả thì bỏ qua (không ghi 0). */
export async function pagePostsWithStats(cfg: FbConfig, days: number): Promise<PagePostStats[]> {
  const pg = await page(cfg);
  const since = Math.floor(Date.now() / 1000) - days * 86_400;
  type Raw = { id: string; message?: string; created_time: string; permalink_url?: string; attachments?: { data?: { media_type?: string; type?: string; target?: { id?: string } }[] };
    shares?: { count?: number }; comments?: { summary?: { total_count?: number } }; reactions?: { summary?: { total_count?: number } } };
  const posts: Raw[] = [];
  let after: string | undefined;
  for (let i = 0; i < 10; i++) {
    const r = await graph<{ data?: Raw[]; paging?: { cursors?: { after?: string }; next?: string } }>(pg.token, `${cfg.pageId}/published_posts`, {
      fields: "id,message,created_time,permalink_url,attachments{media_type,type,target{id}},shares,comments.summary(true).limit(0),reactions.summary(true).limit(0)",
      since: String(since), limit: "50", ...(after ? { after } : {}) });
    posts.push(...(r.data ?? []));
    after = r.paging?.next ? r.paging?.cursors?.after : undefined;
    if (!after) break;
  }
  const out: PagePostStats[] = [];
  for (const p of posts) {
    const metrics: Record<string, number> = {
      fb_reactions: p.reactions?.summary?.total_count ?? 0, fb_comments: p.comments?.summary?.total_count ?? 0, fb_shares: p.shares?.count ?? 0 };
    const read = async (names: readonly string[]) => {
      const r = await graph<{ data?: { name: string; values?: { value: unknown }[] }[] }>(pg.token, `${p.id}/insights`, { metric: names.join(","), period: "lifetime" });
      for (const d of r.data ?? []) { const v = d.values?.[0]?.value; if (typeof v === "number") metrics[`fb_${d.name}`] = v; }
    };
    // Gọi cả nhóm; Meta từ chối cả lượt nếu có một chỉ số đã bỏ → thử từng chỉ số.
    try { await read(FB_POST_METRICS); } catch { for (const m of FB_POST_METRICS) await read([m]).catch(() => undefined); }
    const a = p.attachments?.data?.[0];
    const vid = /video/.test(String(a?.media_type ?? a?.type ?? "")) ? a?.target?.id : undefined;
    if (vid && /^\d+$/.test(vid)) {
      const readV = async (names: readonly string[]) => {
        const r = await graph<{ data?: { name: string; values?: { value: unknown }[] }[] }>(pg.token, `${vid}/video_insights`, { metric: names.join(","), period: "lifetime" });
        for (const d of r.data ?? []) { const v = d.values?.[0]?.value; if (typeof v === "number") metrics[`fb_${d.name}`] = v; }
      };
      try { await readV(FB_VIDEO_METRICS); } catch { for (const m of FB_VIDEO_METRICS) await readV([m]).catch(() => undefined); }
    }
    out.push({ id: p.id, message: p.message ?? "", created_time: p.created_time, permalink: p.permalink_url ?? `https://www.facebook.com/${p.id}`, media: String(a?.media_type ?? a?.type ?? "status").toLowerCase(), metrics });
  }
  return out;
}
