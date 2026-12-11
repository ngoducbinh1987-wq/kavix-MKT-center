/* V3.1 — Nội dung chiến dịch tin nhắn "Cáp chống cháy KAVIX — nhà thầu & NCC PCCC" (CEO giao 11/12/2026 11:40).
   Chỉ điểm có bằng chứng: thử nghiệm QUATEST 1 (IEC 60331-21, 750 °C / 120 phút, mẫu 2×1,5 mm², phiếu 26/TN2/3390-01, -02),
   báo giá trong 2 giờ làm việc, CQ mỗi lô (CEO chốt 10/12). "Chủ động hàng cho công trình gấp", "giá cạnh tranh": CEO yêu cầu 11/12, không nêu số.
   Video và ảnh: quay/chụp thật tại nhà máy BMT Hưng Yên (Drive "Marketing KAVIX / 2. Nhà máy"), không ảnh AI. */
import type { MetaMessagesPlan } from "./meta_messages";

const MEDIA = "https://kavix-mkt-center.vercel.app/ads-media";
export const META_MESSAGES_DAILY = { seed: 26_000, lookalike: 49_000 }; // Meta: tối thiểu 25.975 đ/nhóm // tổng 75.000 đ/ngày

const TEXT_LIST = [
  "Nhà thầu, nhà cung cấp thiết bị PCCC cần cáp chống cháy giá tốt, có hàng nhanh?",
  "",
  "KAVIX F120 – cáp tín hiệu chống cháy sản xuất tại nhà máy Hưng Yên:",
  "✅ Giá cạnh tranh, báo giá trong 2 giờ làm việc",
  "✅ Chủ động hàng cho công trình gấp",
  "✅ Đã thử nghiệm tại QUATEST 1: IEC 60331-21, 750 °C / 120 phút (mẫu 2×1,5 mm²)",
  "✅ Mỗi lô hàng kèm phiếu chất lượng CQ",
  "",
  "📞 Gọi/Zalo 0965 639 719 hoặc bấm \"Gửi tin nhắn\" để nhận báo giá ngay.",
].join("\n");

const TEXT_SHORT = [
  "Cáp chống cháy nhập khẩu giá cao, chờ hàng lâu?",
  "KAVIX F120 làm tại Việt Nam: giá cạnh tranh, chủ động hàng cho công trình gấp, mẫu đã thử đạt tại QUATEST 1.",
  "",
  "📞 Gọi/Zalo 0965 639 719 hoặc nhắn tin cho Page – báo giá trong 2 giờ làm việc.",
].join("\n");

export function pcccMessagesPlan(): MetaMessagesPlan {
  return {
    type: "messages", name: "KAVIX — Cáp chống cháy — Tin nhắn nhà thầu & NCC PCCC",
    ageMin: 23, ageMax: 60, countries: ["VN"],
    adsets: [
      { name: "Tệp data nhà thầu & NCC PCCC", dailyBudgetVnd: META_MESSAGES_DAILY.seed, audience: "seed" },
      { name: "Tương tự 1% Việt Nam", dailyBudgetVnd: META_MESSAGES_DAILY.lookalike, audience: "lookalike" },
    ],
    ads: [
      { name: "M1 Video nhà máy — danh sách lợi ích", kind: "video", mediaUrl: `${MEDIA}/kavix-cap-chong-chay-4x5.mp4`, thumbUrl: `${MEDIA}/kavix-video-thumb.jpg`,
        message: TEXT_LIST, headline: "Cáp chống cháy KAVIX – làm tại Việt Nam", description: "Nhắn tin nhận báo giá trong 2 giờ" },
      { name: "M2 Ảnh kỹ thuật viên máy xoắn — ngắn", kind: "image", mediaUrl: `${MEDIA}/kavix-f120-ky-thuat-vien-may-xoan.jpg`,
        message: TEXT_SHORT, headline: "Cáp chống cháy KAVIX – làm tại Việt Nam", description: "Gọi/Zalo 0965 639 719" },
      { name: "M3 Ảnh tủ điều khiển, cuộn cáp F120 — danh sách", kind: "image", mediaUrl: `${MEDIA}/kavix-f120-ky-thuat-vien.jpg`,
        message: TEXT_LIST, headline: "Cáp chống cháy KAVIX F120", description: "Nhắn tin nhận báo giá trong 2 giờ" },
    ],
  };
}

export function messagesSummary(p: MetaMessagesPlan): string {
  const total = p.adsets.reduce((s, a) => s + a.dailyBudgetVnd, 0);
  return `"${p.name}": Facebook (bảng tin + video), Việt Nam, ${p.ageMin}–${p.ageMax} tuổi; mục tiêu tin nhắn Messenger; `
    + p.adsets.map((a) => `${a.name} ${a.dailyBudgetVnd.toLocaleString("vi-VN")} đ/ngày`).join(", ")
    + ` (tổng ${total.toLocaleString("vi-VN")} đ/ngày); loại trừ khách đã mua Heizka; ${p.ads.length} mẫu (1 video, ${p.ads.length - 1} ảnh thật nhà máy BMT). Tạo ở trạng thái TẠM DỪNG.`;
}
