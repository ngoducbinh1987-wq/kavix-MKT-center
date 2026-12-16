/* V4.3 P12: ảnh đại diện WordPress — không ghi đè ảnh người chọn, chỉ-nháp không đụng bài đã đăng, không tải trùng. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { ensureFeaturedImage } from "@/core/adapters/wordpress";

const cfg = { baseUrl: "https://wp.test", user: "u", appPassword: "p", environment: "production" as const, draftOnly: true };
const img = { jpeg: Buffer.from([0xff, 0xd8, 0xff]), sha256: "a".repeat(64), alt: "Ảnh" };
type Call = { url: string; method: string; body?: unknown; headers?: Record<string, string> };

function fakeWp(post: { status: string; featured_media: number }, media: { id: number; slug: string }[] = []) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ url, method, body: init.body, headers: init.headers as Record<string, string> });
    const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/wp/v2/posts/") && method === "GET") return json(200, { id: 7, ...post });
    if (url.includes("/wp/v2/media?search=")) return json(200, media);
    if (url.endsWith("/wp/v2/media") && method === "POST") return json(201, { id: 99 });
    if (url.includes("/wp/v2/media/") && method === "POST") return json(200, { id: 99 });
    if (url.includes("/wp/v2/posts/") && method === "POST") return json(200, { id: 7 });
    return json(404, {});
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe("ensureFeaturedImage", () => {
  it("bài nháp chưa có ảnh → tải ảnh (tên theo mã băm) + đặt ảnh đại diện", async () => {
    const calls = fakeWp({ status: "draft", featured_media: 0 });
    const r = await ensureFeaturedImage(cfg, 7, img);
    expect(r).toEqual({ media_id: 99, set: true });
    const up = calls.find((c) => c.url.endsWith("/wp/v2/media") && c.method === "POST")!;
    expect(up.headers?.["content-disposition"]).toContain(`kmc-${"a".repeat(16)}.jpg`);
    expect(calls.some((c) => c.url.endsWith("/wp/v2/posts/7") && c.method === "POST" && String(c.body).includes('"featured_media":99'))).toBe(true);
  });
  it("bài đã có ảnh đại diện → không đụng", async () => {
    const calls = fakeWp({ status: "draft", featured_media: 12 });
    expect(await ensureFeaturedImage(cfg, 7, img)).toMatchObject({ media_id: 12, set: false });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
  it("chỉ-nháp + bài đã đăng → không đụng", async () => {
    const calls = fakeWp({ status: "publish", featured_media: 0 });
    expect((await ensureFeaturedImage(cfg, 7, img)).set).toBe(false);
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
  it("ảnh đã tải trước đó → dùng lại, không tải trùng", async () => {
    const calls = fakeWp({ status: "draft", featured_media: 0 }, [{ id: 55, slug: `kmc-${"a".repeat(16)}` }]);
    expect(await ensureFeaturedImage(cfg, 7, img)).toEqual({ media_id: 55, set: true });
    expect(calls.some((c) => c.url.endsWith("/wp/v2/media") && c.method === "POST")).toBe(false);
  });
});
