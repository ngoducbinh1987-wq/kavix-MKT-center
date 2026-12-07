import { describe, expect, it } from "vitest";
import { applyReferences, calcErrors, depthProblems, evalExpr, kavixSentences, EXPERT_STANDARD } from "@/core/expert";
import { runQaRules, type ApprovedClaim } from "@/core/qa/rules";
import { buildRequestBody, costVnd, parseProviderResponse, usageOf } from "@/core/ai/gateway";
import { cleanResearch } from "@/agents/article_research";
import { renderMarkdownToHtml } from "@/core/content";
import { claimsMentioned, publicClaim, quotedInText } from "@/agents/content";

const src = (n: number) => ({ n, title: `Nguồn ${n}`, url: `https://ti.com/doc${n}` });
const deep = [
  "Cáp RS-485 cần trở kháng 120 Ω [3], điện dung dưới 100 pF/m [1].",
  "## Bảng chọn", "| Cỡ | R |", "|---|---|", "| AWG18 | 21 Ω |", "| AWG16 | 13 Ω |",
  "## Ví dụ 1. Sụt áp", "Ví dụ: tuyến 100 m, dòng 0,3 A.", "U = 0,3 × 4,2 = 1,26 V [2].",
  "## Nghiệm thu", "| Phép đo | Đạt |", "|---|---|", "| Điện trở vòng | 4,2 Ω ± 10% |", "| Cách điện 250 V | 0,5 MΩ |",
  "Đo 60 Ω, 120 Ω, 40 Ω; 0,2 V; 1.200 m; 76.800 bit/s; 24 V; 10 V; 20 mA; 500 mm; 300 mm; 200 mm; 90%; 5 V; 510 Ω; 375 Ω [4].",
  "Nội dung kỹ thuật chi tiết về cách chọn cáp cho từng mạch. ".repeat(140),
  "## Câu hỏi thường gặp", "**Hỏi?** Đáp theo IEC 60364-6.", "Nhận báo giá tại KAVIX.",
].join("\n\n").replace(/\|\n\n\|/g, "|\n|");

const qa = (body: string, meta: Record<string, unknown>, claims: ApprovedClaim[] = [], claim_ids: string[] = []) =>
  runQaRules({ title: "Cáp điều khiển cho BMS", body, meta: { cta: "Nhận báo giá", meta_title: "Cáp điều khiển cho hệ thống BMS", meta_description: "Cách chọn cáp điều khiển cho hệ thống BMS, có bảng số liệu, ví dụ tính và giá trị nghiệm thu cho kỹ sư.", ...meta }, claims, claim_ids, knownUrls: [], allowedHosts: ["kavix.vn"], otherBodies: [] })
    .findings.filter((f) => f.severity === "fail").map((f) => f.rule);

describe("tiêu chuẩn bài chuyên gia (CEO 07/12/2026)", () => {
  it("tính lại phép tính: đúng thì qua, sai quá 3% thì báo", () => {
    expect(evalExpr("2*100*17.24/0.823/1000")).toBeCloseTo(4.19, 2);
    expect(evalExpr("(21.6-12)/0.022")).toBeCloseTo(436.36, 1);
    expect(evalExpr("2*pi*10^4*2e-6*0.1")).toBeCloseTo(0.01257, 4);
    expect(evalExpr("-2^2+sqrt(9)")).toBe(-1);
    expect(evalExpr("process.exit()")).toBeNull();
    expect(calcErrors([{ expression: "0.3*4.2", result: 1.26 }, { label: "sụt áp", expression: "1.25*2.5", result: 4.1 }])).toEqual(["Phép tính sai (sụt áp): 1.25*2.5 = 3.125, bài ghi 4.1"]);
  });

  it("nguồn: bỏ số bịa, đánh lại số, tự dựng danh mục; chạy lại không nhân đôi", () => {
    const r = applyReferences("A [3] và [1, 9]. [link](https://kavix.vn/x) B [3].\n\n## Tài liệu tham khảo\n- bịa", [src(1), src(3)]);
    expect(r.references.map((x) => x.url)).toEqual(["https://ti.com/doc3", "https://ti.com/doc1"]);
    expect(r.body).toContain("A [1] và [2]");
    expect(r.body).toContain("[link](https://kavix.vn/x) B [1].");
    expect(r.body).not.toContain("bịa");
    expect(applyReferences(r.body, r.references).body).toBe(r.body);
  });

  it("độ sâu: bài mỏng trượt R14, bài đủ sâu qua; tiêu chuẩn ngành có trong nghiên cứu được phép, nói về KAVIX thì không", () => {
    const { body, references } = applyReferences(deep, [1, 2, 3, 4].map(src));
    const meta = { standard: EXPERT_STANDARD, references, cited_standards: ["IEC 60364-6:2016"] };
    expect(depthProblems(body, references, "technical")).toEqual([]);
    expect(qa(body, meta)).toEqual([]);
    expect(qa("Cáp tốt cho công trình. ".repeat(30) + "Liên hệ báo giá.", meta)).toContain("R14_DEPTH");
    expect(qa(body.replace("Đáp theo IEC 60364-6", "Cáp KAVIX CTRL đạt IEC 60364-6"), meta)).toContain("R1_STANDARD_NO_CLAIM");
    expect(qa(body.replace("Đáp theo IEC 60364-6", "Theo IEC 99999-1"), meta)).toContain("R1_STANDARD_NO_CLAIM");
    expect(qa(body.replace("Đáp theo IEC 60364-6", "Thiết bị theo EN 54 hoặc NFPA 72-2022"), meta)).toEqual([]);
    expect(qa(body, { ...meta, calc_errors: ["Phép tính sai: x"] })).toContain("R15_CALC");
    expect(qa(body, { ...meta, standard: undefined })).toContain("R1_STANDARD_NO_CLAIM"); // bài thường: luật cũ giữ nguyên
    expect(qa(body + "\n[x](https://bia.example/y)", meta)).toContain("R5_URL_UNVERIFIED");
  });

  it("câu về KAVIX gồm cả mục có tiêu đề KAVIX", () => {
    const t = kavixSentences("Bài", "Theo IEC 60364. Cáp KAVIX đạt X.\n## Cáp KAVIX\nĐạt IEC 60331.\n## Khác\nTheo EN 50200.");
    expect(t).toContain("60331");
    expect(t).toContain("đạt X");
    expect(t).not.toContain("60364");
    expect(t).not.toContain("50200");
  });

  it("nghiên cứu: chỉ giữ link có trong kết quả tìm kiếm thật, bỏ đối thủ/mạng xã hội, bỏ dữ kiện mất nguồn", () => {
    const p = cleanResearch({ sources: [src(1), { n: 2, title: "Bịa", url: "https://bia.com" }, { n: 3, title: "Đối thủ", url: "https://cadivi.vn/a" }],
      facts: [{ statement: "a", source: 1 }, { statement: "b", source: 2 }], search_results: [{ url: "https://ti.com/doc1/", title: "" }, { url: "https://cadivi.vn/a", title: "" }] });
    expect(p.sources.map((s) => s.n)).toEqual([1]);
    expect(p.facts.map((f) => f.statement)).toEqual(["a"]);
  });

  it("gateway: bật web_search, tính tiền lượt tìm, trả lại link thật", () => {
    const b = buildRequestBody("anthropic", "claude-sonnet-5-5", "s", "", "p", 100, "t", {}, false, 5) as { tools: { type?: string; max_uses?: number }[] };
    expect(b.tools[0]).toMatchObject({ type: "web_search_20250305", max_uses: 5 });
    const j = { id: "m", usage: { input_tokens: 10, output_tokens: 5, server_tool_use: { web_search_requests: 3 } }, content: [
      { type: "server_tool_use", name: "web_search", input: { query: "x" } }, { type: "web_search_tool_result", content: [{ type: "web_search_result", url: "https://ti.com/a", title: "A" }] }, { type: "tool_use", input: { ok: 1 } }] };
    expect(usageOf("anthropic", j)).toEqual({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0, webSearches: 3 });
    expect(parseProviderResponse("anthropic", j, null).json).toEqual({ ok: 1, search_results: [{ url: "https://ti.com/a", title: "A" }] });
    const price = { input_usd_per_mtok: "0", output_usd_per_mtok: "0", cache_read_usd_per_mtok: null, cache_write_usd_per_mtok: null, batch_discount: "0.5", usd_vnd: "26500" };
    expect(costVnd(price, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, webSearches: 3 }, true)).toBeCloseTo(795);
  });

  it("markdown có ảnh → figure", () => {
    expect(renderMarkdownToHtml("![Sơ đồ bus](https://kavix.vn/wp-content/uploads/2026/12/a.webp)")).toContain('<img src="https://kavix.vn/wp-content/uploads/2026/12/a.webp" alt="Sơ đồ bus"');
  });

  it("lần chạy thật 07/12: tự gắn claim theo mã sản phẩm, bỏ ghi chú nội bộ, không chặn vì đoạn trích đã sửa xong", () => {
    const c = { id: "x", code: "c", claim_type: "test_result", statement: "Cáp F120-KV15S2LZ: vỏ LSZH (thông số thiết kế theo spec v1).", standard_ref: null, status: "approved", valid_until: null, product_sku: null };
    expect(claimsMentioned("Dùng mã F120-KV15S2LZ cho tuyến này", [c])).toEqual(["x"]);
    expect(claimsMentioned("Dùng F120-KV15U2LZ", [c])).toEqual([]);
    expect(publicClaim(c.statement)).toBe("Cáp F120-KV15S2LZ: vỏ LSZH.");
    expect(quotedInText("theo thông số thiết kế spec v1", "vỏ dày 0,75 mm, theo thông số thiết kế. Xem")).toBe(false);
    expect(quotedInText("vỏ dày 0,75 mm … Xem", "Vỏ **dày** 0,75 mm, theo")).toBe(true);
  });
});
