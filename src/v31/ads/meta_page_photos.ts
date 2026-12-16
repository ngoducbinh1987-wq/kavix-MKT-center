/** Đăng bài nhiều ảnh lên trang Kavix Việt Nam và xóa một bài cũ được chỉ định (CEO 15/12/2026 07:05).
 *  Chỉ chạy theo lệnh CEO ghi trong `meta_messages_plan.page_post_photos`, mỗi lệnh một lần, tôn trọng nút dừng khẩn cấp mạng xã hội.
 *  Ảnh lấy theo URL công khai (thư viện ảnh kavix.vn); Meta tự tải ảnh về, KMC không lưu ảnh. */
import { META_VERSION, metaPageToken, type MetaAdsConfig } from "./meta";

type Fetch = typeof fetch;

export interface PagePhotoPostOrder {
  text: string;
  photo_urls: string[];
  by: string;
  /** Bài cũ cần xóa sau khi bài mới đăng xong: một đoạn duy nhất trong permalink (vd. "pfbid0…"). */
  delete_permalink?: string;
  /** Bắt buộc khi xóa: đầu nội dung bài cũ phải khớp đúng đoạn này, không khớp thì không xóa. */
  delete_expect?: string;
  photo_ids?: string[];
  post_id?: string;
  url?: string;
  deleted_post_id?: string;
  delete_error?: string;
  error?: string;
  at?: string;
}

const MAX_PHOTOS = 10;
const norm = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

async function call<T>(token: string, method: "GET" | "POST" | "DELETE", path: string, params: Record<string, string>, f: Fetch): Promise<T> {
  const url = new URL(`https://graph.facebook.com/${META_VERSION}/${path}`);
  const init: RequestInit = { method, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) };
  if (method === "POST") init.body = new URLSearchParams(params);
  else for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await f(url, init);
  const j = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; error_user_msg?: string } };
  if (!res.ok || j.error) throw new Error(`Meta API ${res.status}: ${j.error?.error_user_msg ?? j.error?.message ?? "lỗi không rõ"}`);
  return j;
}

export function validatePhotoOrder(o: PagePhotoPostOrder): string | null {
  if (!norm(o.text ?? "")) return "Thiếu nội dung bài";
  if (!Array.isArray(o.photo_urls) || !o.photo_urls.length) return "Thiếu ảnh";
  if (o.photo_urls.length > MAX_PHOTOS) return `Tối đa ${MAX_PHOTOS} ảnh`;
  if (o.photo_urls.some((u) => !/^https:\/\/kavix\.vn\/wp-content\/uploads\//.test(u))) return "Ảnh phải nằm trong thư viện ảnh kavix.vn";
  if (o.delete_permalink && (!o.delete_expect || norm(o.delete_expect).length < 20)) return "Xóa bài cũ cần đoạn nội dung đối chiếu (ít nhất 20 ký tự)";
  return null;
}

/** Tải từng ảnh lên trang ở chế độ chưa đăng, rồi tạo một bài gồm tất cả ảnh. */
export async function metaPagePostPhotos(cfg: MetaAdsConfig, text: string, photoUrls: string[], f: Fetch = fetch): Promise<{ photo_ids: string[]; post_id: string; url: string }> {
  if (!cfg.pageId) throw new Error("Chưa có mã trang Facebook");
  const token = await metaPageToken(cfg, f);
  const ids: string[] = [];
  for (const u of photoUrls) {
    const r = await call<{ id?: string }>(token, "POST", `${cfg.pageId}/photos`, { url: u, published: "false" }, f);
    if (!r.id) throw new Error(`Meta không trả mã ảnh cho ${u}`);
    ids.push(r.id);
  }
  const params: Record<string, string> = { message: text };
  ids.forEach((id, i) => { params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id }); });
  const p = await call<{ id?: string }>(token, "POST", `${cfg.pageId}/feed`, params, f);
  if (!p.id) throw new Error("Meta nhận bài nhưng không trả mã bài");
  const link = await call<{ permalink_url?: string }>(token, "GET", p.id, { fields: "permalink_url" }, f).catch(() => ({ permalink_url: undefined }));
  return { photo_ids: ids, post_id: p.id, url: link.permalink_url ?? `https://www.facebook.com/${p.id}` };
}

/** Xóa đúng một bài của trang: tìm theo permalink, đối chiếu đầu nội dung; không khớp thì không xóa. Không bao giờ xóa bài vừa đăng. */
export async function metaDeletePagePost(cfg: MetaAdsConfig, permalinkPart: string, expect: string, keepPostId: string, f: Fetch = fetch): Promise<string> {
  if (!cfg.pageId) throw new Error("Chưa có mã trang Facebook");
  const token = await metaPageToken(cfg, f);
  const r = await call<{ data?: { id: string; message?: string; permalink_url?: string }[] }>(token, "GET", `${cfg.pageId}/published_posts`, { fields: "id,message,permalink_url", limit: "50" }, f);
  const hits = (r.data ?? []).filter((p) => (p.permalink_url ?? "").includes(permalinkPart));
  if (hits.length !== 1) throw new Error(`Tìm thấy ${hits.length} bài khớp permalink, cần đúng 1 — không xóa`);
  const old = hits[0];
  if (old.id === keepPostId) throw new Error("Bài khớp là bài vừa đăng — không xóa");
  if (!norm(old.message ?? "").startsWith(norm(expect))) throw new Error("Nội dung bài cũ không khớp đoạn đối chiếu — không xóa");
  const d = await call<{ success?: boolean }>(token, "DELETE", old.id, {}, f);
  if (!d.success) throw new Error("Meta không xác nhận đã xóa bài");
  return old.id;
}
