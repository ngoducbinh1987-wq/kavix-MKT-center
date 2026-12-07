/* Kiểm tra năng lực nghiệp vụ từng chức danh AI: mọi chức danh đang bật phải đạt >= 85/100. */
import { describe, it, expect } from "vitest";
import { SUITES, runSuite, PASS_MARK } from "@/core/evals/suites";

describe("Bài kiểm tra năng lực nghiệp vụ (KMC 2.0)", () => {
  for (const agent of Object.keys(SUITES)) {
    it(`${agent} đạt từ ${PASS_MARK}/100`, () => {
      const r = runSuite(agent);
      expect(r.details.filter((d) => !d.ok)).toEqual([]);
      expect(r.score).toBeGreaterThanOrEqual(PASS_MARK);
    });
  }
  it("A11: câu hỏi có 'IEC 60331' được nhắc lại số tiêu chuẩn, nhưng không được tự thêm '120 phút'", async () => {
    const { numbersNotInFacts } = await import("@/agents/technical");
    const facts = "cores 2; sheath LSZH\nCâu hỏi: chống cháy theo IEC 60331 bao lâu?";
    expect(numbersNotInFacts("MES chưa có kết quả thử IEC 60331.", facts)).toEqual([]);
    expect(numbersNotInFacts("Chịu lửa 120 phút theo IEC 60331.", facts)).toEqual(["120"]);
  });
});
