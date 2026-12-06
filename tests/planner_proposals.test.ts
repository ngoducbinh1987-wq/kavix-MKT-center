import { describe, it, expect } from "vitest";
import { rulePlan, inferAudience, proposeSeoKeywords, completePlan, type SeoSignals } from "@/agents/research_director";
import { cleanParams } from "@/core/workflows";
import { looksLikeApproval } from "@/core/approvals";
import { notificationBody } from "@/core/ai/schema";
import { bodyHtml } from "@/core/mailer";
import { classifyIntent } from "@/agents/content";
import { planEscalation } from "@/core/escalation";
import { buildRequestBody, parseProviderResponse, thinkingFor, usageOf } from "@/core/ai/gateway";
import { constructionClaim, mesFacts, type MesProduct } from "@/agents/technical";

const BASE = "https://kavix-mkt-center.vercel.app";
const sig = (p: Partial<SeoSignals & { targetProvinces: string[] }> = {}): SeoSignals & { targetProvinces: string[] } => ({
  queries: [], gscAsOf: null, existingKeywords: [], approvedLines: [], anyApprovedClaim: false, pendingClaims: [], targetProvinces: [], ...p,
});

describe("A01 không chạy với tham số giữ chỗ", () => {
  it("cleanParams bỏ <UNKNOWN>, N/A, chuỗi rỗng", () => {
    expect(cleanParams({ keyword: "<UNKNOWN>", audience: "<UNKNOWN>", product_sku: "N/A", x: " a ", provinces: ["Hà Nội", "<UNKNOWN>"] }))
      .toEqual({ x: "a", provinces: ["Hà Nội"] });
  });

  it("yêu cầu tăng lưu lượng web cho nhà thầu PCCC là SEO, không phải tìm đại lý", () => {
    const p = rulePlan("tăng lưu lượng truy cập website kavix.vn, thu hút đối tượng khách hàng tiềm năng là nhà thầu PCCC, người xây nhà có thu nhập cao");
    expect(p.workflows.find((w) => w.workflow_id === "W02")).toBeUndefined();
    expect(p.clarifications.join(" ")).toContain("từ khóa");
    // vẫn giữ: phát triển đại lý → W02
    expect(rulePlan("Phát triển đại lý PCCC tại tỉnh Hưng Yên").workflows[0].workflow_id).toBe("W02");
  });

  it("đoán đối tượng", () => {
    expect(inferAudience("thu hút nhà thầu PCCC")).toBe("nha_thau");
    expect(inferAudience("bài cho người xây nhà")).toBe("chu_nha");
    expect(inferAudience("tuyển đại lý tại Ninh Bình")).toBe("dai_ly");
  });
});

describe("A01 tự đề xuất từ khóa từ dữ liệu thật", () => {
  const gsc = [
    { query: "kavix", clicks: 9, impressions: 40, position: 1.2 },                       // thương hiệu → bỏ
    { query: "dây điện chống cháy cho nhà ở", clicks: 1, impressions: 18, position: 14.2 },
    { query: "cáp tín hiệu chống cháy 2x1.5", clicks: 0, impressions: 9, position: 22 },
    { query: "cáp", clicks: 0, impressions: 50, position: 60 },                           // 1 từ → bỏ
  ];

  it("ưu tiên truy vấn Search Console, bỏ truy vấn thương hiệu và 1 từ", () => {
    const r = proposeSeoKeywords("phát triển SEO web kavix.vn", sig({ queries: gsc, anyApprovedClaim: true, gscAsOf: "2026-12-05" }));
    expect(r.run?.keyword).toBe("dây điện chống cháy cho nhà ở");
    expect(r.run?.source).toContain("Search Console");
    expect(r.alternatives.map((a) => a.keyword)).toContain("cáp tín hiệu chống cháy 2x1.5");
    expect(r.alternatives.map((a) => a.keyword)).not.toContain("kavix");
  });

  it("dữ liệu GSC thật của kavix.vn 06/12: bỏ truy vấn thương hiệu/tên công ty/mã số, chọn câu hỏi gần trang 1", () => {
    const real = [
      { query: "1001335258", clicks: 1, impressions: 15, position: 5 },
      { query: "kavix", clicks: 8, impressions: 11, position: 8.5 },
      { query: "công ty cổ phần cáp chuyên dụng bmt", clicks: 1, impressions: 8, position: 3 },
      { query: "cáp không chứa halogen", clicks: 0, impressions: 1, position: 83 },
      { query: "kavix net", clicks: 0, impressions: 1, position: 81 },
      { query: "pvc cháy sinh ra khí gì", clicks: 0, impressions: 1, position: 11 },
    ];
    const r = proposeSeoKeywords("phát triển SEO web kavix.vn", sig({ queries: real }));
    expect(r.run?.keyword).toBe("pvc cháy sinh ra khí gì");
    expect(JSON.stringify(r)).not.toContain("bmt");
    expect(JSON.stringify(r)).not.toContain("1001335258");
  });

  it("không có claim duyệt thì không tốn ngân sách cho bài kỹ thuật, nêu claim đang chờ", () => {
    const r = proposeSeoKeywords("phát triển SEO web kavix.vn", sig({ queries: gsc, pendingClaims: [{ code: "CLM-X", approvalId: "a1" }] }));
    expect(r.run).toBeNull();
    expect(r.notes.join(" ")).toContain("CLM-X");
    expect(r.alternatives.length).toBeGreaterThan(0);
  });

  it("chưa có dữ liệu GSC: dùng mẫu từ khóa, ưu tiên dòng đã có claim", () => {
    const r = proposeSeoKeywords("phát triển SEO web kavix.vn", sig({ anyApprovedClaim: true, approvedLines: ["KAVIX F120"] }));
    expect(r.run?.keyword).toContain("cáp tín hiệu chống cháy");
    expect(r.notes.join(" ")).toContain("Chưa có dữ liệu từ khóa");
  });

  it("completePlan thay W03 <UNKNOWN> bằng từ khóa thật, kèm đề xuất và link duyệt claim", () => {
    const d = completePlan(
      "phát triển SEO web kavix.vn",
      [{ workflow_id: "W03", params: { keyword: "<UNKNOWN>", audience: "<UNKNOWN>", product_sku: "<UNKNOWN>" }, rationale: "x" }],
      ["Từ khóa SEO mục tiêu là gì?", "Có cần W02 không?"],
      sig({ queries: gsc, anyApprovedClaim: true, pendingClaims: [{ code: "CLM-F120-KV15S2LZ-IEC60331-21", approvalId: "ap-1" }] }),
      BASE,
    );
    const w03 = d.runs.filter((w) => w.workflow_id === "W03");
    expect(w03).toHaveLength(1);
    expect(w03[0].params).toEqual({ keyword: "dây điện chống cháy cho nhà ở", audience: "nha_thau" });
    expect(JSON.stringify(d.runs)).not.toContain("UNKNOWN");
    expect(d.proposals.some((p) => p.description.includes(`${BASE}/approvals/ap-1`))).toBe(true);
    // từ khóa thay thế có sẵn việc chạy được khi duyệt
    expect(d.proposals.filter((p) => p.payload?.workflow_id === "W03").every((p) => typeof p.payload?.params.keyword === "string")).toBe(true);
    expect(d.clarifications).toEqual(["Có cần W02 không?"]);
  });

  it("yêu cầu không khớp quy trình: A01 tự lập phương án thay vì nói không", () => {
    const d = completePlan("lên kế hoạch chạy marketing online cho Kavix", [], ["Lập phương án marketing tổng thể chưa có quy trình tự động — cần Claude/CEO soạn phương án"],
      sig({ anyApprovedClaim: true, approvedLines: ["KAVIX F120"], targetProvinces: ["Ninh Bình", "Phú Thọ"] }), BASE);
    expect(d.runs).toHaveLength(0);
    expect(d.clarifications).toHaveLength(0);
    const all = d.proposals.map((p) => p.description).join("\n");
    expect(all).toContain("SEO: viết bài");
    expect(all).toContain("Ninh Bình, Phú Thọ");
    // mọi phương án đều chạy được ngay khi CEO duyệt (có sẵn quy trình + tham số)
    expect(d.proposals.every((p) => p.payload && ["W02", "W03", "W09"].includes(p.payload.workflow_id))).toBe(true);
    expect(d.proposals.find((p) => p.payload?.workflow_id === "W02")?.payload?.params).toEqual({ provinces: ["Ninh Bình", "Phú Thọ"] });
    expect(d.notes.join(" ")).toContain("gửi vào Phê duyệt");
  });

  it("đại lý kèm website: chuyển URL cho A07 tự đọc", () => {
    const w = rulePlan("Phát triển đại lý tại Ninh Bình: https://a.vn , https://b.vn").workflows[0];
    expect(w).toMatchObject({ workflow_id: "W02", params: { company_urls: ["https://a.vn", "https://b.vn"] } });
  });

  it("W02 thiếu tỉnh thì dùng tỉnh mục tiêu đã chốt", () => {
    const d = completePlan("phát triển đại lý", [{ workflow_id: "W02", params: { provinces: [] }, rationale: "x" }], [], sig({ targetProvinces: ["Ninh Bình", "Hà Nội"] }), BASE);
    expect(d.runs[0].params.provinces).toEqual(["Ninh Bình", "Hà Nội"]);
  });
});

describe("Duyệt và thông báo", () => {
  it("ghi chú kiểu 'ok' khi bấm Từ chối bị coi là bấm nhầm", () => {
    for (const n of ["ok", "OK", "Ok.", "đồng ý", "duyệt", "oke"]) expect(looksLikeApproval(n)).toBe(true);
    for (const n of ["Sai số phiếu thử nghiệm", "không ok vì thiếu SKU", "chưa đủ chứng cứ"]) expect(looksLikeApproval(n)).toBe(false);
  });

  it("thông báo gồm đề xuất và việc cần bổ sung; email giữ xuống dòng và link", () => {
    const body = notificationBody({ summary: "Bị chặn", proposed_actions: [{ type: "request_approval", description: `Duyệt claim X: ${BASE}/approvals/1` }], missing_inputs: ["Claim kỹ thuật"] });
    expect(body).toContain("Đề xuất:\n1. Duyệt claim X");
    expect(body).toContain("Cần bổ sung:\n- Claim kỹ thuật");
    const html = bodyHtml(body);
    expect(html).toContain("<br>");
    expect(html).toContain(`<a href="${BASE}/approvals/1">/approvals/1</a>`);
    expect(bodyHtml("<script>")).toBe("&lt;script&gt;");
  });
});

describe("A03 phân loại ý định", () => {
  it("câu hỏi kiểu '... gì / như thế nào' là bài hỏi đáp", () => {
    expect(classifyIntent("pvc cháy sinh ra khí gì")).toBe("informational");
    expect(classifyIntent("chọn dây điện như thế nào")).toBe("informational");
    expect(classifyIntent("báo giá cáp chống cháy")).toBe("transactional");
  });
});

describe("Chuyển cấp vướng mắc lên CEO", () => {
  const link = `${BASE}/approvals/11111111-2222-3333-4444-555555555555`;
  it("chỉ chờ duyệt ở mục đã có → không tạo thêm yêu cầu trùng", () => {
    const p = planEscalation({ proposed_actions: [{ type: "request_approval", description: `Duyệt claim X: ${link}` }], missing_inputs: ["Claim"] });
    expect(p.escalate).toBe(false);
  });
  it("có phương án chạy được / cần giao người → chuyển CEO, phân loại đúng", () => {
    const p = planEscalation({ proposed_actions: [
      { type: "create_task", description: "Viết bài A", payload: { workflow_id: "W03", params: { keyword: "a" } } },
      { type: "create_task", description: "Sales tải CSV", owner_role: "sales" },
      { type: "request_approval", description: `Duyệt claim: ${link}` },
    ], missing_inputs: [] });
    expect(p.escalate).toBe(true);
    expect(p.runnable).toHaveLength(1);
    expect(p.assign).toEqual([{ description: "Sales tải CSV", owner_role: "sales" }]);
    expect(p.waiting).toHaveLength(1);
    expect(p.retry).toBe(false);
  });
  it("bị chặn vì lỗi hệ thống, không có phương án → CEO quyết chạy lại hay dừng", () => {
    const p = planEscalation({ proposed_actions: [], missing_inputs: [] });
    expect(p).toMatchObject({ escalate: true, retry: true });
  });
});

describe("Gọi Claude 5.5: không ép tool_choice, không tốn token thinking", () => {
  it("request dùng tool_choice auto và cấu hình thinking theo model", () => {
    const b = buildRequestBody("anthropic", "claude-sonnet-5-5", "sys", "", "p", 2000, "content_draft", { type: "object" }, false) as Record<string, unknown>;
    expect(b.tool_choice).toEqual({ type: "auto" });
    expect(b.thinking).toEqual({ type: "between_tools" });
    expect(thinkingFor("claude-haiku-5-5")).toEqual({ thinking: { type: "disabled" } });
    expect(thinkingFor("claude-opus-5-5")).toEqual({});
  });
  it("đọc được kết quả khi model trả JSON dạng văn bản thay vì gọi công cụ", () => {
    const r = parseProviderResponse("anthropic", { id: "m1", content: [{ type: "thinking" }, { type: "text", text: 'Kết quả:\n{"a": 1}' }], usage: { input_tokens: 1, output_tokens: 2 } }, null);
    expect(r.json).toEqual({ a: 1 });
    expect(() => parseProviderResponse("anthropic", { id: "m2", content: [{ type: "text", text: "không có" }], usage: { input_tokens: 1, output_tokens: 1 } }, null)).toThrow();
    // bị cắt vì hết trần token → báo đúng nguyên nhân, không báo "sai schema"
    expect(() => parseProviderResponse("anthropic", { id: "m3", stop_reason: "max_tokens", content: [{ type: "tool_use", input: {} }], usage: { input_tokens: 1, output_tokens: 2500 } }, null)).toThrow(/trần 2500 token/);
  });
  it("lấy được số token của lần gọi đã trả tiền kể cả khi kết quả không dùng được (để quyết toán ngân sách đúng)", () => {
    const truncated = { id: "m3", stop_reason: "max_tokens", content: [{ type: "tool_use", input: {} }], usage: { input_tokens: 1200, output_tokens: 2000, cache_read_input_tokens: 300 } };
    expect(usageOf("anthropic", truncated)).toEqual({ input: 1200, output: 2000, cacheRead: 300, cacheWrite: 0 });
    expect(usageOf("openai", { usage: { prompt_tokens: 100, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 40 } } })).toEqual({ input: 60, output: 50, cacheRead: 40, cacheWrite: 0 });
    expect(usageOf("anthropic", { error: "x" })).toBeNull();
  });
});

describe("A11 — cỡ ruột chờ chốt kết cấu (CEO duyệt 07/12/2026)", () => {
  const base: MesProduct = {
    code: "HOME-KV10X2LZ", group_code: "CFR", group_name: "Dây dân dụng HOMESAFE", sales_name: "Dây điện dân dụng KAVIX HOMESAFE 2 lõi x 1mm, LSZH", description: null, brand: "KAVIX",
    spec_version: 1, spec_status: "RELEASED", released_at: "2026-10-25", synced_at: "2026-12-07",
    spec: { cores: 2, insulation: "SIL", sheath: "LSZH", ins_thickness_mm: 0.55, sheath_thickness_mm: 0.75, conductor_mat: "BC", wire_count: 21, wire_dia_mm: 0.2365, core_code: "M1" },
    results: { rdc_calc: 19.143, rdc_limit: 19.5 },
  };
  it("0,75 và 1 mm²: claim cấu tạo không nêu số sợi/Ø sợi; dữ kiện trả lời có lưu ý", () => {
    const cl = constructionClaim(base)!;
    expect(cl).toContain("2 lõi, ruột đồng trần (BC);");
    expect(cl).not.toMatch(/21 sợi|0,236/);
    const f = mesFacts(base).join("\n");
    expect(f).toContain("LƯU Ý: Kết cấu ruột cỡ 1 mm² đang chờ Kỹ thuật BMT chốt lại");
    expect(f).not.toContain("21 sợi");
  });
  it("cỡ khác (1,5 mm²) vẫn nêu kết cấu sợi như cũ", () => {
    const p = { ...base, code: "HOME-KV15X2LZ", spec: { ...base.spec, core_code: "M1.5", wire_count: 30, wire_dia_mm: 0.24 } };
    expect(constructionClaim(p)).toContain("30 sợi × Ø0,24 mm");
    expect(mesFacts(p).join("\n")).not.toContain("LƯU Ý");
  });
});
