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
