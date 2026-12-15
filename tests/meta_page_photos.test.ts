import { describe, expect, it } from "vitest";
import { metaDeletePagePost, metaPagePostPhotos, validatePhotoOrder } from "@/v31/ads/meta_page_photos";
import type { MetaAdsConfig } from "@/v31/ads/meta";

const cfg: MetaAdsConfig = { token: "t", adAccountId: "act_1", pageId: "1181988001674929", pageToken: "pt", canWrite: true };
type Call = { method: string; path: string; params: Record<string, string> };

function fake(routes: (c: Call) => unknown) {
  const calls: Call[] = [];
  const f = (async (input: URL | string, init?: RequestInit) => {
    const u = new URL(String(input));
    const params: Record<string, string> = {};
    u.searchParams.forEach((v, k) => { params[k] = v; });
    if (init?.body) new URLSearchParams(String(init.body)).forEach((v, k) => { params[k] = v; });
    const c = { method: init?.method ?? "GET", path: u.pathname.split("/").slice(2).join("/"), params };
    calls.push(c);
    const body = routes(c);
    return new Response(JSON.stringify(body), { status: (body as { error?: unknown })?.error ? 400 : 200 });
  }) as typeof fetch;
  return { f, calls };
}

const URLS = ["https://kavix.vn/wp-content/uploads/2026/12/a-2048x1365.jpg", "https://kavix.vn/wp-content/uploads/2026/12/b-2048x1365.jpg"];

describe("đăng bài nhiều ảnh lên trang", () => {
  it("tải ảnh ở chế độ chưa đăng rồi gắn hết vào một bài", async () => {
    let n = 0;
    const { f, calls } = fake((c) => {
      if (c.path.endsWith("/photos")) return { id: `ph${++n}` };
      if (c.path.endsWith("/feed")) return { id: "1181988001674929_99" };
      return { permalink_url: "https://www.facebook.com/kavixvietnam/posts/pfbidNEW" };
    });
    const r = await metaPagePostPhotos(cfg, "Bài khánh thành", URLS, f);
    expect(r).toEqual({ photo_ids: ["ph1", "ph2"], post_id: "1181988001674929_99", url: "https://www.facebook.com/kavixvietnam/posts/pfbidNEW" });
    const photos = calls.filter((c) => c.path.endsWith("/photos"));
    expect(photos.map((c) => [c.params.url, c.params.published])).toEqual([[URLS[0], "false"], [URLS[1], "false"]]);
    const feed = calls.find((c) => c.path.endsWith("/feed"))!;
    expect(feed.params.message).toBe("Bài khánh thành");
    expect(JSON.parse(feed.params["attached_media[0]"])).toEqual({ media_fbid: "ph1" });
    expect(JSON.parse(feed.params["attached_media[1]"])).toEqual({ media_fbid: "ph2" });
  });

  it("dừng ngay khi Meta từ chối một ảnh, không tạo bài", async () => {
    const { f, calls } = fake((c) => (c.path.endsWith("/photos") ? { error: { message: "ảnh lỗi" } } : { id: "x" }));
    await expect(metaPagePostPhotos(cfg, "x", URLS, f)).rejects.toThrow("ảnh lỗi");
    expect(calls.some((c) => c.path.endsWith("/feed"))).toBe(false);
  });
});

describe("xóa bài cũ", () => {
  const posts = { data: [
    { id: "p_new", message: "🎉 KAVIX CHÍNH THỨC KHÁNH THÀNH NHÀ MÁY SỐ 1 ...", permalink_url: "https://www.facebook.com/kavixvietnam/posts/pfbidNEW" },
    { id: "p_old", message: "🎉 KAVIX CHÍNH THỨC KHÁNH THÀNH NHÀ MÁY SỐ 1\n\nSáng 12/12/2026 ...", permalink_url: "https://www.facebook.com/kavixvietnam/posts/pfbidOLD" },
  ] };
  it("xóa đúng bài khớp permalink và đầu nội dung", async () => {
    const { f, calls } = fake((c) => (c.method === "DELETE" ? { success: true } : posts));
    expect(await metaDeletePagePost(cfg, "pfbidOLD", "🎉 KAVIX CHÍNH THỨC KHÁNH THÀNH NHÀ MÁY SỐ 1 Sáng 12/12/2026", "p_new", f)).toBe("p_old");
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["p_old"]);
  });
  it("không xóa khi nội dung không khớp", async () => {
    const { f, calls } = fake((c) => (c.method === "DELETE" ? { success: true } : posts));
    await expect(metaDeletePagePost(cfg, "pfbidOLD", "Bài khác hoàn toàn không liên quan", "p_new", f)).rejects.toThrow("không khớp");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });
  it("không xóa bài vừa đăng", async () => {
    const { f, calls } = fake((c) => (c.method === "DELETE" ? { success: true } : posts));
    await expect(metaDeletePagePost(cfg, "pfbidNEW", "🎉 KAVIX CHÍNH THỨC KHÁNH THÀNH NHÀ MÁY", "p_new", f)).rejects.toThrow("vừa đăng");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });
  it("không xóa khi không tìm thấy bài", async () => {
    const { f } = fake(() => posts);
    await expect(metaDeletePagePost(cfg, "pfbidKHONGCO", "🎉 KAVIX CHÍNH THỨC KHÁNH THÀNH NHÀ MÁY", "p_new", f)).rejects.toThrow("0 bài");
  });
});

describe("kiểm tra lệnh", () => {
  const ok = { text: "Bài", photo_urls: URLS, by: "CEO" };
  it("lệnh hợp lệ", () => expect(validatePhotoOrder(ok)).toBeNull());
  it("chặn ảnh ngoài kavix.vn", () => expect(validatePhotoOrder({ ...ok, photo_urls: ["https://example.com/a.jpg"] })).toMatch("kavix.vn"));
  it("chặn quá 10 ảnh", () => expect(validatePhotoOrder({ ...ok, photo_urls: Array(11).fill(URLS[0]) })).toMatch("10"));
  it("xóa bài cũ phải có đoạn đối chiếu", () => expect(validatePhotoOrder({ ...ok, delete_permalink: "pfbidOLD" })).toMatch("đối chiếu"));
});
