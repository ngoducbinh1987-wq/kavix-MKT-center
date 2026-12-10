/* V3.1 — Thư viện quảng cáo đã duyệt (docs/v31/03), dạng dữ liệu để tạo chiến dịch.
   CEO 10/12/2026 22:47: trỏ về trang đích /bao-gia-cap-tin-hieu-chong-chay/, bỏ nhóm Đại lý (chưa có chính sách đại lý).
   Chỉ dùng điểm có bằng chứng: thiết kế theo IEC 60331-21; CHỈ mẫu 2x1,5 mm² có phiếu QUATEST 1; báo giá trong 2 giờ làm việc; giao kèm CQ.
   Không ghi số điện thoại, giá, "tốt nhất/hàng đầu/tuyệt đối" trong quảng cáo. */
import type { SearchCampaignPlan } from "./google";

export const LANDING_F120 = "https://kavix.vn/bao-gia-cap-tin-hieu-chong-chay/";
export const VIETNAM_GEO = "geoTargetConstants/2704";
export const VIETNAMESE_LANG = "languageConstants/1040";

/** Mặc định CEO có thể đổi trên trang Quảng cáo trước khi gửi duyệt. */
export const F120_DEFAULTS = { dailyBudgetVnd: 33_000, maxCpcVnd: 6_000 };

export function f120SearchPlan(opts: { dailyBudgetVnd?: number; maxCpcVnd?: number } = {}): SearchCampaignPlan {
  return {
    name: "KAVIX — Cáp tín hiệu PCCC F120 — Search",
    dailyBudgetVnd: opts.dailyBudgetVnd ?? F120_DEFAULTS.dailyBudgetVnd,
    maxCpcVnd: opts.maxCpcVnd ?? F120_DEFAULTS.maxCpcVnd,
    finalUrl: LANDING_F120,
    finalUrlSuffix: "utm_source=google&utm_medium=cpc&utm_campaign=kavix-f120-search&utm_id={campaignid}",
    geoTargetConstants: [VIETNAM_GEO],
    languageConstants: [VIETNAMESE_LANG],
    negatives: ["tuyển dụng", "việc làm", "miễn phí", "tải về", "pdf", "luận văn", "giáo trình", "cáp mạng", "cáp quang", "cáp điện thoại", "sửa chữa", "thanh lý", "cáp cũ"],
    adGroups: [
      {
        name: "G1 Cáp tín hiệu PCCC",
        keywords: [
          { text: "cáp tín hiệu pccc", match: "PHRASE" },
          { text: "cáp tín hiệu chống cháy", match: "PHRASE" },
          { text: "cáp tín hiệu chống cháy chống nhiễu", match: "PHRASE" },
          { text: "dây tín hiệu báo cháy", match: "PHRASE" },
        ],
        headlines: [
          "Cáp Tín Hiệu PCCC KAVIX", "Cáp Tín Hiệu Chống Cháy F120", "Chống Nhiễu AL/PET + Drain", "Vỏ LSZH Ít Khói",
          "Cách Điện Silicone", "Thiết Kế Theo IEC 60331-21", "Thiết Kế 750°C / 120 Phút", "Sản Xuất Tại Nhà Máy BMT",
          "Đủ Cỡ 0,75 Đến 2,5 mm2", "Báo Giá Trong 2 Giờ Làm Việc", "Giao Hàng Kèm CQ",
        ],
        descriptions: [
          "Cáp tín hiệu chống cháy F120 cho hệ thống báo cháy. Gửi yêu cầu để nhận báo giá.",
          "Cách điện Silicone, màn chắn AL/PET, vỏ LSZH. Mẫu 2x1,5 mm2 đã thử tại QUATEST 1.",
          "Sản xuất tại nhà máy BMT Cable, Hưng Yên. Cuộn 500 m, giao hàng kèm CQ.",
          "Để lại số điện thoại, KAVIX gọi lại và báo giá trong 2 giờ làm việc.",
        ],
        path1: "cap-pccc", path2: "bao-gia",
      },
      {
        name: "G2 Cáp báo cháy theo cỡ",
        keywords: [
          { text: "cáp báo cháy 2x1.5", match: "PHRASE" },
          { text: "cáp báo cháy 2x1.0", match: "PHRASE" },
          { text: "cáp báo cháy 2x2.5", match: "PHRASE" },
          { text: "cáp báo cháy chống cháy", match: "PHRASE" },
          { text: "cáp chống cháy 2x1.5", match: "PHRASE" },
        ],
        headlines: [
          "Cáp Báo Cháy 2x1,5 KAVIX", "Cáp Báo Cháy Chống Cháy F120", "Mẫu 2x1,5 Đã Thử QUATEST 1", "Cỡ 2x0,75 / 1,0 / 1,5 / 2,5",
          "Cáp Báo Cháy Chống Nhiễu", "Báo Giá Theo Cỡ Và Khối Lượng", "Có Hồ Sơ Kỹ Thuật", "Báo Giá Trong 2 Giờ Làm Việc",
        ],
        descriptions: [
          "Cáp báo cháy F120-KV15S2LZ 2x1,5 mm2 đã thử tại QUATEST 1 theo IEC 60331-21.",
          "Đủ cỡ 2x0,75 đến 2x2,5 mm2, ruột đồng bện mềm. Gửi khối lượng để nhận báo giá.",
          "Sản xuất tại nhà máy BMT Cable, Hưng Yên. Giao hàng kèm giấy chứng nhận chất lượng CQ.",
        ],
        path1: "cap-bao-chay", path2: "bao-gia",
      },
      {
        name: "G3 Báo giá / nhà cung cấp",
        keywords: [
          { text: "giá cáp tín hiệu báo cháy", match: "PHRASE" },
          { text: "báo giá cáp chống cháy", match: "PHRASE" },
          { text: "nhà cung cấp cáp pccc", match: "PHRASE" },
          { text: "cáp pccc cho công trình", match: "PHRASE" },
        ],
        headlines: [
          "Báo Giá Cáp Tín Hiệu PCCC", "Báo Giá Trong 2 Giờ Làm Việc", "Sản Xuất Tại Nhà Máy BMT", "Nhà Cung Cấp Cáp PCCC",
          "Báo Giá Theo Khối Lượng", "Giao Cuộn 500 m, Kèm CQ", "Tư Vấn Chọn Cáp Cho Dự Án",
        ],
        descriptions: [
          "Gửi cỡ cáp và khối lượng. KAVIX báo giá trong 2 giờ làm việc, kèm hồ sơ kỹ thuật.",
          "Cáp tín hiệu chống cháy F120 sản xuất tại Việt Nam. Hỗ trợ hồ sơ trình duyệt vật tư.",
        ],
        path1: "cap-pccc", path2: "bao-gia",
      },
    ],
  };
}

/** Tóm tắt một dòng cho phiếu duyệt CEO. */
export function planSummary(p: SearchCampaignPlan): string {
  const kw = p.adGroups.reduce((n, g) => n + g.keywords.length, 0);
  return `"${p.name}": Google Search, Việt Nam, tiếng Việt; ${p.adGroups.length} nhóm, ${kw} từ khóa; ngân sách ${p.dailyBudgetVnd.toLocaleString("vi-VN")} đ/ngày; giá tối đa ${p.maxCpcVnd.toLocaleString("vi-VN")} đ/lượt bấm; trang đích ${p.finalUrl}. Tạo ở trạng thái TẠM DỪNG, chưa chi tiền.`;
}
