/** WordPress REST adapter (T20). Writes go to STAGING only unless WP_ALLOW_PRODUCTION=yes AND the approval scope says production.
 *  Draft target (wpDraftConfig): staging when configured; otherwise, with WP_DRAFTS_ON_PRODUCTION=yes, kavix.vn itself in
 *  DRAFT-ONLY mode (adapter refuses any non-draft status; the WordPress user should be a Contributor, who cannot publish).
 *  Idempotency: deterministic slug per content item; before any create (and before every retry) we look the slug up first,
 *  so a timeout after WordPress accepted the post never creates a duplicate (U07). */

import type { LibImage } from "@/web/images";

export interface WpConfig {
  baseUrl: string;      // e.g. https://staging.kavix.vn
  user: string;
  appPassword: string;  // WordPress Application Password (server env only)
  environment: "staging" | "production";
  draftOnly?: boolean;  // production used only for drafts: never publish, never touch a non-draft post
}

export class UnknownOutcomeError extends Error {}

/** production needs allowProduction (see control.wpLiveAllowed); without it, WP_ALLOW_PRODUCTION=yes is required. */
export function wpConfigFromEnv(env: "staging" | "production", allowProduction?: boolean): WpConfig | null {
  const p = env === "staging" ? "WP_STAGING" : "WP_PRODUCTION";
  const baseUrl = process.env[`${p}_URL`];
  const user = process.env[`${p}_USER`];
  const appPassword = process.env[`${p}_APP_PASSWORD`];
  if (!baseUrl || !user || !appPassword) return null;
  if (env === "production" && !(allowProduction ?? process.env.WP_ALLOW_PRODUCTION === "yes")) return null;
  return { baseUrl: baseUrl.replace(/\/+$/, ""), user, appPassword, environment: env };
}

/** Where approved content goes as a DRAFT (never published by the system). */
export function wpDraftConfig(env: Record<string, string | undefined> = process.env): WpConfig | null {
  const staging = wpConfigFromEnv("staging");
  if (staging) return staging;
  if (env.WP_DRAFTS_ON_PRODUCTION !== "yes") return null;
  const baseUrl = env.WP_PRODUCTION_URL;
  const user = env.WP_PRODUCTION_USER;
  const appPassword = env.WP_PRODUCTION_APP_PASSWORD;
  if (!baseUrl || !user || !appPassword) return null;
  return { baseUrl: baseUrl.replace(/\/+$/, ""), user, appPassword, environment: "production", draftOnly: true };
}

function auth(cfg: WpConfig) {
  return "Basic " + Buffer.from(`${cfg.user}:${cfg.appPassword}`).toString("base64");
}

async function call(cfg: WpConfig, path: string, init: RequestInit & { timeoutMs?: number } = {}) {
  const res = await fetch(cfg.baseUrl + "/wp-json" + path, {
    ...init,
    headers: { authorization: auth(cfg), "content-type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(init.timeoutMs ?? 20000),
  });
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, json };
}

export async function findPostBySlug(cfg: WpConfig, slug: string): Promise<{ id: number; link: string; status: string; author?: number } | null> {
  const r = await call(cfg, `/wp/v2/posts?slug=${encodeURIComponent(slug)}&status=publish,draft,pending,future,private&context=edit&_fields=id,link,status,author`);
  if (r.status !== 200 || !Array.isArray(r.json)) throw new Error(`WP lookup HTTP ${r.status}`);
  const p = (r.json as { id: number; link: string; status: string; author?: number }[])[0];
  return p ?? null;
}

/** kavix.vn menu "Tin tức" (CEO 07/12/2026): every system article goes into one of its two sub-categories. */
export const WP_CATEGORY = { chuyen_nganh: "tin-chuyen-nganh", noi_bo: "tin-noi-bo-kavix" } as const;
export function wpCategoryFor(contentType: string | null | undefined): string {
  return contentType === "internal_news" ? WP_CATEGORY.noi_bo : WP_CATEGORY.chuyen_nganh;
}

/** Category slugs → ids (existing categories only; a missing one is skipped, never created). */
export async function categoryIds(cfg: WpConfig, slugs: string[]): Promise<number[]> {
  if (!slugs.length) return [];
  let r: Awaited<ReturnType<typeof call>>;
  try { r = await call(cfg, `/wp/v2/categories?slug=${slugs.map(encodeURIComponent).join(",")}&_fields=id,slug&per_page=20`, { timeoutMs: 8000 }); }
  catch { return []; } // a category is nice to have; never block publishing on it
  if (r.status !== 200 || !Array.isArray(r.json)) return [];
  return (r.json as { id: number }[]).map((x) => x.id);
}

export async function upsertPost(cfg: WpConfig, a: { slug: string; title: string; html: string; status: "draft" | "publish"; excerpt?: string; categories?: string[];
  /** WP post ids of OTHER articles of the system (never overwrite) and of this article (may be updated when live) */ takenIds?: string[]; ownIds?: string[] }) {
  if (cfg.draftOnly && a.status !== "draft") throw new Error("Chế độ chỉ-bản-nháp: không được đăng bài lên kavix.vn");
  const cats = await categoryIds(cfg, a.categories ?? []);
  const catBody = cats.length ? { categories: cats } : {};
  const existing = await findPostBySlug(cfg, a.slug);
  if (existing && cfg.draftOnly && !["draft", "pending"].includes(existing.status)) {
    throw new Error(`Đường dẫn "${a.slug}" đã có bài ${existing.status} trên web — đổi slug trước khi tạo nháp`);
  }
  if (existing && a.takenIds?.includes(String(existing.id))) throw new Error(`Đường dẫn "${a.slug}" đang thuộc bài khác của hệ thống — đổi slug`);
  const own = !!existing && !!a.ownIds?.includes(String(existing.id));
  if (existing && a.status === "publish" && existing.status === "publish" && !own) {
    // Either our own create that timed out (same title, our user), or somebody else's article: never report theirs as ours.
    const me = (await call(cfg, "/wp/v2/users/me?_fields=id")).json as { id?: number } | null;
    if (!me?.id || existing.author !== me.id) throw new Error(`Đường dẫn "${a.slug}" đã có bài do người khác tạo trên web — đổi slug, không ghi đè`);
    return { id: existing.id, link: existing.link, status: existing.status, reconciled: true };
  }
  if (existing && (["draft", "pending"].includes(existing.status) || (own && a.status === "publish" && existing.status === "publish"))) {
    // A newer approved version replaces the old draft text (a retry simply writes the same text again); when the approval
    // says publish, the same post goes live — no second copy. 403/404 = not our draft.
    const body: Record<string, unknown> = { title: a.title, content: a.html, excerpt: a.excerpt ?? "", ...catBody };
    if (a.status === "publish") body.status = "publish";
    const r = await call(cfg, `/wp/v2/posts/${existing.id}`, { method: "POST", body: JSON.stringify(body), timeoutMs: 25000 });
    if (r.status >= 500 || r.status === 429) throw new UnknownOutcomeError(`WP HTTP ${r.status}`);
    if (r.status !== 200) throw new Error(`Đã có bản nháp "${a.slug}" trên web nhưng không cập nhật được (HTTP ${r.status}) — đổi slug hoặc xóa bản nháp cũ`);
    const j = (r.json ?? {}) as { status?: string; link?: string };
    return { id: existing.id, link: j.link ?? existing.link, status: j.status ?? (a.status === "publish" ? "publish" : existing.status), reconciled: true };
  }
  if (existing) return { id: existing.id, link: existing.link, status: existing.status, reconciled: true };
  try {
    const r = await call(cfg, "/wp/v2/posts", {
      method: "POST",
      body: JSON.stringify({ slug: a.slug, title: a.title, content: a.html, status: a.status, excerpt: a.excerpt ?? "", ...catBody }),
      timeoutMs: 25000,
    });
    if (r.status === 201 || r.status === 200) {
      const j = r.json as { id: number; link: string; status: string };
      return { id: j.id, link: j.link, status: j.status, reconciled: false };
    }
    if (r.status >= 500 || r.status === 429) throw new UnknownOutcomeError(`WP HTTP ${r.status}`);
    throw new Error(`WP từ chối: HTTP ${r.status}`);
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError" || e instanceof UnknownOutcomeError || /fetch failed|ECONNRESET/.test(e.message))) {
      throw new UnknownOutcomeError(e.message);
    }
    throw e;
  }
}

/** Ảnh đại diện bài (CEO 16/12/2026 23:47: tài khoản kmc-ai là Author, được tải ảnh). Tên tệp chứa mã băm → tải lại không tạo bản trùng.
    Chỉ đặt ảnh khi bài CHƯA có ảnh đại diện (không ghi đè ảnh người chọn); chế độ chỉ-nháp chỉ đụng bài nháp. */
export async function ensureFeaturedImage(cfg: WpConfig, postId: number, img: { jpeg: Buffer; sha256: string; alt: string }): Promise<{ media_id: number; set: boolean; reason?: string }> {
  const post = await call(cfg, `/wp/v2/posts/${postId}?context=edit&_fields=id,status,featured_media`);
  if (post.status !== 200) throw new Error(`WP không đọc được bài ${postId} (HTTP ${post.status})`);
  const pj = post.json as { status: string; featured_media?: number };
  if ((pj.featured_media ?? 0) > 0) return { media_id: pj.featured_media!, set: false, reason: "bài đã có ảnh đại diện" };
  if (cfg.draftOnly && !["draft", "pending"].includes(pj.status)) return { media_id: 0, set: false, reason: `bài đang ${pj.status} (chế độ chỉ-nháp)` };
  const name = `kmc-${img.sha256.slice(0, 16)}`;
  const found = await call(cfg, `/wp/v2/media?search=${encodeURIComponent(name)}&per_page=5&_fields=id,slug,source_url`);
  let mediaId = Array.isArray(found.json) ? ((found.json as { id: number; slug: string }[]).find((m) => m.slug.startsWith(name))?.id ?? 0) : 0;
  if (!mediaId) {
    const res = await fetch(`${cfg.baseUrl}/wp-json/wp/v2/media`, {
      method: "POST", body: new Uint8Array(img.jpeg), signal: AbortSignal.timeout(60_000),
      headers: { authorization: auth(cfg), "content-type": "image/jpeg", "content-disposition": `attachment; filename="${name}.jpg"` },
    });
    const j = await res.json().catch(() => ({})) as { id?: number };
    if (res.status >= 500 || res.status === 429) throw new UnknownOutcomeError(`WP media HTTP ${res.status}`);
    if (res.status !== 201 || !j.id) throw new Error(`WP từ chối tải ảnh: HTTP ${res.status}`);
    mediaId = j.id;
    await call(cfg, `/wp/v2/media/${mediaId}`, { method: "POST", body: JSON.stringify({ alt_text: img.alt.slice(0, 200) }) });
  }
  const up = await call(cfg, `/wp/v2/posts/${postId}`, { method: "POST", body: JSON.stringify({ featured_media: mediaId }) });
  if (up.status !== 200) throw new Error(`WP không đặt được ảnh đại diện (HTTP ${up.status})`);
  return { media_id: mediaId, set: true };
}

/** Thư viện ảnh của site (≤ 300 ảnh mới nhất) + id các bài viết, để chọn ảnh thật cho bài (src/web/images.ts). Đọc công khai qua REST. */
export async function libraryImages(cfg: WpConfig): Promise<{ images: LibImage[]; postIds: Set<number> }> {
  const images: LibImage[] = [];
  for (let page = 1; page <= 3; page++) {
    const r = await call(cfg, `/wp/v2/media?media_type=image&per_page=100&page=${page}&_fields=id,date,alt_text,source_url,media_details,post`, { timeoutMs: 10_000 });
    if (r.status !== 200 || !Array.isArray(r.json)) break;
    const rows = r.json as { id: number; date: string; alt_text?: string; source_url: string; post?: number | null; media_details?: { width?: number; height?: number; sizes?: Record<string, { source_url: string; width: number; height: number }> } }[];
    for (const m of rows) {
      const big = m.media_details?.sizes?.large;
      images.push({ id: m.id, date: m.date, alt: m.alt_text ?? "", parent: m.post ?? 0, url: big?.source_url ?? m.source_url,
        width: big?.width ?? m.media_details?.width ?? 0, height: big?.height ?? m.media_details?.height ?? 0 });
    }
    if (rows.length < 100) break;
  }
  const p = await call(cfg, "/wp/v2/posts?per_page=100&_fields=id", { timeoutMs: 10_000 });
  const postIds = new Set(Array.isArray(p.json) ? (p.json as { id: number }[]).map((x) => x.id) : []);
  return { images, postIds };
}

/** Cập nhật nội dung bài đã lưu (chèn ảnh minh họa). */
export async function updatePostContent(cfg: WpConfig, postId: number, html: string): Promise<void> {
  const up = await call(cfg, `/wp/v2/posts/${postId}`, { method: "POST", body: JSON.stringify({ content: html }) });
  if (up.status !== 200) throw new Error(`WP không cập nhật được nội dung bài ${postId} (HTTP ${up.status})`);
}

/** Đặt ảnh có sẵn trong thư viện làm ảnh đại diện — chỉ khi bài CHƯA có (không ghi đè ảnh người chọn); chỉ-nháp chỉ đụng bài nháp. */
export async function setFeaturedMediaIfEmpty(cfg: WpConfig, postId: number, mediaId: number): Promise<{ media_id: number; set: boolean; reason?: string }> {
  const post = await call(cfg, `/wp/v2/posts/${postId}?context=edit&_fields=id,status,featured_media`);
  if (post.status !== 200) throw new Error(`WP không đọc được bài ${postId} (HTTP ${post.status})`);
  const pj = post.json as { status: string; featured_media?: number };
  if ((pj.featured_media ?? 0) > 0) return { media_id: pj.featured_media!, set: false, reason: "bài đã có ảnh đại diện" };
  if (cfg.draftOnly && !["draft", "pending"].includes(pj.status)) return { media_id: 0, set: false, reason: `bài đang ${pj.status} (chế độ chỉ-nháp)` };
  const up = await call(cfg, `/wp/v2/posts/${postId}`, { method: "POST", body: JSON.stringify({ featured_media: mediaId }) });
  if (up.status !== 200) throw new Error(`WP không đặt được ảnh đại diện (HTTP ${up.status})`);
  return { media_id: mediaId, set: true };
}

export async function testConnection(cfg: WpConfig) {
  const r = await call(cfg, "/wp/v2/users/me?context=edit&_fields=id,roles,capabilities");
  if (r.status !== 200) return { ok: false, detail: `HTTP ${r.status}` };
  const j = r.json as { roles?: string[]; capabilities?: Record<string, boolean> };
  return { ok: true, detail: `roles=${(j.roles ?? []).join(",")}; publish_posts=${!!j.capabilities?.publish_posts}` };
}

/** Public, read-only snapshot of the site for A01's expert answers (no auth, nothing written).
 *  Pages, latest posts, categories with post counts, WooCommerce/CPT products if exposed. Each part is optional. */
export interface SiteSnapshot { url: string; note: string; pages: string[]; posts: { title: string; date: string; categories: string[] }[]; categories: { name: string; count: number }[]; products: string[] | null; post_total: number | null }
export async function siteSnapshot(baseUrl: string): Promise<SiteSnapshot> {
  const base = baseUrl.replace(/\/+$/, "");
  const get = async <T>(path: string): Promise<{ body: T; total: number | null } | null> => {
    const r = await fetch(`${base}/wp-json/wp/v2/${path}`, { signal: AbortSignal.timeout(12_000), headers: { Accept: "application/json" } }).catch(() => null);
    if (!r || !r.ok) return null;
    const body = (await r.json().catch(() => null)) as T | null;
    return body === null ? null : { body, total: Number(r.headers.get("x-wp-total")) || null };
  };
  const strip = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&#8211;/g, "–").replace(/&amp;/g, "&").trim();
  const [pages, posts, cats, products] = await Promise.all([
    get<{ title: { rendered: string } }[]>("pages?per_page=100&_fields=title"),
    get<{ title: { rendered: string }; date: string; categories: number[] }[]>("posts?per_page=20&_fields=title,date,categories"),
    get<{ id: number; name: string; count: number }[]>("categories?per_page=100&_fields=id,name,count"),
    get<{ title: { rendered: string } }[]>("product?per_page=100&_fields=title"),
  ]);
  const catName = new Map((cats?.body ?? []).map((c) => [c.id, strip(c.name)]));
  const hasProducts = !!products?.body.length;
  return {
    url: base,
    note: hasProducts ? "Sản phẩm có kiểu nội dung riêng (products)." : "Website không dùng kiểu nội dung 'sản phẩm' riêng: trang sản phẩm là các Trang (pages) — xem danh sách pages. Không kết luận 'không có sản phẩm'.",
    pages: (pages?.body ?? []).map((p) => strip(p.title.rendered)).filter(Boolean).slice(0, 60),
    posts: (posts?.body ?? []).map((p) => ({ title: strip(p.title.rendered), date: p.date.slice(0, 10), categories: p.categories.map((id) => catName.get(id) ?? String(id)) })),
    categories: (cats?.body ?? []).filter((c) => c.count > 0).map((c) => ({ name: strip(c.name), count: c.count })),
    // No WooCommerce-style product type (or empty) → products live as Pages; say so instead of reporting "0 products".
    products: products && products.body.length ? products.body.map((p) => strip(p.title.rendered)).slice(0, 60) : null,
    post_total: posts?.total ?? null,
  };
}
