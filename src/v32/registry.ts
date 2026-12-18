/* KMC V3.2 — Danh mục năng lực (Capability Registry) của A01.
   A01 chỉ được lập kế hoạch bằng những năng lực có trong danh mục này. Mỗi năng lực ghi: thuộc mảng nào, ai làm, làm bằng cách nào,
   cần quyền gì, tốn khoảng bao nhiêu, đang thiếu điều kiện gì (kiểm tra trực tiếp trên hệ thống mỗi lần lập kế hoạch).
   Thêm năng lực mới = thêm một dòng ở đây + một executor trong brain.ts. Không có trong danh mục thì A01 phải nói rõ là chưa làm được. */
import type { PoolClient } from "pg";
import { gadsConfigFromEnv } from "@/v31/ads/google";
import { metaAdsConfigFromEnv } from "@/v31/ads/meta";
import { killSwitchActive } from "@/core/control";

/** Mảng nghiệp vụ. Dùng để kiểm tra kế hoạch có khớp mục tiêu CEO không (ví dụ: việc quảng cáo không được thành việc viết bài). */
export type Domain =
  | "google_ads" | "meta_ads" | "seo_content" | "social" | "dealer" | "market" | "technical" | "sales" | "reporting" | "strategy" | "ops" | "design" | "memory";

export type Kind = "workflow" | "ad_action" | "read" | "requeue" | "human" | "memory" | "ads_research";
export type Permission = "auto" | "ceo_approval" | "human";

export interface Capability {
  id: string;
  label: string;
  domains: Domain[];
  kind: Kind;
  agent: string;                 // A01..A11, SYS (code), hoặc vai trò người (Sales, CEO, Thiết kế, Kỹ thuật BMT)
  permission: Permission;
  /** Tham số A01 phải điền (tên → mô tả). */
  params: Record<string, string>;
  required?: string[];
  workflow?: string;
  estCostVnd: number;            // chi phí AI ước tính của cả chuỗi (không gồm tiền quảng cáo)
  outcome: string;               // kết quả đo được khi xong
  note?: string;
}

const C = (x: Capability) => x;

export const CAPABILITIES: Capability[] = [
  // ---- Quảng cáo (đọc số thật, đề xuất thay đổi; tăng chi luôn qua CEO duyệt, giảm chi tự làm) ----
  C({ id: "ads.report", label: "Đọc hiệu quả quảng cáo Google + Facebook theo kỳ (chi, bấm, lead, lead đủ điều kiện, đơn, ROAS)", domains: ["google_ads", "meta_ads", "reporting"], kind: "read", agent: "SYS", permission: "auto",
    params: { period: "hom-nay | hom-qua | 7-ngay | tuan-truoc | thang-nay | 30-ngay" }, estCostVnd: 0, outcome: "Bảng số liệu thật tại /ads/bao-cao" }),
  C({ id: "ads.google.enable", label: "Bật chạy một chiến dịch Google Ads đang tạm dừng (có thể kèm ngân sách ngày)", domains: ["google_ads"], kind: "ad_action", agent: "SYS", permission: "ceo_approval",
    params: { campaign_id: "mã chiến dịch Google (lấy từ danh sách chiến dịch)", daily_budget_vnd: "ngân sách ngày (đ), bỏ trống = giữ nguyên" }, required: ["campaign_id"], estCostVnd: 0, outcome: "Chiến dịch ENABLED sau khi CEO duyệt, chi trong trần ngày/tháng" }),
  C({ id: "ads.google.set_budget", label: "Đổi ngân sách ngày chiến dịch Google (tăng cần CEO duyệt, giảm tự làm)", domains: ["google_ads"], kind: "ad_action", agent: "SYS", permission: "ceo_approval",
    params: { campaign_id: "mã chiến dịch Google", daily_budget_vnd: "ngân sách ngày mới (đ)" }, required: ["campaign_id", "daily_budget_vnd"], estCostVnd: 0, outcome: "Ngân sách ngày mới có hiệu lực" }),
  C({ id: "ads.google.pause", label: "Tạm dừng chiến dịch Google (giảm chi, tự làm ngay)", domains: ["google_ads"], kind: "ad_action", agent: "SYS", permission: "auto",
    params: { campaign_id: "mã chiến dịch Google" }, required: ["campaign_id"], estCostVnd: 0, outcome: "Chiến dịch PAUSED" }),
  C({ id: "ads.google.negative", label: "Thêm từ khóa phủ định cho chiến dịch Google (cắt chi lãng phí, tự làm)", domains: ["google_ads"], kind: "ad_action", agent: "SYS", permission: "auto",
    params: { campaign_id: "mã chiến dịch Google", text: "cụm từ phủ định" }, required: ["campaign_id", "text"], estCostVnd: 0, outcome: "Từ khóa phủ định đã thêm" }),
  C({ id: "ads.google.create_f120", label: "Tạo chiến dịch Google tìm kiếm F120 (mẫu từ khóa sát sản phẩm, trang đích báo giá F120) ở trạng thái TẠM DỪNG", domains: ["google_ads"], kind: "ad_action", agent: "SYS", permission: "ceo_approval",
    params: { daily_budget_vnd: "ngân sách ngày (đ)", max_cpc_vnd: "giá thầu tối đa mỗi lượt bấm (đ), bỏ trống = mặc định 6.000" }, estCostVnd: 0, outcome: "Chiến dịch tạo xong, tạm dừng, chờ CEO duyệt bật" }),
  C({ id: "ads.google.keyword_research", label: "Nghiên cứu từ khóa bằng số tìm kiếm thật (Google Keyword Planner) rồi lập 4 chiến dịch thử 60/25/10/5", domains: ["google_ads"], kind: "ads_research", agent: "P3", permission: "auto",
    params: {}, estCostVnd: 0, outcome: "Bảng từ khóa thật + đề xuất chiến dịch chờ CEO duyệt", note: "Cần quyền Google Ads API mức Basic" }),
  C({ id: "ads.meta.enable", label: "Bật chạy chiến dịch/nhóm quảng cáo Facebook đang tạm dừng", domains: ["meta_ads"], kind: "ad_action", agent: "SYS", permission: "ceo_approval",
    params: { campaign_id: "mã chiến dịch hoặc nhóm Facebook", daily_budget_vnd: "ngân sách ngày (đ), bỏ trống = giữ nguyên" }, required: ["campaign_id"], estCostVnd: 0, outcome: "ACTIVE sau khi CEO duyệt" }),
  C({ id: "ads.meta.set_budget", label: "Đổi ngân sách ngày nhóm quảng cáo Facebook (tăng cần CEO duyệt, giảm tự làm)", domains: ["meta_ads"], kind: "ad_action", agent: "SYS", permission: "ceo_approval",
    params: { campaign_id: "mã nhóm quảng cáo Facebook", daily_budget_vnd: "ngân sách ngày mới (đ)" }, required: ["campaign_id", "daily_budget_vnd"], estCostVnd: 0, outcome: "Ngân sách mới có hiệu lực" }),
  C({ id: "ads.meta.pause", label: "Tạm dừng chiến dịch/nhóm/mẫu quảng cáo Facebook (giảm chi, tự làm ngay)", domains: ["meta_ads"], kind: "ad_action", agent: "SYS", permission: "auto",
    params: { campaign_id: "mã chiến dịch/nhóm/mẫu Facebook" }, required: ["campaign_id"], estCostVnd: 0, outcome: "PAUSED" }),

  // ---- Nội dung, website, mạng xã hội ----
  C({ id: "content.seo_article", label: "Viết 1 bài SEO kỹ thuật lên kavix.vn: chọn từ khóa → nghiên cứu nguồn → viết → QA → gửi duyệt/đăng", domains: ["seo_content"], kind: "workflow", workflow: "W03", agent: "A03→A02→A04→A10", permission: "auto",
    params: { keyword: "từ khóa mục tiêu", audience: "nha_thau | dai_ly | chu_nha", product_sku: "mã dòng sản phẩm nếu bài về sản phẩm", ceo_note: "chỉ đạo riêng" }, required: ["keyword"], estCostVnd: 6000, outcome: "Bài đã duyệt/đăng, theo dõi hiển thị Search Console" }),
  C({ id: "content.fix_stuck", label: "Gỡ việc nội dung bị kẹt (QA không đạt, chờ sửa, lỗi): chạy lại bước bị kẹt kèm chỉ đạo sửa cụ thể", domains: ["seo_content", "ops"], kind: "requeue", agent: "A04/A10", permission: "auto",
    params: { scope: "content (bài viết) | all (mọi việc kẹt)", instruction: "chỉ đạo sửa gửi cho Agent" }, required: ["instruction"], estCostVnd: 3000, outcome: "Việc kẹt chạy lại, qua QA hoặc báo rõ lỗi còn lại" }),
  C({ id: "social.facebook_post", label: "Soạn 1 bài Facebook từ bài đã đăng trên kavix.vn, kiểm luật, đăng theo lịch (CEO đã ủy quyền tự duyệt)", domains: ["social"], kind: "workflow", workflow: "W24", agent: "A06", permission: "auto",
    params: { url: "link bài nguồn (bỏ trống = tự chọn)", ceo_note: "chỉ đạo riêng" }, estCostVnd: 1500, outcome: "Bài đăng trên trang Kavix Việt Nam" }),
  C({ id: "social.repurpose", label: "Tái sử dụng 1 bài đã đăng thành nội dung Facebook, Zalo, kịch bản video ngắn", domains: ["social", "seo_content"], kind: "workflow", workflow: "W18", agent: "A06", permission: "auto",
    params: { content_item_id: "mã bài đã đăng" }, required: ["content_item_id"], estCostVnd: 1500, outcome: "Bộ nội dung đa kênh chờ dùng" }),

  // ---- Đại lý, nhà thầu, thị trường ----
  C({ id: "dealer.discover", label: "Tìm 6–10 doanh nghiệp thật (đại lý / nhà thầu PCCC, M&E, ELV) ở 1 tỉnh trên web, có nguồn, chấm điểm, giao Sales", domains: ["dealer", "sales"], kind: "workflow", workflow: "W15", agent: "A07", permission: "auto",
    params: { province: "tỉnh", category: "dai_ly_pccc | nha_thau_pccc | nha_thau_me | nha_thau_bms | npp_tinh | dai_ly_vat_tu_dien" }, estCostVnd: 3500, outcome: "Hồ sơ doanh nghiệp có nguồn trong CRM" }),
  C({ id: "dealer.verify", label: "Xác minh hồ sơ doanh nghiệp qua trang đăng ký (MST, tên)", domains: ["dealer"], kind: "workflow", workflow: "W21", agent: "A07", permission: "auto",
    params: {}, estCostVnd: 1500, outcome: "Hồ sơ chuyển trạng thái đã xác minh" }),
  C({ id: "dealer.crm_shortlist", label: "Lọc, chấm điểm doanh nghiệp đã có trong CRM theo tỉnh, đề xuất phân công Sales", domains: ["dealer", "sales"], kind: "workflow", workflow: "W02", agent: "A07→A10→A01", permission: "auto",
    params: { provinces: "danh sách tỉnh" }, estCostVnd: 500, outcome: "Danh sách ưu tiên cho Sales" }),
  C({ id: "market.scan", label: "Tìm dự án, gói thầu PCCC/M&E, động thái đối thủ, quy chuẩn mới trên web (có nguồn)", domains: ["market", "dealer"], kind: "workflow", workflow: "W19", agent: "A02", permission: "auto",
    params: { request: "câu hỏi nghiên cứu cụ thể" }, required: ["request"], estCostVnd: 4000, outcome: "Tín hiệu thị trường có nguồn, gợi ý tỉnh × nhóm khách" }),
  C({ id: "market.research_urls", label: "Nghiên cứu từ danh sách URL cụ thể (đối thủ, trang ngành)", domains: ["market"], kind: "workflow", workflow: "W01", agent: "A02→A10→A01", permission: "auto",
    params: { urls: "danh sách URL", question: "câu hỏi" }, required: ["urls"], estCostVnd: 3000, outcome: "Bản nghiên cứu có nguồn" }),

  // ---- Kỹ thuật, bán hàng ----
  C({ id: "tech.answer", label: "Trả lời câu hỏi kỹ thuật cáp KAVIX từ dữ liệu MES/claim đã duyệt (hồ sơ kỹ thuật cho nhà thầu)", domains: ["technical", "sales"], kind: "workflow", workflow: "W11", agent: "A11", permission: "auto",
    params: { question: "câu hỏi kỹ thuật", product_code: "mã sản phẩm nếu có" }, required: ["question"], estCostVnd: 2000, outcome: "Câu trả lời có mã sản phẩm + phiên bản spec" }),
  C({ id: "sales.consult_plan", label: "Lập phương án tư vấn + nháp tin nhắn cho 1 lead (Sales tự gửi)", domains: ["sales"], kind: "workflow", workflow: "W17", agent: "A09", permission: "auto",
    params: { lead_id: "mã lead" }, required: ["lead_id"], estCostVnd: 1500, outcome: "Phương án tư vấn trong CRM" }),
  C({ id: "sales.followup", label: "Nhắc Sales các lead quá hạn phản hồi (theo SLA nóng 15 phút / ấm 2 giờ / lạnh 24 giờ)", domains: ["sales"], kind: "read", agent: "SYS", permission: "auto",
    params: {}, estCostVnd: 0, outcome: "Sales nhận nhắc việc" }),

  // ---- Báo cáo, chiến lược ----
  C({ id: "report.ceo_daily", label: "Lập báo cáo KPI đầy đủ cho CEO (lead, báo giá, truy cập, chi phí)", domains: ["reporting"], kind: "workflow", workflow: "W09", agent: "A10→A01", permission: "auto",
    params: {}, estCostVnd: 500, outcome: "Báo cáo trên trang chủ" }),
  C({ id: "strategy.90d", label: "Viết chiến lược marketing 90 ngày từ số liệu thật", domains: ["strategy"], kind: "workflow", workflow: "W22", agent: "A01", permission: "auto",
    params: { quarter_start: "ngày bắt đầu kỳ YYYY-MM-DD" }, required: ["quarter_start"], estCostVnd: 15000, outcome: "Văn bản chiến lược trong Kế hoạch" }),

  // ---- Người làm, ghi nhớ ----
  C({ id: "human.task", label: "Giao việc cho người (Sales, CEO, Kỹ thuật BMT, người thiết kế) kèm hạn và kết quả cần có. KMC không có người quản trị web", domains: ["ops", "design", "sales", "technical"], kind: "human", agent: "Người", permission: "human",
    params: { role: "sales | ceo | marketing | ky_thuat | thiet_ke", what: "việc cần làm", due: "hạn", deliverable: "kết quả cần có" }, required: ["role", "what"], estCostVnd: 0, outcome: "Việc được giao, theo dõi đến khi xong" }),
  C({ id: "memory.remember", label: "Ghi nhớ quyết định / chỉ đạo lâu dài của CEO để áp dụng cho các quyết định sau", domains: ["memory"], kind: "memory", agent: "A01", permission: "auto",
    params: { kind: "decision | principle | strategy", text: "nội dung" }, required: ["text"], estCostVnd: 0, outcome: "Lưu trong bộ nhớ điều hành" }),
];

export const capabilityById = (id: string) => CAPABILITIES.find((c) => c.id === id) ?? null;

export interface CapStatus { id: string; available: boolean; reason?: string }

/** Kiểm tra điều kiện thật của từng năng lực ngay lúc lập kế hoạch (kết nối, quyền API, agent bật, dừng khẩn cấp). */
export async function capabilityStatus(c: PoolClient, env: Record<string, string | undefined> = process.env): Promise<Record<string, CapStatus>> {
  const enabled = new Set((await c.query("select agent_id from kmc.agent_configs where is_current and enabled")).rows.map((r) => r.agent_id as string));
  const setting = async (k: string) => (await c.query("select value from kmc.org_settings where key = $1", [k])).rows[0]?.value ?? null;
  const kw = (await setting("kw_research_last")) as { error?: string | null } | null;
  const adsKill = await killSwitchActive(c, "ads").catch(() => ({ active: false }));
  const google = gadsConfigFromEnv(env), meta = metaAdsConfigFromEnv(env);
  const out: Record<string, CapStatus> = {};
  for (const cap of CAPABILITIES) {
    let reason: string | undefined;
    if (cap.id.startsWith("ads.google") && !google) reason = "Chưa cấu hình kết nối Google Ads trên máy chủ";
    else if (cap.id.startsWith("ads.meta") && !meta) reason = "Chưa có mã quản lý quảng cáo Meta trên máy chủ";
    else if (cap.id.startsWith("ads.meta") && meta && !meta.canWrite && cap.kind === "ad_action") reason = "Mã Meta chỉ có quyền đọc";
    else if (cap.id === "ads.google.keyword_research" && kw?.error && /explorer|basic|not allowed|PERMISSION/i.test(kw.error)) reason = "Google chưa cấp quyền Basic cho API (đang ở mức Explorer) nên chưa đọc được số tìm kiếm thật";
    else if (cap.kind === "ad_action" && adsKill.active && cap.permission !== "auto") reason = "Quảng cáo đang bị dừng khẩn cấp";
    else if (cap.kind === "workflow") {
      const agents = cap.agent.split(/→|\//).map((a) => a.trim()).filter((a) => /^A\d\d$/.test(a));
      const off = agents.filter((a) => !enabled.has(a));
      if (off.length) reason = `Agent chưa bật: ${off.join(", ")}`;
    }
    out[cap.id] = { id: cap.id, available: !reason, reason };
  }
  return out;
}

/** Danh mục gọn để đưa vào prompt (≈ 2.500 token, cache được vì ít đổi). */
export function catalogText(status?: Record<string, CapStatus>): string {
  return CAPABILITIES.map((c) => {
    const st = status?.[c.id];
    const p = Object.entries(c.params).map(([k, v]) => `${k}${c.required?.includes(k) ? "*" : ""}: ${v}`).join("; ");
    return `- ${c.id} [${c.domains.join(",")}] ${c.label}. Ai làm: ${c.agent}. Quyền: ${c.permission === "auto" ? "A01 tự làm" : c.permission === "ceo_approval" ? "CEO duyệt trước khi có hiệu lực" : "người làm"}. Tham số: ${p || "không"}. Chi phí AI ~${c.estCostVnd} đ. Kết quả: ${c.outcome}.${c.note ? ` Lưu ý: ${c.note}.` : ""}${st && !st.available ? ` ĐANG KHÔNG DÙNG ĐƯỢC: ${st.reason}.` : ""}`;
  }).join("\n");
}
