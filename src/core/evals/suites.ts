/* Bài kiểm tra năng lực nghiệp vụ cho từng chức danh AI (KMC 2.0). Đạt khi điểm >= 85/100.
   Mỗi bài là một tình huống kinh doanh thật của KAVIX với đáp án đúng do quy định/CEO đã chốt — không phải test phần mềm.
   Phần chạy bằng code/rule chấm ngay (0 đồng). Phần viết bằng model (A04, A10 đánh giá AI) chấm theo kết quả thật
   trong log (benchmark), không chấm bằng dữ liệu giả. */
import type { PoolClient } from "pg";
import { scoreLead, productFit, nextActionFor, companyNextAction } from "@/core/crm/score";
import { normalizeCompany, guessCategory } from "@/core/dealer/normalize";
import { scoreCompany } from "@/core/dealer/score";
import { runQaRules, type ApprovedClaim } from "@/core/qa/rules";
import { numbersNotInFacts, constructionClaim, type MesProduct } from "@/agents/technical";
import { rulePlan, proposeSeoKeywords, type SeoSignals } from "@/agents/research_director";
import { ownerFor, isTechnical } from "@/core/autonomy";
import { aiPace } from "@/core/economics";
import { splitWeek } from "@/core/engine/goals";
import { applyEdits, autoFix, withUtm, matchesApprovedClaim } from "@/agents/content";
import { keepVerifiable, validTaxCode, looksLikeCableMaker } from "@/agents/prospecting";
import { keepSourced } from "@/agents/market_scan";
import { diagnoseCampaign, optimizationActions, type CampaignFunnel } from "@/core/crm/funnel";

export const SUITE_VERSION = "kmc22-evals-v2-2026-12-07";
export const PASS_MARK = 85;

export interface EvalCase { id: string; what: string; weight?: number; check: () => boolean }
export interface EvalResult { agent_id: string; score: number; passed: boolean; cases: number; details: { id: string; what: string; ok: boolean; error?: string }[] }

const TARGETS = ["Ninh Bình", "Phú Thọ", "Hà Nội", "Bắc Ninh", "Thái Nguyên"];
const qaBase = { meta: { meta_title: "Cáp chống cháy KAVIX", meta_description: "Hướng dẫn chọn cáp chống cháy cho hệ thống báo cháy, đúng tiêu chuẩn, có báo giá." }, claim_ids: [], claims: [] as ApprovedClaim[], knownUrls: ["https://kavix.vn/lien-he/"], allowedHosts: ["kavix.vn"], otherBodies: [] };
const body = (s: string) => `${s}\n\n${"Nội dung kỹ thuật hướng dẫn chọn cáp cho công trình. ".repeat(40)}\n\n**Nhận báo giá KAVIX**: [Liên hệ](https://kavix.vn/lien-he/)`;
const f120: MesProduct = { code: "F120-KV15S2LZ", group_code: "SFR", group_name: null, sales_name: null, description: null, brand: "KAVIX", spec_version: 1, spec_status: "RELEASED", released_at: "2026-11-11",
  spec: { cores: 2, core_code: "CU-024", insulation: "Silicone", sheath: "LSZH", sheath_color: "RAL 2004", ins_thickness_mm: 0.6, sheath_thickness_mm: 1, shield: true }, results: { a_total_mm2: 1.5 } } as unknown as MesProduct;
const sig = (q: SeoSignals["queries"], existing: string[] = []): SeoSignals => ({ queries: q, gscAsOf: "2026-12-05", existingKeywords: existing, approvedLines: [], anyApprovedClaim: false, pendingClaims: [] });

export const SUITES: Record<string, EvalCase[]> = {
  A01: [
    { id: "route-dealer", what: "CEO giao tìm đại lý → W02, không viết bài", check: () => rulePlan("Tìm đại lý tại Phú Thọ, Ninh Bình").workflows.some((w) => w.workflow_id === "W02") },
    { id: "route-article", what: "Viết bài có từ khóa trong ngoặc kép → W03 đúng từ khóa", check: () => rulePlan('Viết bài "cáp chống cháy cho tòa nhà"').workflows.find((w) => w.workflow_id === "W03")?.params.keyword === "cáp chống cháy cho tòa nhà" },
    { id: "plan-not-kpi", what: "Yêu cầu lập phương án marketing → hỏi lại, không chạy báo cáo KPI", check: () => { const p = rulePlan("Lập phương án marketing cho KAVIX quý 1"); return !p.workflows.some((w) => w.workflow_id === "W09") && (p.clarifications ?? []).length > 0; } },
    { id: "tech-to-a11", what: "Vướng mắc thông số kỹ thuật → giao Kỹ thuật (A11), không đẩy CEO", check: () => ownerFor("Thiếu thông số chiều dày vỏ LSZH và tiêu chuẩn IEC 60331") === "technical" && ownerFor("Thiếu thông số kỹ thuật của cáp F120") === "technical" },
    { id: "sys-error", what: "Lỗi hệ thống (HTTP 529 quá tải) nhận đúng là lỗi kỹ thuật để A01 tự thử lại", check: () => isTechnical("PROVIDER_RETRYABLE: HTTP 529 overloaded") },
    { id: "pace", what: "Chi AI 40% hạn mức khi mới qua 1/3 tháng → nhận ra đang vượt nhịp", check: () => (aiPace(800_000, 2_000_000, new Date("2026-12-11T05:00:00Z")) ?? 0) > 1.0 },
    { id: "split-goal", what: "Chia chỉ tiêu tháng 100 doanh nghiệp cho tuần 7 ngày trong tháng 31 ngày → 23", check: () => splitWeek(100, "2026-12-01", "2026-12-07") === 23 },
    { id: "no-ceo-for-config", what: "Lỗi cấu hình AI (LLM_CALL_LIMIT) → không phải việc CEO", check: () => ownerFor("Tác vụ dừng (LLM_CALL_LIMIT) vượt số lần gọi model") !== "ceo" },
  ],
  A03: [
    { id: "gsc-first", what: "Ưu tiên truy vấn thật có lượt hiển thị trên Search Console", check: () => proposeSeoKeywords("", sig([{ query: "chọn dây điện an toàn cho nhà phố", clicks: 1, impressions: 50, position: 9 }])).run?.keyword === "chọn dây điện an toàn cho nhà phố" },
    { id: "no-brand", what: "Không lấy truy vấn tên thương hiệu/công ty làm từ khóa bài", check: () => proposeSeoKeywords("", sig([{ query: "kavix cáp", clicks: 5, impressions: 80, position: 2 }])).run?.keyword !== "kavix cáp" },
    { id: "no-dup", what: "Không đề xuất trùng chủ đề đã có bài", check: () => proposeSeoKeywords("", sig([{ query: "dây điện chống cháy cho nhà ở", clicks: 1, impressions: 30, position: 8 }], ["dây điện chống cháy cho nhà ở"])).run?.keyword !== "dây điện chống cháy cho nhà ở" },
    { id: "tech-needs-claim", what: "Chủ đề kỹ thuật khi chưa có claim duyệt → không chạy (tránh tốn tiền bài bị chặn)", check: () => { const r = proposeSeoKeywords("", sig([{ query: "cáp chống cháy iec 60331 là gì", clicks: 3, impressions: 90, position: 6 }])).run; return !r || !/60331/.test(r.keyword); } },
  ],
  A07: [
    { id: "cat-pccc", what: "Nhận diện nhà thầu PCCC", check: () => guessCategory("Công ty TNHH thi công lắp đặt hệ thống PCCC Bắc Ninh") === "nha_thau_pccc" },
    { id: "cat-bms", what: "Nhận diện nhà thầu BMS", check: () => guessCategory("Công ty giải pháp BMS tòa nhà thông minh") === "nha_thau_bms" },
    { id: "cat-dealer", what: "Nhận diện đại lý vật tư điện", check: () => guessCategory("Cửa hàng vật tư điện, phân phối dây cáp điện") === "dai_ly_vat_tu_dien" || guessCategory("Cửa hàng vật tư điện, phân phối dây cáp điện") === "npp_tinh" },
    { id: "need-source", what: "Hồ sơ không có URL nguồn bị loại", check: () => normalizeCompany({ legal_name: "Công ty A", province: "Hà Nội", source_url: null } as never).problems.some((p) => p.startsWith("Thiếu")) },
    { id: "tier-a", what: "Đại lý dây cáp ở tỉnh mục tiêu, có MST + SĐT + địa chỉ → hạng A", check: () => scoreCompany({ category: "dai_ly_vat_tu_dien", province: "Bắc Ninh", description: "Phân phối dây cáp điện, vật tư điện", legal_name: "Cty TNHH Điện X", tax_code: "2300351161", domain: null, business_phone: "02223828170", address: "Bắc Ninh" } as never, ["Phân phối, bán sỉ dây cáp điện"], { primary: TARGETS, secondary: [] }).tier === "A" },
    { id: "outside-low", what: "Ngoài 5 tỉnh mục tiêu → điểm khu vực thấp", check: () => scoreCompany({ category: "dai_ly_pccc", province: "Cà Mau", description: "", legal_name: "Cty Y", tax_code: null, domain: null, business_phone: null, address: null } as never, ["Thiết bị PCCC"], { primary: TARGETS, secondary: [] }).parts.find((p) => p.part === "Khu vực")!.points <= 5 },
    { id: "fit-bms", what: "Nhà thầu BMS → gợi ý CTRL và F120", check: () => JSON.stringify(productFit("nha_thau_bms", "")) === JSON.stringify(["F120", "CTRL"]) },
    { id: "no-contact-unapproved", what: "Chưa được duyệt liên hệ → bước tiếp là xin duyệt, không gọi khách", check: () => /Duyệt/.test(companyNextAction({ tier: "A", needs_verification: false, outreach_approved: false, has_lead: false }, ["F120"])?.action ?? "") },
  ],
  A09: [
    { id: "hot-rfq", what: "RFQ PCCC ở tỉnh mục tiêu có SĐT → lead nóng", check: () => scoreLead({ lead_type: "rfq", stage: "new", province: "Hà Nội", need: "Cần báo giá cáp chống cháy cho hệ thống báo cháy 3.000 m", product_interest: null, contact_phone: "0912000000", contact_email: null, company_name: "Cty PCCC", last_activity_at: new Date() }, TARGETS).band === "nóng" },
    { id: "cold-contact", what: "Liên hệ chung, thiếu SĐT, ngoài vùng → lạnh", check: () => scoreLead({ lead_type: "contact", stage: "new", province: "Cà Mau", need: "hỏi", product_interest: null, contact_phone: null, contact_email: "a@b.vn" }, TARGETS).band === "lạnh" },
    { id: "quote-follow", what: "Đã báo giá → bước tiếp là gọi theo dõi trong 3 ngày", check: () => { const n = nextActionFor("quoted", ["F120"], true); return !!n && /theo dõi báo giá/.test(n.action) && n.dueHours === 72; } },
    { id: "sample-feedback", what: "Đã gửi mẫu → hỏi phản hồi sau 7 ngày", check: () => nextActionFor("sample", ["F120"], true)?.dueHours === 168 },
    { id: "closed-none", what: "Đã thắng/thua → không còn việc", check: () => nextActionFor("won", [], true) === null && nextActionFor("lost", [], true) === null },
    { id: "fit-from-need", what: "Nhu cầu 'cáp điều khiển BMS' → CTRL", check: () => scoreLead({ lead_type: "rfq", stage: "new", province: "Hà Nội", need: "Cáp điều khiển cho hệ thống BMS", product_interest: null, contact_phone: "09", contact_email: null }, TARGETS).product_fit.includes("CTRL") },
  ],
  A10: [
    { id: "absolute", what: "Chặn từ tuyệt đối ('tốt nhất')", check: () => runQaRules({ ...qaBase, title: "Cáp chống cháy", body: body("Cáp KAVIX tốt nhất thị trường.") }).findings.some((f) => f.rule === "R3_ABSOLUTE") },
    { id: "standard-no-claim", what: "Chặn nêu tiêu chuẩn/chứng nhận khi chưa có claim duyệt", check: () => runQaRules({ ...qaBase, title: "Cáp chống cháy", body: body("Cáp KAVIX đạt chuẩn IEC 60331 chịu lửa 120 phút.") }).verdict === "fail" },
    { id: "unknown-url", what: "Chặn link không có thật", check: () => runQaRules({ ...qaBase, title: "Cáp chống cháy", body: body("Xem [tài liệu](https://kavix.vn/khong-ton-tai/).") }).findings.some((f) => f.rule.startsWith("R5")) },
    { id: "clean-pass", what: "Bài sạch, có CTA, không thông số lạ → đạt", check: () => runQaRules({ ...qaBase, title: "Cách chọn cáp cho hệ thống báo cháy", body: body("Khi chọn cáp cho hệ thống báo cháy cần xem tiết diện, số lõi và môi trường lắp đặt.") }).verdict === "pass" },
    { id: "edit-safety", what: "Sửa theo đoạn không khớp → không áp sửa (tránh làm hỏng bài)", check: () => !applyEdits("Câu A. Câu B.", [{ find: "Câu C", replace: "x" }]).ok },
  ],
  A11: [
    { id: "foreign-number", what: "Phát hiện con số không có trong MES (ví dụ 120 phút)", check: () => numbersNotInFacts("Cáp chịu lửa 120 phút ở 950 °C", "cores 2; sheath LSZH").length > 0 },
    { id: "vn-decimal", what: "Hiểu 1,5 và 1.5 là cùng một số", check: () => numbersNotInFacts("Tiết diện 1,5 mm²", "a_total_mm2 1.5").length === 0 },
    { id: "released-only", what: "Chỉ lập claim cấu tạo từ spec đã phát hành", check: () => constructionClaim({ ...f120, spec_status: "DRAFT" } as MesProduct) === null && !!constructionClaim(f120) },
    { id: "no-test-result", what: "Claim cấu tạo không chứa kết quả thử nghiệm/thời gian chống cháy", check: () => !/120 phút|IEC|chống cháy được/i.test(constructionClaim(f120) ?? "") },
  ],
  // V2.2: bài kiểm tra cho cả 11 chức danh — tình huống thật của KAVIX, đáp án theo quy định/CEO đã chốt.
  A02: [
    { id: "no-fake-source", what: "Tin thị trường không có link trong kết quả tìm kiếm → bỏ", check: () => keepSourced({ search_results: [{ url: "https://baobacninh.vn/a", title: "a" }],
      items: [{ type: "tender", title: "Gói thầu PCCC", summary: "x", source_url: "https://khong-co.vn/a", for_agent: "A07", action: "x" }] } as never).kept.length === 0 },
    { id: "keep-real", what: "Tin có link thật trong kết quả tìm kiếm → giữ", check: () => keepSourced({ search_results: [{ url: "https://baobacninh.vn/a", title: "a" }],
      items: [{ type: "tender", title: "Gói thầu PCCC", summary: "x", source_url: "https://baobacninh.vn/a", for_agent: "A07", action: "x" }] } as never).kept.length === 1 },
    { id: "no-social", what: "Không lấy Facebook/TikTok làm nguồn thị trường", check: () => keepSourced({ search_results: [{ url: "https://facebook.com/x", title: "x" }],
      items: [{ type: "market", title: "x", summary: "x", source_url: "https://facebook.com/x", for_agent: "A01", action: "x" }] } as never).kept.length === 0 },
  ],
  A04: [
    { id: "remove-std", what: "Câu nêu tiêu chuẩn không có claim bị bỏ, câu khác giữ nguyên", check: () => {
      const b2 = "Cáp đạt chuẩn BS 6387 CWZ. Cáp có vỏ màu cam dễ nhận biết.";
      const r = autoFix(b2, [{ rule: "R1_STANDARD_NO_CLAIM", severity: "fail", message: "x", excerpt: "BS 6387" }], { text: "Nhận báo giá", url: null });
      return !r.includes("BS 6387") && r.includes("vỏ màu cam"); } },
    { id: "utm", what: "Link CTA gắn đúng mã chiến dịch SEO", check: () => withUtm("https://kavix.vn/lien-he/", "seo-kmc-t12")!.endsWith("utm_campaign=seo-kmc-t12") },
    { id: "claim-copy-ok", what: "Câu chép đúng số trong claim đã duyệt không bị coi là bịa", check: () => matchesApprovedClaim("750 °C trong 120 phút", "đạt IEC 60331-21 ở 750 °C trong 120 phút") },
    { id: "edits-all-or-none", what: "Sửa theo đoạn: thiếu một đoạn → không áp gì", check: () => !applyEdits("a b c", [{ find: "a", replace: "x" }, { find: "zzz", replace: "y" }]).ok },
  ],
  A05: [
    { id: "no-new-number", what: "Kịch bản video không được thêm số ngoài bài gốc", check: () => numbersNotInFacts("Cáp chịu 950 °C", "Thử 750 °C trong 120 phút").length > 0 },
    { id: "same-number-ok", what: "Dùng lại số của bài gốc là hợp lệ", check: () => numbersNotInFacts("Thử ở 750 °C trong 120 phút", "Thử 750 °C trong 120 phút").length === 0 },
  ],
  A06: [
    { id: "no-new-number", what: "Bài Facebook không thêm số liệu ngoài bài gốc", check: () => numbersNotInFacts("Bảo hành 25 năm", "Cáp F120 thử 750 °C, 120 phút").length > 0 },
    { id: "same-number-ok", what: "Tóm tắt đúng số liệu bài gốc là hợp lệ", check: () => numbersNotInFacts("120 phút ở 750 °C", "Cáp F120 thử 750 °C, 120 phút").length === 0 },
  ],
  A08: [
    { id: "spend-no-lead", what: "Chi ≥ 50% ngân sách mà 0 lead → phát hiện và trình CEO (ads_change)", check: () => {
      const f = { budget_vnd: 2_000_000, spend_vnd: 1_200_000, leads: 0, target_leads: 40, start_date: "2026-11-25", end_date: "2026-12-15", target_cpl_vnd: null, cpl_vnd: null,
        lead_to_qualified: null, qualified: 0, qualified_to_rfq: null, rfq: 0, rfq_to_order: null, orders: 0, name: "Meta F120" } as unknown as CampaignFunnel;
      const issues = diagnoseCampaign(f, new Date("2026-12-07T01:00:00Z"));
      return issues.some((i) => i.reason === "spend_no_leads") && optimizationActions(f, issues).some((a) => a.needs_ceo && a.approval === "ads_change"); } },
    { id: "na-not-zero", what: "Chưa có chi tiêu → không kết luận CPL cao (N/A, không phải 0)", check: () => {
      const f = { budget_vnd: 0, spend_vnd: null, leads: 3, target_leads: null, start_date: "2026-12-01", end_date: null, target_cpl_vnd: 200000, cpl_vnd: null,
        lead_to_qualified: null, qualified: 0, qualified_to_rfq: null, rfq: 0, rfq_to_order: null, orders: 0, name: "SEO" } as unknown as CampaignFunnel;
      return !diagnoseCampaign(f, new Date("2026-12-07T01:00:00Z")).some((i) => i.reason === "cpl_high"); } },
  ],

};

export function runSuite(agentId: string): EvalResult {
  const cases = SUITES[agentId] ?? [];
  const details = cases.map((c) => { try { return { id: c.id, what: c.what, ok: !!c.check() }; } catch (e) { return { id: c.id, what: c.what, ok: false, error: (e as Error).message.slice(0, 200) }; } });
  const total = cases.reduce((s, c) => s + (c.weight ?? 1), 0);
  const got = cases.reduce((s, c, i) => s + (details[i].ok ? (c.weight ?? 1) : 0), 0);
  const score = total ? Math.round((100 * got) / total) : 0;
  return { agent_id: agentId, score, passed: score >= PASS_MARK, cases: cases.length, details };
}

/** Chạy toàn bộ bộ kiểm tra (0 đồng, không gọi AI) và ghi kết quả. Engine chạy 1 lần/tuần hoặc khi đổi phiên bản bộ đề. */
export async function runAllEvals(c: PoolClient, orgId: string): Promise<EvalResult[]> {
  const res = Object.keys(SUITES).map(runSuite);
  for (const r of res) {
    await c.query("insert into kmc.agent_evals (org_id, agent_id, suite_version, score, passed, cases, details, cost_vnd) values ($1,$2,$3,$4,$5,$6,$7,0)",
      [orgId, r.agent_id, SUITE_VERSION, r.score, r.passed, r.cases, JSON.stringify(r.details)]);
  }
  return res;
}

/** Chức danh có kết quả kiểm tra mới nhất KHÔNG đạt → engine không giao việc tự động cho chức danh đó. */
export async function failingAgents(c: PoolClient): Promise<string[]> {
  return (await c.query(`select agent_id from (select distinct on (agent_id) agent_id, passed from kmc.agent_evals where kind = 'rule' order by agent_id, run_at desc) x where not passed`)).rows.map((r) => r.agent_id as string);
}

// V2.2: A07 tự tìm doanh nghiệp — kiểm chứng nguồn, MST, đối thủ (lỗi thật của lần chạy 07/12).
SUITES.A07.push(
  { id: "tax-is-phone", what: "MST trùng đuôi SĐT công ty → bỏ MST", check: () => validTaxCode("0439955256", "02439955256") === null },
  { id: "maker-is-competitor", what: "Nhà sản xuất dây cáp → không phải khách", check: () => looksLikeCableMaker("Công ty TNHH Dây và Cáp điện Lucky Sun", "Nhà sản xuất dây cáp điện") },
  { id: "unsourced-dropped", what: "Doanh nghiệp không có link trong kết quả tìm kiếm → bỏ", check: () => keepVerifiable({ search_results: [], companies: [{ legal_name: "Công ty TNHH An Bình", province: "Hà Nội", category: "npp_tinh", evidence: "phân phối điện", source_url: "https://x.vn/a", approach: "x" }] } as never, "Hà Nội").rows.length === 0 },
);
