/* CEO 18/12/2026: bài website phải có ảnh đại diện + ảnh minh họa. Ảnh lấy từ thư viện ảnh thật kavix.vn, chọn bằng code. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { libraryImages, setFeaturedMediaIfEmpty } from "@/core/adapters/wordpress";
import { insertFigures, pickImages, usableImages, type LibImage } from "@/web/images";

const img = (id: number, alt: string, x: Partial<LibImage> = {}): LibImage => ({ id, alt, url: `https://kavix.vn/wp-content/uploads/2026/12/a-${id}.webp`, width: 1200, height: 800, parent: 0, date: `2026-12-${String(10 + (id % 10)).padStart(2, "0")}`, ...x });
const lib = [
  img(1, "Sơ đồ bus RS-485 trong hệ thống BMS: hai điện trở 120 Ω ở hai đầu"),
  img(2, "Thiết bị thử nghiệm cháy lan cáp theo phương thẳng đứng"),
  img(3, "Cuộn cáp KAVIX vỏ màu cam thành phẩm tại nhà máy"),
  img(4, "Logo KAVIX", { url: "https://kavix.vn/x/logo-kavix.png" }),
  img(5, "Ảnh minh họa riêng của bài khác về RS-485 BMS", { parent: 742 }),
  img(6, "Icon chống cháy nhỏ", { width: 100 }),
  img(7, ""),
];

describe("ảnh thật từ thư viện cho bài website", () => {
  it("chỉ dùng ảnh có mô tả, đủ lớn, không logo/icon, không thuộc riêng bài khác", () => {
    expect(usableImages(lib, new Set([742])).map((m) => m.id).sort()).toEqual([1, 2, 3]);
  });
  it("chọn ảnh hợp chủ đề trước, không khớp thì lấy ảnh thật của KAVIX", () => {
    const u = usableImages(lib, new Set([742]));
    expect(pickImages(u, { title: "Cáp RS-485 cho BMS: chọn cáp xoắn đôi chống nhiễu" }, 2).map((m) => m.id)).toEqual([1, 3]);
    expect(pickImages(u, { title: "Thử nghiệm cháy lan IEC 60332" }, 1)[0].id).toBe(2);
    expect(pickImages(u, { title: "Giá đồng hôm nay" }, 2).every((m) => /KAVIX/.test(m.alt))).toBe(true);
  });
  it("chèn ảnh trước các H2 (bỏ H2 đầu), chú thích = mô tả ảnh; bài đã có ảnh thì giữ nguyên", () => {
    const html = "<p>Mở đầu</p><h2>A</h2><p>a</p><h2>B</h2><p>b</p><h2>C</h2><p>c</p><h2>D</h2><p>d</p>";
    const out = insertFigures(html, [lib[0], lib[1]]);
    expect((out.match(/<figure/g) ?? []).length).toBe(2);
    expect(out.indexOf("<figure")).toBeGreaterThan(out.indexOf("<h2>A</h2>"));
    expect(out).toContain("<figcaption>Sơ đồ bus RS-485");
    expect(out.replace(/<figure[\s\S]*?<\/figure>\n/g, "")).toBe(html);
    expect(insertFigures('<p>x</p><img src="a.jpg">', [lib[0]])).toBe('<p>x</p><img src="a.jpg">');
    expect(insertFigures("<p>Ngắn</p><p>tiếp</p>", [lib[0], lib[1]])).toMatch(/^<p>Ngắn<\/p><figure[\s\S]*<\/figure>\n<p>tiếp<\/p>$/);
  });
});

describe("đọc thư viện + đặt ảnh đại diện có sẵn", () => {
  afterEach(() => vi.unstubAllGlobals());
  const cfg = { baseUrl: "https://wp.test", user: "u", appPassword: "p", environment: "production" as const };
  const fake = (featured: number) => {
    const posts: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const j = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
      if (url.includes("/wp/v2/media?")) return j([{ id: 9, date: "2026-12-01", alt_text: "Cuộn cáp KAVIX tại nhà máy", source_url: "https://wp.test/full.webp", post: null,
        media_details: { width: 2000, height: 1000, sizes: { large: { source_url: "https://wp.test/large.webp", width: 1024, height: 512 } } } }]);
      if (url.includes("/wp/v2/posts?")) return j([{ id: 7 }]);
      if (url.includes("/wp/v2/posts/7") && (init.method ?? "GET") === "GET") return j({ id: 7, status: "publish", featured_media: featured });
      if (url.includes("/wp/v2/posts/7")) { posts.push(String(init.body)); return j({ id: 7 }); }
      return new Response("{}", { status: 404 });
    });
    return posts;
  };
  it("dùng cỡ large, giữ mô tả ảnh; id bài để loại ảnh của bài khác", async () => {
    fake(0);
    const r = await libraryImages(cfg);
    expect(r.images[0]).toMatchObject({ id: 9, url: "https://wp.test/large.webp", width: 1024, alt: "Cuộn cáp KAVIX tại nhà máy", parent: 0 });
    expect([...r.postIds]).toEqual([7]);
  });
  it("chỉ đặt khi bài chưa có ảnh đại diện", async () => {
    let sent = fake(0);
    expect(await setFeaturedMediaIfEmpty(cfg, 7, 9)).toEqual({ media_id: 9, set: true });
    expect(sent[0]).toContain('"featured_media":9');
    sent = fake(12);
    expect(await setFeaturedMediaIfEmpty(cfg, 7, 9)).toMatchObject({ media_id: 12, set: false });
    expect(sent).toHaveLength(0);
  });
});
