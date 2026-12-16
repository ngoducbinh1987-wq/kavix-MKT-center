/* Creative Style Library — 15 phong cách (§VII). Bảng màu ở đây là MÀU THIẾT KẾ của phong cách (nền, chữ, đường kẻ), không phải màu thương hiệu;
   màu nhấn thương hiệu lấy từ bộ nhận diện (brand.ts). Mỗi phong cách có ràng buộc phủ định để tránh lạm dụng lửa/hiệu ứng AI/poster viễn tưởng. */

export interface CreativeStyle {
  id: string; name: string;
  philosophy: string;
  palette: { bg: string; bg2: string; ink: string; muted: string; line: string; dark: boolean };
  typography: string; composition: string; lighting: string; background: string; product_position: "left" | "right" | "center" | "bottom" | "inset";
  allowed_effects: string[]; negative: string[]; example_brief: string;
  /** Hướng dẫn nền cho AI tạo ảnh (chỉ khi cờ ai_generation bật) — chỉ bối cảnh, không có sản phẩm, không chữ. */
  bg_prompt: string;
}

const N = ["Không chữ giả/nhãn giả trong ảnh", "Không vẽ lại sản phẩm", "Không chứng nhận/dấu kiểm định tự tạo", "Không cảm giác quảng cáo giá rẻ"];

export const STYLES: CreativeStyle[] = [
  { id: "premium-industrial", name: "Premium Industrial", philosophy: "Vật liệu thật, ánh sáng có chủ đích, khoảng trống rộng: sản phẩm là nhân vật duy nhất, mỗi chi tiết được chăm chút như ảnh catalogue cao cấp.",
    palette: { bg: "#1b1e21", bg2: "#2b3035", ink: "#f4f5f4", muted: "#b6bcb8", line: "#3d4449", dark: true }, typography: "Tiêu đề ExtraBold lớn, phụ đề Regular nhỏ; tối đa 2 cỡ chữ chính",
    composition: "Lưới 12 cột; sản phẩm chiếm 45–55% khung, chữ một khối bên cạnh", lighting: "Strip light hai bên tạo viền sáng, nền tối dần", background: "Kim loại xước, bê tông tối, gradient than chì",
    product_position: "right", allowed_effects: ["viền sáng (rim light)", "bóng đổ mềm"], negative: [...N, "Không lửa", "Không tia sét/neon"], example_brief: "Ra mắt cáp F120 2×1,5 cho nhà thầu M&E — nhấn độ tin cậy, sản xuất tại Việt Nam.",
    bg_prompt: "dark brushed metal and graphite studio backdrop, soft strip lights from both sides, subtle gradient, empty surface for a product, commercial product photography, no text, no logo, no cable" },
  { id: "minimal-corporate", name: "Minimal Corporate", philosophy: "Trật tự Thụy Sĩ: lưới chặt, chữ rõ, màu tiết chế; thông điệp đi thẳng vào lợi ích kỹ thuật.",
    palette: { bg: "#ffffff", bg2: "#f2f4f3", ink: "#1f2328", muted: "#5b6560", line: "#dfe4e1", dark: false }, typography: "SemiBold/Regular, khoảng dòng thoáng", composition: "Khối chữ trái, sản phẩm phải, nhiều khoảng trắng",
    lighting: "Softbox đều, bóng nhẹ", background: "Trắng hoặc xám rất nhạt", product_position: "right", allowed_effects: ["bóng đổ tự nhiên"], negative: [...N, "Không hiệu ứng", "Không lửa"],
    example_brief: "Giới thiệu dòng cáp điều khiển CTRL cho kỹ sư thiết kế.", bg_prompt: "clean seamless light grey studio background, soft even softbox light, empty, no text, no objects" },
  { id: "technical-blueprint", name: "Technical Blueprint", philosophy: "Ngôn ngữ bản vẽ kỹ thuật: đường kẻ mảnh, chú thích chính xác, dữ liệu là trang trí.",
    palette: { bg: "#0f2a44", bg2: "#123554", ink: "#eaf2fb", muted: "#9fb6cc", line: "#3e6487", dark: true }, typography: "Bold cho nhãn, Regular cho chú thích; chữ nhỏ nhưng ≥ ngưỡng đọc di động",
    composition: "Lưới ô ly, sơ đồ trung tâm, chú thích dẫn đường", lighting: "Phẳng", background: "Lưới bản vẽ", product_position: "center", allowed_effects: ["lưới kỹ thuật", "đường dẫn chú thích"],
    negative: [...N, "Không ảnh AI cho sơ đồ — sơ đồ dựng bằng SVG từ MES"], example_brief: "Cấu tạo cáp F120 chống nhiễu: từng lớp và công dụng.", bg_prompt: "" },
  { id: "fire-resistance", name: "Fire Resistance (tiết chế)", philosophy: "Chống cháy được kể bằng sự bình tĩnh: ánh cam ấm ở rìa khung, sản phẩm sắc nét — không biến thành cảnh cháy nổ.",
    palette: { bg: "#17130f", bg2: "#2a1d14", ink: "#fbf6f0", muted: "#d2c2b2", line: "#4a3527", dark: true }, typography: "ExtraBold tiêu đề, Regular phụ đề", composition: "Sản phẩm giữa-dưới, ánh ấm phía sau, chữ phía trên",
    lighting: "Rim light ấm, nền tối", background: "Tối với quầng ấm mờ (không ngọn lửa rõ)", product_position: "bottom", allowed_effects: ["quầng ánh ấm mờ"],
    negative: [...N, "Không ngọn lửa lớn, không cháy nổ", "Không giả ảnh thử nghiệm cháy", "Không dùng quá 1/4 nội dung tuần"], example_brief: "Nhắc chủ đầu tư: mạch báo cháy cần duy trì khi có cháy — dùng phiếu thử nghiệm đã duyệt.",
    bg_prompt: "dark background with a subtle warm amber glow at the edges, soft haze, no flames, no fire, no text, empty center space" },
  { id: "engineering-precision", name: "Engineering Precision", philosophy: "Độ chính xác là thẩm mỹ: macro sắc, căn lề tuyệt đối, số liệu chỉ từ nguồn duyệt.",
    palette: { bg: "#f6f7f6", bg2: "#e9ecea", ink: "#16191c", muted: "#4f5754", line: "#c9d0cc", dark: false }, typography: "Bold + bảng thông số", composition: "Sản phẩm trái lớn, bảng thông số phải",
    lighting: "Ánh sáng phẳng đều để thấy chi tiết", background: "Xám nhạt", product_position: "left", allowed_effects: ["đường kẻ căn chỉnh"], negative: [...N, "Không số liệu ngoài MES/claim"],
    example_brief: "Thông số kỹ thuật cáp F120 2×1,5 cho kỹ sư thiết kế.", bg_prompt: "light neutral grey seamless backdrop, flat even light, no text" },
  { id: "dark-premium", name: "Dark Premium", philosophy: "Sang trọng bằng sự tối giản: nền tối sâu, một điểm sáng, chữ ít mà nặng.",
    palette: { bg: "#0e1011", bg2: "#1d2124", ink: "#ffffff", muted: "#a8b0ab", line: "#2d3236", dark: true }, typography: "ExtraBold lớn, tracking chặt", composition: "Sản phẩm chéo khung, chữ một góc",
    lighting: "Một nguồn sáng chính, bóng sâu", background: "Đen than, vignette nhẹ", product_position: "right", allowed_effects: ["vignette", "rim light"], negative: [...N, "Không lửa", "Không chói neon"],
    example_brief: "Banner thương hiệu KAVIX cho website.", bg_prompt: "deep charcoal black studio backdrop with a single soft key light and gentle vignette, no text, empty" },
  { id: "clean-technology", name: "Clean Technology", philosophy: "Công nghệ sạch, sáng, đáng tin: trắng – xám – một màu nhấn thương hiệu.",
    palette: { bg: "#fbfcfb", bg2: "#eef3f0", ink: "#1c2a24", muted: "#53645b", line: "#d4e0d9", dark: false }, typography: "SemiBold, nhiều khoảng trắng", composition: "Đối xứng, sản phẩm giữa",
    lighting: "Sáng đều", background: "Trắng ấm với dải màu rất nhạt", product_position: "center", allowed_effects: ["gradient rất nhạt"], negative: [...N, "Không hạt sáng/bokeh giả"],
    example_brief: "Dây HOMESAFE silicone chịu nhiệt cho nhà ở.", bg_prompt: "bright clean white studio with very soft pale gradient, airy, no text" },
  { id: "product-macro", name: "Product Macro", philosophy: "Phóng cận cấu trúc thật: sợi đồng, foil, mép cách điện — chi tiết là bằng chứng.",
    palette: { bg: "#121416", bg2: "#22262a", ink: "#f2f3f2", muted: "#aab1ad", line: "#33393e", dark: true }, typography: "Nhãn nhỏ chính xác", composition: "Đầu cáp lột vỏ chiếm khung, nhãn dẫn đường",
    lighting: "Macro, độ sâu trường ảnh nông", background: "Tối mịn", product_position: "center", allowed_effects: ["DOF nông trên nền"], negative: [...N, "Không phóng to ảnh mờ (không upscale ảnh gốc)"],
    example_brief: "Chi tiết lớp chống nhiễu AL/PET + dây drain.", bg_prompt: "dark smooth gradient backdrop, shallow depth of field, no text, empty" },
  { id: "factory-manufacturing", name: "Factory & Manufacturing", philosophy: "Năng lực sản xuất thật: ảnh nhà máy BMT xác thực, con người và máy móc thật.",
    palette: { bg: "#202427", bg2: "#2f3539", ink: "#ffffff", muted: "#c8cecb", line: "#454c50", dark: true }, typography: "Bold tiêu đề trên dải nền", composition: "Ảnh thật toàn khung, dải chữ dưới",
    lighting: "Ánh sáng nhà xưởng thật", background: "CHỈ ảnh thật nhà máy (không AI)", product_position: "inset", allowed_effects: ["phủ tối để đọc chữ"], negative: [...N, "Không ảnh AI giả nhà máy/phòng thí nghiệm"],
    example_brief: "Sản xuất tại Việt Nam — dây chuyền bọc cáp nhà máy BMT.", bg_prompt: "" },
  { id: "infrastructure", name: "Infrastructure", philosophy: "Sản phẩm trong hệ thống lớn: tòa nhà, hạ tầng — nhấn vai trò, không giả công trình.",
    palette: { bg: "#18222b", bg2: "#243441", ink: "#f3f6f8", muted: "#b3c0ca", line: "#3a4d5b", dark: true }, typography: "Bold, phụ đề ngắn", composition: "Ảnh ứng dụng nền, sản phẩm inset",
    lighting: "Hoàng hôn xanh dịu", background: "Ảnh ứng dụng thật hoặc minh họa ghi rõ 'ảnh minh họa'", product_position: "inset", allowed_effects: ["phủ màu"], negative: [...N, "Không trình bày ảnh AI như công trình thật"],
    example_brief: "Cáp tín hiệu cho hệ thống báo cháy tòa nhà.", bg_prompt: "modern commercial building exterior at blue hour, generic, no signage, no text, no logos (illustration)" },
  { id: "smart-building", name: "Smart Building", philosophy: "Kết nối và điều khiển: BMS, RS-485, cảm biến — gọn, logic, hiện đại.",
    palette: { bg: "#f4f7fa", bg2: "#e3ebf2", ink: "#14212c", muted: "#4f6272", line: "#c7d5e1", dark: false }, typography: "SemiBold + nhãn kỹ thuật", composition: "Sơ đồ đơn giản + sản phẩm",
    lighting: "Sáng đều", background: "Xanh xám nhạt", product_position: "right", allowed_effects: ["đường nối sơ đồ"], negative: [...N, "Không sơ đồ suy diễn — chỉ sơ đồ đã duyệt"],
    example_brief: "Chọn cáp xoắn đôi chống nhiễu cho RS-485 BMS.", bg_prompt: "soft pale blue-grey abstract backdrop, very subtle, no text" },
  { id: "safety-protection", name: "Safety & Protection", philosophy: "An toàn là trách nhiệm: thông điệp điềm tĩnh, nghiêm túc, không gây sợ hãi.",
    palette: { bg: "#ffffff", bg2: "#f6f3ee", ink: "#221d18", muted: "#6a5f55", line: "#e4ddd3", dark: false }, typography: "Bold tiêu đề, Regular giải thích", composition: "Biểu tượng an toàn + sản phẩm",
    lighting: "Sáng ấm", background: "Trắng ấm", product_position: "left", allowed_effects: ["biểu tượng đơn giản"], negative: [...N, "Không hình ảnh nạn nhân/thảm họa", "Không số liệu cháy nổ chưa có nguồn"],
    example_brief: "Dây điện chống cháy cho căn hộ: an toàn cho gia đình.", bg_prompt: "warm white minimal backdrop, soft light, no text" },
  { id: "green-technology", name: "Green Technology", philosophy: "Vật liệu ít khói không halogen (chỉ khi SKU có LSZH theo MES): sạch, trong lành, có trách nhiệm.",
    palette: { bg: "#f3f8f4", bg2: "#e2efe6", ink: "#14261b", muted: "#4d6556", line: "#c9dfd0", dark: false }, typography: "SemiBold", composition: "Thoáng, sản phẩm giữa",
    lighting: "Sáng tự nhiên", background: "Xanh rất nhạt", product_position: "center", allowed_effects: ["lá/hình học tối giản"], negative: [...N, "Không claim môi trường chưa duyệt", "Không đổi màu sản phẩm"],
    example_brief: "Vỏ LSZH: ít khói khi cháy (chỉ khi claim đã duyệt).", bg_prompt: "soft pale green natural light backdrop, minimal, no text" },
  { id: "technical-education", name: "Technical Education", philosophy: "Dạy một điều rõ ràng mỗi ảnh: số thứ tự, tiêu đề câu hỏi, câu trả lời ngắn có nguồn.",
    palette: { bg: "#fffdf7", bg2: "#f5f0e1", ink: "#1f1d18", muted: "#5f5a4c", line: "#e7dfc8", dark: false }, typography: "ExtraBold số lớn + Regular", composition: "Thẻ kiến thức, lề rộng",
    lighting: "Phẳng", background: "Giấy sáng", product_position: "right", allowed_effects: ["số lớn", "đường kẻ"], negative: [...N, "Không nhồi chữ (≤ 40 từ)"],
    example_brief: "PH120 và F120 khác nhau thế nào (chỉ dùng claim đã duyệt).", bg_prompt: "" },
  { id: "distributor-campaign", name: "Distributor Campaign", philosophy: "Đối tác cùng thắng: rõ quyền lợi đã duyệt, kêu gọi liên hệ trực tiếp.",
    palette: { bg: "#13201a", bg2: "#1e3328", ink: "#ffffff", muted: "#bfd2c6", line: "#2f4a3b", dark: true }, typography: "ExtraBold tiêu đề, danh sách quyền lợi", composition: "Tiêu đề trên, 3 quyền lợi, CTA + hotline dưới",
    lighting: "Ánh sáng đều, sáng sủa, không tạo kịch tính", background: "Ảnh kho/nhà máy thật mờ hoặc nền phẳng", product_position: "inset", allowed_effects: ["phủ tối"], negative: [...N, "Không hứa chiết khấu/giá chưa duyệt"],
    example_brief: "Tuyển đại lý miền Nam — chỉ quyền lợi CEO đã duyệt.", bg_prompt: "" },
];
export const STYLE_BY_ID = Object.fromEntries(STYLES.map((s) => [s.id, s])) as Record<string, CreativeStyle>;
export const styleOf = (id?: string | null) => STYLE_BY_ID[id ?? ""] ?? STYLES[0];
