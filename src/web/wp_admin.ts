/* A01 quản trị web kavix.vn (CEO duyệt 18/12/2026: "Biên tập viên + SEO").
   Gọi plugin kavix-kmc-webhook ≥ 0.6.0 (namespace kmc/v1) + REST lõi WordPress bằng tài khoản kmc-ai (vai trò Editor,
   Application Password trên máy chủ — WP_PRODUCTION_URL/USER/APP_PASSWORD, không bao giờ vào repo/log).
   Không có hàm cài plugin, sửa giao diện, cài đặt, người dùng: vai trò Editor cũng không có quyền đó. */

export interface WpAdminConfig { baseUrl: string; user: string; appPassword: string }

export function wpAdminConfig(env: Record<string, string | undefined> = process.env): WpAdminConfig | null {
  const baseUrl = env.WP_PRODUCTION_URL, user = env.WP_PRODUCTION_USER, appPassword = env.WP_PRODUCTION_APP_PASSWORD;
  if (!baseUrl || !user || !appPassword) return null;
  return { baseUrl: baseUrl.replace(/\/+$/, ""), user, appPassword };
}

export class WpAdminError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

type Fetch = typeof fetch;

async function call<T>(cfg: WpAdminConfig, path: string, init: RequestInit = {}, f: Fetch = fetch): Promise<T> {
  const res = await f(`${cfg.baseUrl}/wp-json${path}`, {
    ...init,
    headers: { authorization: "Basic " + Buffer.from(`${cfg.user}:${cfg.appPassword}`).toString("base64"), "content-type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(25000),
  });
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* không phải JSON */ }
  if (!res.ok) {
    const j = (json ?? {}) as { code?: string; message?: string };
    if (res.status === 404 && j.code === "rest_no_route") throw new WpAdminError("kavix.vn chưa cài plugin kavix-kmc-webhook 0.6.0 (thiếu API kmc/v1)", 404, j.code);
    throw new WpAdminError(`WordPress HTTP ${res.status}: ${String(j.message ?? text).slice(0, 200)}`, res.status, j.code);
  }
  return json as T;
}

export interface SiteItem {
  id: number; type: "page" | "post"; slug: string; link: string; title: string; modified: string;
  seo: { title: string; description: string; focus_keyword: string; robots: string[]; canonical: string };
  words: number; h1_in_content: number; images: number; images_no_alt: number; internal_links: string[]; is_front: boolean;
}
export interface Redirect { id: string; from: string; to: string; code: number; created: string; by: string }
export interface Site { site: string; generated_at: string; plugin: string; items: SiteItem[]; redirects: Redirect[] }

export const fetchSite = (cfg: WpAdminConfig, f?: Fetch) => call<Site>(cfg, "/kmc/v1/site", {}, f);

export type SeoFields = Partial<Record<"title" | "description" | "focus_keyword", string>>;
export const setSeo = (cfg: WpAdminConfig, id: number, fields: SeoFields, f?: Fetch) =>
  call<{ id: number; before: SeoFields; after: SeoFields }>(cfg, `/kmc/v1/seo/${id}`, { method: "POST", body: JSON.stringify(fields) }, f);

export const addRedirect = (cfg: WpAdminConfig, from: string, to: string, f?: Fetch) =>
  call<{ redirect: Redirect; before: Redirect | null }>(cfg, "/kmc/v1/redirects", { method: "POST", body: JSON.stringify({ from, to }) }, f);
export const removeRedirect = (cfg: WpAdminConfig, id: string, f?: Fetch) =>
  call<{ deleted: Redirect }>(cfg, `/kmc/v1/redirects/${id}`, { method: "DELETE" }, f);

const route = (type: "page" | "post") => (type === "page" ? "pages" : "posts");
export const getRaw = (cfg: WpAdminConfig, type: "page" | "post", id: number, f?: Fetch) =>
  call<{ id: number; link: string; modified_gmt: string; content: { raw: string } }>(cfg, `/wp/v2/${route(type)}/${id}?context=edit&_fields=id,link,modified_gmt,content`, {}, f);
/** WordPress tự lưu bản sửa đổi (revision) mỗi lần cập nhật — lớp hoàn tác thứ hai ngoài sổ KMC. */
export const putRaw = (cfg: WpAdminConfig, type: "page" | "post", id: number, content: string, f?: Fetch) =>
  call<{ id: number; link: string; modified_gmt: string }>(cfg, `/wp/v2/${route(type)}/${id}?_fields=id,link,modified_gmt`, { method: "POST", body: JSON.stringify({ content }) }, f);
