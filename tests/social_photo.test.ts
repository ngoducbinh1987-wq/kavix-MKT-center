import { describe, it, expect } from "vitest";
import fs from "node:fs";
import sharp from "sharp";
import { buildPostPhoto, fetchSourceImage, featuredImageUrl, rebuildApproved, PHOTO_W, PHOTO_H } from "@/social/photo";
import { photoCaption } from "@/core/outbox";

const SRC = fs.readFileSync("public/img/kavix-site/nha-may-bmt-day-chuyen-boc-cap-1.jpg");
const URL_OK = "https://kavix.vn/wp-content/uploads/2026/11/anh.jpg";
const serve = (b: Buffer) => (async () => new Response(new Uint8Array(b))) as unknown as typeof fetch;

describe("Ảnh bài Facebook: cắt khung, chỉnh sáng, gắn logo + hotline", () => {
  it("ra 1080×1350, cùng nguồn cho cùng mã băm (duyệt đúng ảnh sẽ đăng)", async () => {
    const a = await buildPostPhoto(SRC, { hotline: "0965 639 719" });
    const b = await buildPostPhoto(SRC, { hotline: "0965 639 719" });
    const m = await sharp(a.jpeg).metadata();
    expect([m.width, m.height, m.format]).toEqual([PHOTO_W, PHOTO_H, "jpeg"]);
    expect(a.sha256).toBe(b.sha256);
    expect((await buildPostPhoto(SRC, { hotline: "0900 000 000" })).sha256).not.toBe(a.sha256); // đổi hotline = ảnh khác
  });

  it("từ chối ảnh nhỏ (cạnh ngắn dưới 500px)", async () => {
    const small = await sharp({ create: { width: 640, height: 400, channels: 3, background: "#777" } }).jpeg().toBuffer();
    await expect(buildPostPhoto(small, { hotline: "0965 639 719" })).rejects.toThrow();
  });

  it("chỉ tải ảnh từ thư viện kavix.vn; media không thuộc kavix.vn → null", async () => {
    await expect(fetchSourceImage("https://evil.example/a.jpg", serve(SRC))).rejects.toThrow(/kavix\.vn/);
    expect((await fetchSourceImage(URL_OK, serve(SRC))).length).toBe(SRC.length);
    const j = (u: string) => (async () => new Response(JSON.stringify({ source_url: u }))) as unknown as typeof fetch;
    expect(await featuredImageUrl(12, "https://kavix.vn", j(URL_OK))).toBe(URL_OK);
    expect(await featuredImageUrl(12, "https://kavix.vn", j("https://cdn.khac.vn/x.jpg"))).toBeNull();
    expect(await featuredImageUrl(0)).toBeNull();
  });

  it("đăng: dựng lại khớp mã băm đã duyệt; ảnh gốc đổi → không đăng", async () => {
    const p = await buildPostPhoto(SRC, { hotline: "0965 639 719" });
    expect((await rebuildApproved({ src_url: URL_OK, sha256: p.sha256 }, "0965 639 719", serve(SRC))).equals(p.jpeg)).toBe(true);
    const other = await sharp(SRC).flop().jpeg().toBuffer();
    await expect(rebuildApproved({ src_url: URL_OK, sha256: p.sha256 }, "0965 639 719", serve(other))).rejects.toThrow(/khác ảnh đã duyệt/);
  });

  it("lời bài ảnh: lời + đường dẫn bài + hotline", () => {
    expect(photoCaption("Nội dung.", "https://kavix.vn/bai/", "0965 639 719")).toBe("Nội dung.\n\n👉 Đọc chi tiết: https://kavix.vn/bai/\n📞 Hotline/Zalo: 0965 639 719");
    expect(photoCaption("Nội dung.", null, null)).toBe("Nội dung.");
  });
});
