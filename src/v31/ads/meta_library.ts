/* V3.1 — Chiến dịch Facebook Lead Ads "B — Tạo khách hàng, nhóm Nhà thầu PCCC / M&E" (docs/v31/03), CEO duyệt làm 10/12/2026 23:06.
   Chỉ ảnh THẬT nhà máy BMT (Drive "Marketing KAVIX", chụp 10/12/2026), không ảnh AI. Chỉ điểm có bằng chứng.
   Không hứa gửi mẫu (chưa có chính sách mẫu); nhóm Đại lý chưa chạy (chưa có chính sách đại lý). */
import type { MetaLeadAdsPlan } from "./meta";
import { LANDING_F120 } from "./library";

export const META_F120_DEFAULTS = { dailyBudgetVnd: 33_000 };
const IMG_LINE = "https://kavix.vn/wp-content/uploads/2026/12/Day-chuyen-boc-cap-tai-nha-may-BMT-Hung-Yen.jpg";
const IMG_PANEL = "https://kavix.vn/wp-content/uploads/2026/12/Kiem-soat-day-chuyen-boc-cap-tai-nha-may-BMT.jpg";

export function f120LeadAdsPlan(opts: { dailyBudgetVnd?: number } = {}): MetaLeadAdsPlan {
  return {
    type: "lead_ads",
    name: "KAVIX — Cáp tín hiệu PCCC F120 — Lead Ads nhà thầu",
    dailyBudgetVnd: opts.dailyBudgetVnd ?? META_F120_DEFAULTS.dailyBudgetVnd,
    ageMin: 23, ageMax: 60, countries: ["VN"],
    form: {
      name: "KAVIX F120 — Nhận báo giá (KMC)",
      questions: [
        { type: "FULL_NAME" }, { type: "PHONE" }, { type: "COMPANY_NAME" },
        { type: "CUSTOM", key: "ban_la", label: "Anh/chị là", options: [
          { key: "nha_thau", value: "Nhà thầu" }, { key: "dai_ly", value: "Đại lý" }, { key: "npp", value: "Nhà phân phối" },
          { key: "chu_dau_tu", value: "Chủ đầu tư" }, { key: "tu_van", value: "Tư vấn thiết kế" }] },
        { type: "CUSTOM", key: "tinh_thanh", label: "Tỉnh/thành công trình" },
        { type: "CUSTOM", key: "nhu_cau", label: "Anh/chị cần", options: [
          { key: "bao_gia", value: "Báo giá" }, { key: "catalogue", value: "Catalogue, thông số" }, { key: "hop_tac", value: "Hợp tác" }] },
        { type: "CUSTOM", key: "du_an", label: "Tên dự án (nếu có)" },
        { type: "CUSTOM", key: "so_luong", label: "Cỡ cáp và khối lượng dự kiến (mét)" },
      ],
      privacyUrl: "https://kavix.vn/chinh-sach-quyen-rieng-tu/", privacyText: "Chính sách quyền riêng tư KAVIX",
      thankYouTitle: "Cảm ơn anh/chị", thankYouBody: "KAVIX sẽ gọi lại và gửi báo giá trong 2 giờ làm việc.", websiteUrl: LANDING_F120,
    },
    ads: [
      {
        name: "B1 Báo giá — ảnh dây chuyền BMT", imageUrl: IMG_LINE, link: LANDING_F120, cta: "GET_QUOTE",
        headline: "Báo giá cáp tín hiệu PCCC KAVIX F120", description: "Cuộn 500 m · cỡ 2x0,75 đến 2x2,5 mm²",
        message: "Cáp tín hiệu chống cháy KAVIX F120 cho hệ thống báo cháy, sản xuất tại nhà máy BMT Cable, Hưng Yên.\n"
          + "• Thiết kế theo IEC 60331-21 (750 °C / 120 phút); mẫu 2x1,5 mm² đã thử đạt tại QUATEST 1\n"
          + "• Màn chắn AL/PET + dây thoát nhiễu, vỏ LSZH ít khói\n"
          + "• Báo giá trong 2 giờ làm việc, giao hàng kèm giấy chứng nhận chất lượng (CQ)\n"
          + "Để lại thông tin để nhận báo giá theo khối lượng công trình.",
      },
      {
        name: "B2 Hồ sơ kỹ thuật — ảnh vận hành dây chuyền", imageUrl: IMG_PANEL, link: LANDING_F120, cta: "GET_QUOTE",
        headline: "Cáp báo cháy chống cháy, chống nhiễu F120", description: "Nhà thầu PCCC, M&E nhận báo giá và hồ sơ kỹ thuật",
        message: "Nhà thầu PCCC, M&E cần cáp tín hiệu chống cháy cho hệ thống báo cháy?\n"
          + "KAVIX F120: ruột đồng bện mềm, cách điện Silicone, màn chắn AL/PET và dây thoát nhiễu, vỏ LSZH. Đủ cỡ 2x0,75 / 1,0 / 1,5 / 2,5 mm².\n"
          + "Để lại thông tin, KAVIX gửi báo giá và hồ sơ kỹ thuật trình duyệt vật tư trong 2 giờ làm việc.",
      },
    ],
  };
}

export function leadAdsSummary(p: MetaLeadAdsPlan): string {
  return `"${p.name}": Facebook (bảng tin), Việt Nam, ${p.ageMin}–${p.ageMax} tuổi; form ${p.form.questions.length} ô gửi thẳng về CRM; ${p.ads.length} mẫu quảng cáo ảnh thật nhà máy BMT; ngân sách ${p.dailyBudgetVnd.toLocaleString("vi-VN")} đ/ngày. Tạo ở trạng thái TẠM DỪNG, chưa chi tiền.`;
}
