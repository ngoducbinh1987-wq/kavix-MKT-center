import { describe, it, expect, vi, afterEach } from "vitest";
import { rulePlan } from "@/agents/research_director";
import { upsertPost, wpCategoryFor } from "@/core/adapters/wordpress";

describe("kavix.vn menu Tin tức (CEO 07/12/2026)", () => {
  it("bài kỹ thuật/SEO vào Tin chuyên ngành, tin nội bộ vào Tin nội bộ Kavix", () => {
    expect(wpCategoryFor("seo_article")).toBe("tin-chuyen-nganh");
    expect(wpCategoryFor(null)).toBe("tin-chuyen-nganh");
    expect(wpCategoryFor("internal_news")).toBe("tin-noi-bo-kavix");
  });

  it("yêu cầu tin nội bộ → W03 news_type noi_bo, giữ nguyên văn sự kiện", () => {
    const p = rulePlan('Viết tin nội bộ "KAVIX tham gia triển lãm Secutech 2026" — gian hàng B12, ngày 10/12/2026');
    const w = p.workflows.find((x) => x.workflow_id === "W03");
    expect(w?.params.news_type).toBe("noi_bo");
    expect(String(w?.params.ceo_note)).toContain("gian hàng B12");
  });

  it("tin nội bộ thiếu tiêu đề → hỏi lại, không tự viết", () => {
    const p = rulePlan("Viết tin nội bộ về hoạt động tuần này");
    expect(p.workflows.some((x) => x.workflow_id === "W03")).toBe(false);
    expect(p.clarifications?.join(" ") ?? JSON.stringify(p)).toMatch(/tiêu đề tin nội bộ/);
  });
});

describe("đăng thật: bản nháp cũ cùng slug được đăng, không tạo bài trùng", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("draft → publish + gắn chuyên mục", async () => {
    const calls: { url: string; method: string; body?: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined });
      const j = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
      if (url.includes("/wp/v2/categories")) return j([{ id: 58, slug: "tin-chuyen-nganh" }]);
      if (url.includes("/wp/v2/posts?slug=")) return j([{ id: 1927, link: "https://kavix.vn/?p=1927", status: "draft" }]);
      if (url.endsWith("/wp/v2/posts/1927")) return j({ id: 1927, link: "https://kavix.vn/bai-bms/", status: "publish" });
      return j({}, 404);
    }));
    const cfg = { baseUrl: "https://kavix.vn", user: "kmc-ai", appPassword: "x", environment: "production" as const };
    const r = await upsertPost(cfg, { slug: "bai-bms", title: "T", html: "<p>x</p>", status: "publish", categories: ["tin-chuyen-nganh"] });
    expect(r.status).toBe("publish");
    const upd = calls.find((c) => c.url.endsWith("/wp/v2/posts/1927"));
    expect(upd?.body).toMatchObject({ status: "publish", categories: [58] });
    expect(calls.filter((c) => c.method === "POST" && c.url.endsWith("/wp/v2/posts")).length).toBe(0);
  });
});

describe("công tắc đăng thật kavix.vn", () => {
  const client = (enabled: boolean | null) => ({ query: async () => ({ rows: enabled === null ? [] : [{ value: { enabled } }] }) }) as never;
  afterEach(() => { delete process.env.WP_ALLOW_PRODUCTION; });
  it("CEO bật trong cài đặt → đăng thật; chưa bật → nháp; máy chủ đặt off → khóa", async () => {
    const { wpLiveAllowed } = await import("@/core/control");
    expect(await wpLiveAllowed(client(true))).toBe(true);
    expect(await wpLiveAllowed(client(null))).toBe(false);
    process.env.WP_ALLOW_PRODUCTION = "off";
    expect(await wpLiveAllowed(client(true))).toBe(false);
  });
});
