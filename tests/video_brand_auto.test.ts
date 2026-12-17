import { describe, it, expect } from "vitest";
import { brandBoard, hotlineContact, postCaption, checkScript, scriptInstructions, type VideoScript } from "@/video/planner";
import { compileProject, loadKit } from "@/video/compose";
import { vnClock, eligibleTemplates } from "@/video/auto";
import type { Storyboard } from "@/video/storyboard";
import { TEMPLATES } from "@/video/templates";
import type { ShotCandidate } from "@/video/matcher";

const HL = "0965 639 719";
const board = (aspect: "9:16" | "16:9"): Storyboard => ({
  version: 1, template_id: "brand", template_version: 1, title: "KAVIX", aspect, fps: 30, captions: [], variant: "A", logo: { path: "assets/brand/logo.png" },
  beats: [
    { id: "b1", role: "intro", scene: "card", duration: 4, vars: { kicker: "KAVIX", title: "Nhà máy BMT", sub: "Sản xuất tại Việt Nam" }, voice: "", claim_codes: [] },
    { id: "b2", role: "cta", scene: "cta", duration: 3, vars: { headline: "Cáp chống cháy", cta: "Nhắn tin để nhận báo giá", contact: "kavix.vn" }, voice: "", claim_codes: [] },
  ],
} as Storyboard);

describe("Nhận diện bắt buộc (CEO 15/12/2026)", () => {
  it("cảnh kết luôn có hotline, AI không ghi đè được", () => {
    const sb = brandBoard(board("9:16"), HL, "kavix.vn");
    expect(sb.hotline).toBe(HL);
    expect(sb.beats[1].vars.contact).toBe(`Hotline/Zalo ${HL}\nkavix.vn`);
    expect(sb.beats[0].vars.contact).toBeUndefined();
    expect(hotlineContact(HL, "0912 000 000")).toBe(`Hotline/Zalo ${HL}`);
  });
  it("logo góc trên phải + hotline dưới logo ở mọi tỷ lệ", () => {
    const kit = loadKit();
    for (const a of ["9:16", "16:9"] as const) {
      const html = compileProject(brandBoard(board(a), HL), kit).files["index.html"];
      expect(html).toMatch(/id="logo-bug"[^>]*right:/);
      expect(html).toContain(`>Hotline ${HL}</div>`);
      expect(html).toContain("@font-face");
    }
  });
  it("caption bài đăng kết bằng hotline; số lạ trong caption bị chặn", () => {
    expect(postCaption({ title: "T", ctaText: "Nhắn tin", hotline: HL })).toContain(`📞 Hotline/Zalo: ${HL}`);
    const s = { title: "Video KAVIX", angle: "", alt_hooks: [], alt_ctas: [], caption: "Cáp chịu 950 độ",
      beats: [{ role: "intro", vars: { kicker: "a", title: "b", sub: "c" }, voice: "", claim_codes: [] }] };
    expect(checkScript(TEMPLATES.brand, s, [], {}).unverifiedNumbers).toContain("950");
  });
  it("số thứ tự bước (01–05) không bị coi là số liệu; số lạ trong ghi chú bước vẫn bị chặn", () => {
    const step = (n: string, note = "Bọc lõi") => ({ role: "step", vars: { num: n, title: "Công đoạn", note } as Record<string, string>, voice: "", claim_codes: [] as string[] });
    const s: VideoScript = { title: "Nhà máy", angle: "", alt_hooks: [], alt_ctas: [], beats: [
      { role: "intro", vars: { kicker: "a", title: "b", sub: "c" }, voice: "", claim_codes: [] },
      step("01"), step("02"), step("03"), step("04", "Chịu 950 độ"),
      { role: "cta", vars: { headline: "h", cta: "c", contact: "kavix.vn" }, voice: "", claim_codes: [] }] };
    const r = checkScript(TEMPLATES.factory, s, [], { contact: "kavix.vn" });
    expect(r.unverifiedNumbers).toEqual(["950"]);
  });
  it("lời dặn AI chỉ nhắc cảnh specs khi template có cảnh đó", () => {
    expect(scriptInstructions(TEMPLATES.factory, { template_id: "factory", topic: "Nhà máy" }, [], true)).not.toContain('Cảnh "specs"');
    expect(scriptInstructions(TEMPLATES.product, { template_id: "product", topic: "F120" }, [], true)).toContain('Cảnh "specs"');
  });
});

describe("Tự làm video theo lịch", () => {
  it("giờ Việt Nam", () => {
    expect(vnClock(new Date("2026-12-15T01:30:00Z"))).toEqual({ date: "2026-12-15", dow: 2, hour: 8 });
    expect(vnClock(new Date("2026-12-15T17:30:00Z")).date).toBe("2026-12-16");
  });
  it("chỉ chọn template đủ cảnh quay thật có quyền", () => {
    const shot = (tags: string[], rights = "owned"): ShotCandidate => ({ shot_id: "s", asset_id: "a", kind: "video", path: "p", t_start: 0, t_end: 3, tags, product_codes: [], quality: 80, used_count: 0, rights, approved: true });
    const pool = [shot(["nha-may"]), shot(["day-chuyen"]), shot(["cong-doan"]), shot(["ky-thuat-vien"]), shot(["cuon-cap"], "needs_review")];
    const ok = eligibleTemplates(pool);
    expect(ok).toContain("brand");
    expect(ok).not.toContain("testing");
  });
});
