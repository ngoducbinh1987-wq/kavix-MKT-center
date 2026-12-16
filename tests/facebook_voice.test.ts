import { describe, expect, it } from "vitest";
import { pickArticle, FB_VOICE, type Article } from "@/agents/facebook";

// CEO 15/12/2026: bài Facebook phải có ảnh thật và giọng công trường
describe("A06 Facebook — ảnh đại diện và giọng viết", () => {
  const t = "x".repeat(900);
  it("bỏ qua bài web chưa có ảnh đại diện (Facebook sẽ hiện logo bị cắt)", () => {
    const all: Article[] = [{ link: "d", title: "Cáp không chứa halogen", date: "2026-12-14", text: t, image: false }, { link: "e", title: "Cách chọn cáp", date: "2026-12-01", text: t, image: true }];
    expect(pickArticle(all, new Set(), new Date("2026-12-15"))?.link).toBe("e");
    expect(pickArticle([all[0]], new Set(), new Date("2026-12-15"))).toBeNull();
  });
  it("bài không rõ có ảnh hay không (dữ liệu cũ) vẫn được chọn", () => {
    expect(pickArticle([{ link: "f", title: "Cách nối đất", date: "2026-12-01", text: t }], new Set(), new Date("2026-12-15"))?.link).toBe("f");
  });
  it("hướng dẫn viết yêu cầu cảnh công trường, dí dỏm, mẹo thực tế, không kiểu giáo trình, không bịa", () => {
    for (const k of ["cảnh công trường", "dí dỏm", "mẹo", "Thứ nhất", "không bịa"]) expect(FB_VOICE).toContain(k);
  });
});
