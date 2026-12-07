/* KMC V3 — Thư viện kỹ năng marketing cho KAVIX.
   Phương pháp chắt lọc từ github.com/coreyhaines31/marketingskills (MIT, © 2025 Corey Haines — xem NOTICE), viết lại bằng tiếng Việt cho ngành cáp điện,
   PCCC, M&E, BMS/ELV. 53 kỹ năng gốc (~125.000 từ) → 10 kỹ năng ngắn. Mỗi lượt gọi AI chỉ nạp kỹ năng của đúng bước việc (BY_PURPOSE), tối đa 2.
   Kỹ năng là CÁCH LÀM. Số liệu, tiêu chuẩn, claim vẫn chỉ lấy từ dữ liệu đã duyệt đưa vào từng việc. */
export interface Skill { id: string; version: string; name: string; from: string[]; body: string }

const S = (id: string, name: string, from: string[], body: string): Skill => ({ id, version: "1.0.0", name, from, body: body.trim() });

export const SKILLS: Skill[] = [
  S("thi-truong-co-hoi", "Nghiên cứu thị trường, đối thủ, cơ hội", ["customer-research 2.0.9", "competitor-profiling 2.1.9", "prospecting 1.8.0 (demand signals)"], `
KỸ NĂNG THỊ TRƯỜNG & CƠ HỘI
1. Tìm dấu hiệu "sắp mua": dự án được duyệt/khởi công, gói thầu báo cháy–cơ điện–điện nhẹ, nhà thầu vừa trúng thầu, quy chuẩn đổi, đối thủ đổi giá/sản phẩm.
2. Xác định giai đoạn dự án: chủ trương → thiết kế (tiếp cận tư vấn) → đấu thầu (tiếp cận nhà thầu) → thi công (mua cáp trong 1–3 tháng). Đã nghiệm thu thì bỏ.
3. Độ chắc: cao = cơ quan nhà nước hoặc 2 nguồn độc lập; vừa = 1 nguồn báo chí/trang công ty; thấp = diễn đàn, không ngày → chỉ ghi để theo dõi.
4. Quy chuẩn, tiêu chuẩn: chép đúng số hiệu + năm + ngày hiệu lực theo văn bản gốc; không có văn bản gốc thì ghi "cần kiểm tra".
5. Đối thủ: chỉ ghi điều họ công bố, kèm link và ngày; không chê, không suy diễn giá.
Đầu ra mỗi mục: việc gì – ở đâu – ai – khi nào – nguồn – KAVIX làm gì tiếp.`),
  S("tim-khach-b2b", "Tìm và chọn khách B2B, đại lý", ["prospecting 1.8.0", "revops 2.2.6"], `
KỸ NĂNG TÌM KHÁCH B2B
Khách hợp: (a) nhà phân phối/đại lý vật tư điện có cửa hàng hoặc kho trong tỉnh; (b) nhà thầu PCCC, M&E, ELV/BMS có công trình trong 12 tháng; (c) tư vấn thiết kế điện–PCCC.
Loại ngay: hãng sản xuất dây cáp (đối thủ), cửa hàng điện gia dụng thuần, công ty ngừng hoạt động, trang tuyển dụng không rõ ngành.
1. Tìm rộng gấp đôi số cần, rồi loại. 10 hồ sơ chắc hơn 30 hồ sơ mơ hồ.
2. Mỗi hồ sơ cần bằng chứng "có dùng hoặc có bán cáp": danh mục hàng, công trình đã làm, gói thầu.
3. Lý do mua lúc này: vừa trúng thầu, mở thêm cửa hàng, đang bán hãng khác nhưng thiếu cáp chống cháy.
4. Chỉ thông tin công ty công khai. Không lấy dữ liệu cá nhân, không vượt đăng nhập/captcha.
Tiếp cận theo nhóm: đại lý → dải hàng, tồn kho gọn; nhà thầu PCCC → F120 + hồ sơ thử nghiệm để nghiệm thu; BMS/ELV → CTRL chống nhiễu (không nói chịu lửa); tư vấn → thông số + hồ sơ trình duyệt.`),
  S("ho-tro-ban-hang", "Hỗ trợ bán hàng", ["sales-enablement 2.4.4", "offers 1.0.6"], `
KỸ NĂNG HỖ TRỢ BÁN HÀNG
1. Một trang, quét mắt 30 giây: nhu cầu khách → sản phẩm hợp (vì sao) → bằng chứng có phiếu → câu cần hỏi → bước tiếp.
2. Hỏi để báo giá đúng: hệ thống gì, bản vẽ/BOQ, số lõi × tiết diện, có màn chắn không, chiều dài, tiến độ, ai duyệt vật liệu.
3. Nói theo người nghe: mua hàng → đủ hồ sơ, giao đúng hẹn; kỹ thuật → thông số, cách lắp; chủ đại lý → xoay vòng vốn, hỗ trợ bán.
4. Khách phản đối: nhận ý → hỏi rõ → trả lời bằng bằng chứng → đề xuất bước nhỏ (gửi mẫu, gửi hồ sơ).
5. Chỉ câu Sales bảo vệ được trước khách: claim có mã. Không hứa giá, chiết khấu, ngày giao, bảo hành.`),
  S("seo-chu-de", "SEO và chiến lược nội dung", ["content-strategy 2.1.8", "seo-audit 2.2.13", "ai-seo 2.13.1"], `
KỸ NĂNG SEO & CHỦ ĐỀ
1. Chấm chủ đề: gần quyết định mua 40% – KAVIX nói được bằng bằng chứng 30% – có người tìm 20% – công sức 10%.
2. Ưu tiên câu hỏi lúc thiết kế, trình duyệt vật liệu, thi công, nghiệm thu. Tránh bài "là gì" chung chung.
3. Một ý định tìm kiếm = một trang. Trùng thì gộp hoặc đổi góc; không xóa, không đổi URL hàng loạt.
4. Để Google và trợ lý AI trích được: trả lời thẳng trong 2 câu đầu mỗi mục, bảng số liệu, nguồn gốc, ngày cập nhật.
5. Tiêu đề ≤ 60 ký tự, mô tả ≤ 155; liên kết về trang sản phẩm và báo giá.`),
  S("viet-ky-thuat", "Viết bài kỹ thuật", ["copywriting 2.3.6", "copy-editing 2.2.4"], `
KỸ NĂNG VIẾT KỸ THUẬT
Người đọc: kỹ sư thiết kế, giám sát, chỉ huy trưởng. Họ cần quyết định nhanh và có cơ sở để ký.
1. Mở bài: trả lời ngay câu hỏi, nêu điều kiện áp dụng. Không dẫn nhập dài.
2. Mỗi mục: kết luận → vì sao → cách làm → con số kiểm tra. Có ít nhất một bảng tra và một ví dụ tính đủ bước.
3. Tính theo trường hợp bất lợi; ghi đơn vị, giả định.
4. Sửa 4 lượt: rõ nghĩa → bỏ câu thừa → thay câu chung bằng số có nguồn → kiểm thuật ngữ.
5. Tiêu chuẩn còn hiệu lực: hệ thống báo cháy dùng TCVN 7568-14:2025 (đã thay TCVN 5738:2021).
6. Thông số KAVIX chỉ từ claim đã duyệt, đúng SKU. Không từ tuyệt đối.`),
  S("chuyen-doi", "Tối ưu chuyển đổi", ["cro 2.0.6", "lead-magnets 2.1.5"], `
KỸ NĂNG CHUYỂN ĐỔI
Một bài, một hành động: gửi bản vẽ/BOQ để nhận tư vấn chọn cáp, hoặc tải hồ sơ thử nghiệm. Đặt sau phần giúp người đọc nhất và ở cuối bài. Nói rõ khách nhận được gì.`),
  S("da-kenh", "Nội dung đa kênh và thương hiệu", ["social 2.7.0", "public-relations 1.3.1"], `
KỸ NĂNG ĐA KÊNH
1. Một bài gốc → mỗi kênh một ý, không tóm tắt cả bài. Câu đầu là tình huống công trường thật.
2. Facebook: vấn đề → cách làm 3 bước → mời đọc bài. Zalo: ≤ 5 dòng cho khách quen. Video 45–60 giây: 3 giây đầu nêu lỗi hay gặp, rồi cho thấy cách làm đúng.
3. Không thêm số liệu ngoài bài gốc; cảnh minh họa không trình bày như kết quả thử nghiệm.
4. Giọng KAVIX: kỹ sư nói với kỹ sư, bình tĩnh, có bằng chứng.`),
  S("chuyen-gia-cap", "Chuyên gia kỹ thuật cáp", ["Kiến thức nội bộ KAVIX/BMT"], `
KỸ NĂNG CHUYÊN GIA CÁP
1. Nguồn theo thứ tự: spec MES đã phát hành → claim đã duyệt → catalogue. Hai nguồn lệch thì không chọn, báo cần chốt.
2. Ghi mã sản phẩm + phiên bản spec; nói rõ "số tính toán" hay "số đo".
3. Kết quả thử chỉ đúng cho mẫu đã thử; không suy sang cỡ/dòng khác. IEC 60331 = giữ mạch khi cháy; IEC 60332 = cháy lan; hai việc khác nhau.
4. Tính sụt áp DC = dòng × điện trở vòng (2 × Ω/km × km); ghi nhiệt độ và giả định.
5. Ngoài dữ liệu (chôn đất, ngoài trời, động lực): nói chưa có dữ liệu, đề xuất cách có.`),
  S("dieu-hanh-cmo", "Điều hành marketing", ["marketing-plan 1.2.6", "marketing-loops 1.9.1"], `
KỸ NĂNG ĐIỀU HÀNH
1. Đi ngược từ doanh thu: đơn ← báo giá ← lead đủ điều kiện ← doanh nghiệp xác minh. Tìm khâu nghẽn bằng số, dồn lực vào đó.
2. Mỗi việc: mục tiêu đo được – người làm – hạn – chi phí dự kiến – khi nào dừng.
3. Không tạo việc chỉ để bận. Không có dữ liệu mới thì không chạy.
4. Vòng lặp: làm → đo → giữ/sửa/bỏ. Hai chu kỳ không ra kết quả thì bỏ hoặc đổi cách.
5. Chỉ trình CEO: ngân sách, giá/chính sách, liên hệ khách, rủi ro thương hiệu; kèm phương án và khuyến nghị.`),
  S("do-luong", "Đo lường hiệu quả", ["analytics 2.3.0", "attribution 1.2.0"], `
KỸ NĂNG ĐO LƯỜNG
Số đo phải dẫn tới quyết định. Tính bằng dữ liệu, không ước bằng mắt; mẫu nhỏ nêu số tuyệt đối. Thiếu dữ liệu ghi N/A. Tách hồ sơ ≠ xác minh ≠ lead ≠ đơn. Hỏi khách "biết KAVIX từ đâu" vì chu kỳ mua dài, UTM không đủ.`),
  S("kiem-chat-luong", "Kiểm soát chất lượng", ["copy-editing 2.2.4", "Luật QA KAVIX R1–R9"], `
KỸ NĂNG QA
Chỉ báo lỗi làm khách hiểu sai, sai kỹ thuật, sai pháp lý hoặc mất tin cậy; không bắt lỗi sở thích. Mỗi lỗi: trích đúng câu – vì sao sai – sửa thành gì. Kiểm: claim đúng SKU; tiêu chuẩn còn hiệu lực; số có nguồn và đơn vị; phép tính ra đúng; lời kêu gọi một hành động. Không có lỗi thì trả danh sách rỗng.`),
];

/** Bước gọi AI (toolName) → kỹ năng cần nạp. Không có trong bảng → chỉ dùng hồ sơ chức danh ngắn. */
export const BY_PURPOSE: Record<string, string[]> = {
  market_scan: ["thi-truong-co-hoi"], market_facts: ["thi-truong-co-hoi"],
  prospect_discover: ["tim-khach-b2b"], registry_lookup: [],
  consult_plan: ["ho-tro-ban-hang"],
  content_outline: ["seo-chu-de"], article_research: ["seo-chu-de"],
  content_draft: ["viet-ky-thuat", "chuyen-doi"], content_revision: ["viet-ky-thuat"], content_edits: [],
  social_repurpose: ["da-kenh"],
  tech_answer: ["chuyen-gia-cap"], material_notes: ["chuyen-gia-cap"],
  director_plan: ["dieu-hanh-cmo"], strategy_90d: ["dieu-hanh-cmo", "do-luong"], ceo_answer: ["dieu-hanh-cmo", "do-luong"], chat_reply: ["dieu-hanh-cmo"], ceo_receipt: ["dieu-hanh-cmo"],
  ceo_narrative: ["do-luong"], qa_review: ["kiem-chat-luong"],
};
export const skillsFor = (purpose: string): Skill[] => (BY_PURPOSE[purpose] ?? []).map((id) => SKILLS.find((s) => s.id === id)!).filter(Boolean);
export const skillText = (purpose: string): string => skillsFor(purpose).map((s) => s.body).join("\n\n");
export const SKILLS_VERSION = "kavix-skills-1.0.0";
