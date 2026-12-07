/* KMC V2.3 — Phương án tiếp cận theo nhóm khách hàng (chuẩn nghề của phòng Marketing KAVIX).
   Dùng chung cho A01 (chiến lược), A07 (phương án tiếp cận doanh nghiệp), A09 (tư vấn lead), A03/A04 (nội dung theo nhóm).
   Nguyên tắc: chỉ dùng thông số/claim đã duyệt (F120 cỡ 2 × 1,5 mm² đạt IEC 60331-21:1999, QUATEST 1, 750 °C, 120 phút — phiếu 26/TN2/3390-01/-02);
   không hứa giá, chiết khấu, công nợ, thời gian giao — những điều này do Sales/CEO quyết. */
import type { Category } from "@/core/dealer/normalize";
import type { ProductLine } from "@/core/crm/score";

export const PLAYBOOK_VERSION = "segments-v1-2026-12-07";

export interface Playbook {
  segment: Category;
  label: string;
  who: string;              // họ là ai trong chuỗi giá trị
  decision: string;         // ai quyết, căn cứ gì
  pains: string[];          // điều họ lo
  lines: ProductLine[];     // dòng KAVIX phù hợp
  message: string;          // thông điệp chính (không số liệu ngoài claim duyệt)
  proof: string[];          // bằng chứng được phép dùng
  content: string[];        // nội dung cần có cho nhóm này
  channels: string[];       // kênh tiếp cận (trong phạm vi được phép)
  first_step: string;       // bước đầu tiên (người làm, sau khi CEO duyệt liên hệ)
  kpi: string;              // đo bằng gì
  priority: number;         // 1 = ưu tiên cao nhất giai đoạn 90 ngày đầu
}

export const PLAYBOOKS: Playbook[] = [
  { segment: "nha_thau_pccc", label: "Nhà thầu PCCC", priority: 1,
    who: "Thi công hệ thống báo cháy, chữa cháy; mua cáp tín hiệu chống cháy theo hồ sơ thiết kế và yêu cầu nghiệm thu PCCC.",
    decision: "Chỉ huy trưởng/phòng vật tư đề xuất; vật tư phải được tư vấn giám sát/chủ đầu tư phê duyệt (hồ sơ trình duyệt vật liệu: catalogue, phiếu thử nghiệm, CO/CQ).",
    pains: ["Hồ sơ trình duyệt vật liệu bị trả lại vì thiếu phiếu thử", "Nghiệm thu PCCC chậm", "Hàng chính hãng giá cao, hàng trôi nổi rủi ro"],
    lines: ["F120"], message: "Cáp tín hiệu chống cháy F120 có phiếu thử nghiệm độc lập QUATEST 1 theo IEC 60331-21 — đủ tài liệu cho hồ sơ trình duyệt vật liệu.",
    proof: ["Phiếu 26/TN2/3390-01 (có màn chắn) và -02 (không màn chắn): 2 × 1,5 mm², 750 °C, 120 phút — Đạt", "Catalogue 2026 v3: bảng kích thước, điện trở DC theo mã"],
    content: ["Bộ hồ sơ trình duyệt vật liệu F120 (catalogue + phiếu thử + hướng dẫn lắp đặt)", "Bài: cách chọn cáp tín hiệu chống cháy cho hệ thống báo cháy theo QCVN 06", "Checklist nghiệm thu tuyến cáp chống cháy"],
    channels: ["Website kavix.vn (SEO bài kỹ thuật)", "Email giới thiệu hồ sơ năng lực (khi được duyệt)", "Gọi điện của Sales (khi được duyệt)"],
    first_step: "Sales gửi bộ hồ sơ trình duyệt F120 và hỏi dự án đang thi công (sau khi CEO duyệt liên hệ).", kpi: "Số nhà thầu nhận hồ sơ trình duyệt → số dự án đưa F120 vào hồ sơ → báo giá" },
  { segment: "npp_tinh", label: "Nhà phân phối tỉnh", priority: 1,
    who: "Nhập hàng số lượng, cấp cho đại lý cấp 2, nhà thầu trong tỉnh; quan tâm vòng quay vốn và biên lợi nhuận.",
    decision: "Chủ doanh nghiệp quyết định; xem chính sách đại lý, khả năng bán ra, hỗ trợ marketing.",
    pains: ["Tồn kho chậm bán", "Thương hiệu mới chưa có nhu cầu kéo", "Cạnh tranh giá với hãng lớn"],
    lines: ["F120", "HOMESAFE", "CTRL"], message: "Dòng cáp chống cháy và cáp điều khiển thương hiệu Việt, có hồ sơ kỹ thuật đầy đủ để bán vào công trình PCCC/ELV trong tỉnh.",
    proof: ["Catalogue 2026 v3 (3 dòng, 14 mã)", "Phiếu thử F120"],
    content: ["Bộ tài liệu bán hàng cho đại lý (catalogue, tờ gấp, hướng dẫn chọn cáp)", "Danh sách dự án/nhà thầu trong tỉnh do A02 tìm được (nhu cầu kéo)"],
    channels: ["Gặp trực tiếp/gọi điện của Sales (khi được duyệt)", "Zalo OA (khi kết nối)"],
    first_step: "Sales trình bày chính sách đại lý do CEO ban hành (KMC không tự đưa chiết khấu).", kpi: "Số NPP ký đại lý → đơn đầu tiên → doanh số tháng" },
  { segment: "dai_ly_vat_tu_dien", label: "Đại lý vật tư điện", priority: 2,
    who: "Cửa hàng bán lẻ/sỉ vật tư điện cho thợ và chủ nhà; bán theo thương hiệu khách hỏi.",
    decision: "Chủ cửa hàng; cần hàng dễ bán, có người hỏi mua.",
    pains: ["Khách chưa biết thương hiệu", "Vốn ít, không muốn ôm hàng"],
    lines: ["HOMESAFE", "CTRL"], message: "Dây dân dụng HOMESAFE cách điện silicone, thiết kế duy trì mạch khi cháy — sản phẩm khác biệt cho khách xây nhà quan tâm an toàn.",
    proof: ["Catalogue 2026 v3 — HOMESAFE (ghi rõ: yêu cầu thiết kế, chưa có phiếu thử riêng)"],
    content: ["Bài cho chủ nhà: chọn dây điện an toàn cho nhà phố", "Tờ gấp tại quầy"],
    channels: ["Sales thăm cửa hàng (khi được duyệt)", "Facebook/Zalo (khi kết nối)"],
    first_step: "Sales giới thiệu mẫu và tài liệu; không hứa giá/chiết khấu ngoài chính sách CEO.", kpi: "Số cửa hàng trưng bày → đơn nhập lại lần 2" },
  { segment: "nha_thau_me", label: "Nhà thầu cơ điện M&E", priority: 2,
    who: "Thi công trọn gói điện, PCCC, ELV cho nhà xưởng, tòa nhà; mua theo BOQ và thông số thiết kế.",
    decision: "Phòng dự án/mua hàng; vật tư phải được tư vấn/chủ đầu tư duyệt.",
    pains: ["Đáp ứng đúng thông số BOQ", "Tiến độ cấp hàng", "Hồ sơ chất lượng"],
    lines: ["F120", "CTRL"], message: "F120 cho mạch báo cháy/thoát nạn và CTRL cho điều khiển BMS — một đầu mối, đủ hồ sơ kỹ thuật theo mã.",
    proof: ["Phiếu thử F120", "Bảng thông số theo mã trong catalogue 2026 v3"],
    content: ["Bảng đối chiếu thông số F120/CTRL với yêu cầu thường gặp trong BOQ", "Bài: tách tuyến cáp tín hiệu và cáp động lực, nối đất màn chắn"],
    channels: ["Email hồ sơ năng lực (khi được duyệt)", "Website (SEO)"],
    first_step: "Sales xin BOQ dự án đang chào giá để đối chiếu mã phù hợp.", kpi: "Số BOQ nhận được → báo giá → trúng" },
  { segment: "nha_thau_bms", label: "Nhà thầu BMS / ELV", priority: 2,
    who: "Thi công BMS, camera, âm thanh thông báo, kiểm soát ra vào; cần cáp điều khiển chống nhiễu và cáp tín hiệu chống cháy cho mạch an toàn.",
    decision: "Kỹ sư thiết kế/chủ nhiệm dự án; quan tâm chống nhiễu và tương thích thiết bị.",
    pains: ["Nhiễu tín hiệu do đi chung tuyến động lực", "Thiết bị yêu cầu cỡ dây AWG"],
    lines: ["CTRL", "F120"], message: "CTRL 2 × AWG22–16 màn chắn AL/PET + dây thoát nhiễu cho BMS/ELV; mạch cần duy trì khi cháy dùng F120.",
    proof: ["Catalogue 2026 v3 — CTRL (lưu ý: CTRL không thuộc dòng chịu lửa)"],
    content: ["Hướng dẫn chọn cỡ AWG và nối đất màn chắn", "Bài: khi nào phải dùng cáp chống cháy trong hệ thống BMS"],
    channels: ["Website (SEO)", "Cộng đồng kỹ sư ELV/BMS (khi được duyệt)"],
    first_step: "Gửi tài liệu kỹ thuật CTRL/F120 theo hệ thống khách đang làm.", kpi: "Số dự án BMS/ELV dùng CTRL/F120" },
  { segment: "dai_ly_pccc", label: "Đại lý thiết bị PCCC", priority: 3,
    who: "Bán thiết bị báo cháy, chữa cháy cho nhà thầu nhỏ và công trình dân dụng.",
    decision: "Chủ đại lý; bán kèm cáp khi giao bộ thiết bị báo cháy.",
    pains: ["Khách mua thiết bị nhưng mua cáp nơi khác", "Cần cáp có giấy tờ cho nghiệm thu"],
    lines: ["F120"], message: "Bán kèm F120 với bộ thiết bị báo cháy — có phiếu thử để khách đi nghiệm thu.",
    proof: ["Phiếu thử F120"], content: ["Tờ gấp F120 cho quầy PCCC"], channels: ["Sales (khi được duyệt)"],
    first_step: "Giới thiệu combo tài liệu F120 cho đại lý.", kpi: "Số đại lý PCCC bán kèm F120" },
  { segment: "tu_van_thiet_ke", label: "Tư vấn thiết kế", priority: 3,
    who: "Lập hồ sơ thiết kế, chỉ định thông số vật tư (thường ghi 'hoặc tương đương').",
    decision: "Chủ trì thiết kế; cần thông số rõ, tài liệu kỹ thuật tin cậy.",
    pains: ["Thiếu dữ liệu kỹ thuật để chỉ định", "Rủi ro vật tư không đạt khi nghiệm thu"],
    lines: ["F120", "CTRL"], message: "Thông số đầy đủ theo mã, phương pháp thử rõ ràng — dễ đưa vào chỉ dẫn kỹ thuật.",
    proof: ["Catalogue 2026 v3", "Phiếu thử F120"], content: ["Chỉ dẫn kỹ thuật mẫu cho cáp tín hiệu chống cháy (dựa trên catalogue)"],
    channels: ["Website (SEO)", "Hội thảo kỹ thuật (khi CEO duyệt ngân sách)"],
    first_step: "Gửi bộ tài liệu kỹ thuật; không hứa hoa hồng chỉ định.", kpi: "Số hồ sơ thiết kế có tên KAVIX" },
];

export const playbookFor = (segment: string | null | undefined): Playbook | null => PLAYBOOKS.find((p) => p.segment === segment) ?? null;

/** Tóm tắt ngắn để đưa vào prompt (tiết kiệm token: 1 nhóm, ~120 token). */
export function playbookBrief(segment: string | null | undefined): string {
  const p = playbookFor(segment);
  if (!p) return "";
  return `Nhóm ${p.label}: ${p.who} Người quyết: ${p.decision} Mối lo: ${p.pains.join("; ")}. Dòng phù hợp: ${p.lines.join(", ")}. Thông điệp: ${p.message} Bằng chứng được dùng: ${p.proof.join("; ")}. Bước đầu: ${p.first_step}`;
}
