import { describe, it, expect } from "vitest";
import { normalizeTags } from "@/video/templates";

describe("Video: chuẩn hóa thẻ gõ tay", () => {
  it("bỏ dấu, chữ thường, khoảng trắng → '-'; tách thẻ ngoài chuẩn và không hợp lệ", () => {
    const r = normalizeTags("Dây chuyền, máy kéo; day-chuyen, Đốt thử, cáp đẹp, !");
    expect(r.tags).toEqual(["day-chuyen", "may-keo", "dot-thu", "cap-dep"]);
    expect(r.nonStandard).toEqual(["cap-dep"]);
    expect(r.invalid).toEqual(["!"]);
    expect(normalizeTags("").tags).toEqual([]);
  });
});

import { completeCta } from "@/video/planner";
import { TEMPLATES } from "@/video/templates";
describe("Video: tự bổ sung cảnh CTA", () => {
  const base = { title: "Cáp tín hiệu báo cháy Kavix", angle: "", alt_hooks: [], alt_ctas: [], beats: [{ role: "hook", vars: {}, voice: "", claim_codes: [] }] };
  it("thêm CTA chuẩn từ cài đặt khi kịch bản thiếu; dùng alt_ctas nếu có; không đổi khi đã có", () => {
    const t = TEMPLATES.factory;
    const a = completeCta(t, base, { ctaText: "Nhắn tin để nhận báo giá", contact: "kavix.vn" });
    expect(a.script.beats.at(-1)).toMatchObject({ role: "cta", vars: { cta: "Nhắn tin để nhận báo giá", contact: "kavix.vn" } });
    const alt = { role: "cta", vars: { headline: "H", cta: "C", contact: "kavix.vn" }, voice: "v", claim_codes: [] };
    const b = completeCta(t, { ...base, alt_ctas: [alt] }, { contact: "kavix.vn" });
    expect(b.script.beats.at(-1)).toBe(alt);
    expect(b.script.alt_ctas).toEqual([]);
    expect(completeCta(t, a.script, { contact: "x" }).note).toBeUndefined();
  });
});
