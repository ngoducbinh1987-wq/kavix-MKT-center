/* KMC V3 — 7 vị trí. Mã cũ A01–A11 vẫn là "năng lực" chạy việc (lịch sử, chi phí, cấu hình giữ nguyên); vị trí là người chịu trách nhiệm. */
export type PositionId = "P1" | "P2" | "P3" | "P4" | "P5" | "P6" | "P7";
export interface Position {
  id: PositionId; name: string; agents: string[]; mission: string;
  skills: string[]; tools: string[]; output: string; kpi: string; cannot: string;
  /** Quy trình vị trí này được tự mở (routine/issue từ Paperclip chỉ chạy được quy trình trong danh sách). */
  workflows: string[];
}
export const POSITIONS: Position[] = [
  { id: "P1", name: "CMO AI", agents: ["A01"], mission: "Biến mục tiêu CEO thành kế hoạch, giao việc, giữ ngân sách, chịu trách nhiệm kết quả.",
    skills: ["dieu-hanh-cmo", "do-luong"], tools: ["Engine 15 phút (code, 0 đ)", "Kế hoạch quý/tháng/tuần/ngày", "Hộp duyệt"], output: "Kế hoạch có người làm, hạn, chi phí dự kiến; báo cáo CEO theo ngoại lệ",
    kpi: "Lead đủ điều kiện, chi phí trên mỗi lead, tỉ lệ vướng mắc tự xử lý", cannot: "Đổi ngân sách, giá, chi quảng cáo, liên hệ khách", workflows: ["ENGINE", "W09", "W10", "W13", "W14", "W22"] },
  { id: "P2", name: "Market Intelligence", agents: ["A02"], mission: "Phát hiện dự án, gói thầu, biến động đối thủ, quy chuẩn có nguồn.",
    skills: ["thi-truong-co-hoi"], tools: ["n8n N02 theo dõi trang", "n8n N04 tin dự án (RSS)", "W19 tìm web"], output: "Tín hiệu có nguồn, ngày, độ tin cậy do code chấm, việc tiếp theo",
    kpi: "Cơ hội đáng chú ý mỗi tuần", cannot: "Đưa tin không nguồn", workflows: ["W01", "W19"] },
  { id: "P3", name: "Lead & Channel Development", agents: ["A07", "A09"], mission: "Tìm, xác minh, chấm điểm đại lý và nhà thầu; chuẩn bị phương án cho Sales.",
    skills: ["tim-khach-b2b", "ho-tro-ban-hang"], tools: ["W15 tìm doanh nghiệp", "n8n N03 xác minh MST (0 đ)", "W21 xác minh web", "CRM"], output: "Hồ sơ doanh nghiệp có nguồn, điểm, sản phẩm phù hợp, phương án tiếp cận",
    kpi: "Đại lý và nhà thầu tiềm năng có nguồn; tỉ lệ xác minh", cannot: "Gửi tin, gọi, email cho khách", workflows: ["W02", "W15", "W17", "W21"] },
  { id: "P4", name: "Content & SEO", agents: ["A03", "A04"], mission: "Bài kỹ thuật chuyên sâu, SEO và chuyển đổi trên kavix.vn.",
    skills: ["seo-chu-de", "viet-ky-thuat", "chuyen-doi"], tools: ["Search Console", "W03 bài viết", "n8n N05 kiểm tra website (0 đ)"], output: "Bài đạt QA, có nguồn, có lời kêu gọi",
    kpi: "Bài đạt QA, lượt nhấp tìm kiếm, yêu cầu báo giá từ web", cannot: "Đổi URL hàng loạt, nêu thông số chưa duyệt", workflows: ["W03"] },
  { id: "P5", name: "Brand & Growth", agents: ["A05", "A06", "A08"], mission: "Nhận diện thương hiệu, nội dung đa kênh, đo chiến dịch.",
    skills: ["da-kenh"], tools: ["W18 nháp đa kênh", "W24 bài Facebook chờ CEO duyệt", "Phễu chiến dịch"], output: "Nháp Facebook/Zalo/video từ bài đã đăng; CPL, ROAS khi có số",
    kpi: "Nháp được dùng, chiến dịch có đo chuyển đổi", cannot: "Đăng mạng xã hội khi CEO chưa duyệt, nhắn tin khách, chi quảng cáo", workflows: ["W18", "W24"] },
  { id: "P6", name: "Technical Expert", agents: ["A11"], mission: "Trả lời kỹ thuật từ MES (chỉ đọc), quản trị claim và kiến thức sản phẩm.",
    skills: ["chuyen-gia-cap"], tools: ["MES chỉ đọc", "Kho kiến thức", "Sổ mâu thuẫn thông số"], output: "Câu trả lời có mã sản phẩm, phiên bản spec; đề xuất khi MES thiếu",
    kpi: "Câu hỏi kỹ thuật xử lý xong, mâu thuẫn thông số được chốt", cannot: "Tự duyệt kết quả thử nghiệm, ghi vào MES", workflows: ["W11", "W12"] },
  { id: "P7", name: "Performance & QA", agents: ["A10"], mission: "Kiểm chất lượng, KPI, chi phí trên mỗi kết quả.",
    skills: ["kiem-chat-luong"], tools: ["QA bằng luật trước, AI sau", "Sổ chi phí từng lượt gọi"], output: "Kết luận đạt/không đạt có lý do; chi phí trên mỗi kết quả",
    kpi: "Tỉ lệ đạt QA lần đầu, tiền AI lãng phí", cannot: "Sửa kết quả trượt luật thành đạt", workflows: ["W16", "W23"] },
];
export const positionOf = (agentId: string | null | undefined): Position | null => POSITIONS.find((p) => p.agents.includes(agentId ?? "")) ?? null;
export const positionById = (id: string): Position | null => POSITIONS.find((p) => p.id === id) ?? null;
