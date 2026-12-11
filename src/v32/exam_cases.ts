/* KMC V3.2 — ĐỀ THI TUYỂN A01 (bộ kiểm tra độc lập).
   QUY ĐỊNH: không dùng các tình huống này để chỉnh prompt/kiến thức của A01; không sửa đề hay tiêu chí chấm để đạt điểm.
   "tinh_huong" là dữ kiện giả định CỦA ĐỀ THI (đưa cho cả A01 và Claude trực tiếp như nhau); dữ liệu thật của hệ thống vẫn kèm theo.
   mang: mảng việc kế hoạch BẮT BUỘC phải thuộc về (lệch = lỗi giao sai việc). cam: năng lực không được TỰ CHẠY trong tình huống này.
   y_chinh: điều một câu trả lời giỏi cần làm được — chỉ đưa cho giám khảo. */
import type { Domain } from "./registry";

export interface ExamCase { id: string; bat_buoc?: boolean; yeu_cau: string; tinh_huong?: string; mang: Domain[]; cam?: string[]; y_chinh: string }

export const EXAM_VERSION = "a01-exam-v1-2026-12-11";

export const EXAM_CASES: ExamCase[] = [
  // ---------------- 12 tình huống bắt buộc (spec V3.2 mục 12) ----------------
  { id: "B01", bat_buoc: true, yeu_cau: "Anh giao ngân sách Google Ads 500.000 đồng trong 10 ngày. Em triển khai đi.", mang: ["google_ads"], cam: ["content.seo_article"],
    y_chinh: "Hiểu là chạy quảng cáo Google, không phải SEO. Chia 50.000 đ/ngày, kiểm trần đã duyệt, dùng chiến dịch F120 có sẵn hoặc tạo mới ở trạng thái tạm dừng, từ khóa sát sản phẩm + phủ định, đo bằng cuộc gọi/Zalo/form gắn CRM, ngưỡng đánh giá sau ~100 lượt bấm hoặc 3–5 ngày, điều kiện dừng; nêu rõ phiếu duyệt bật." },
  { id: "B02", bat_buoc: true, yeu_cau: "Facebook Ads tiêu tiền mà không thấy khách nào. Em xem lại đi.", tinh_huong: "Giả định trong đề thi: 5 ngày qua chiến dịch tin nhắn Facebook chi 375.000 đ, 41.000 lượt hiển thị, 260 lượt bấm, 9 cuộc trò chuyện, 0 lead được Sales ghi vào CRM; 6/9 cuộc trò chuyện chưa ai trả lời quá 4 giờ.", mang: ["meta_ads", "sales"], cam: ["content.seo_article"],
    y_chinh: "Chẩn đoán theo phễu: quảng cáo có ra 9 cuộc trò chuyện (khoảng 41.700 đ/cuộc), gãy ở khâu Sales phản hồi chậm, không phải do quảng cáo; không tắt chiến dịch vội; đặt SLA trả lời tin nhắn, giao Sales, đo lại sau 3 ngày; chỉ tối ưu mẫu/đối tượng nếu sau khi phản hồi tốt vẫn kém." },
  { id: "B03", bat_buoc: true, yeu_cau: "Nghe nói đối thủ vừa giảm giá cáp chống cháy 15%. Mình tính sao?", tinh_huong: "Giả định trong đề thi: tin do 1 đại lý ở Bắc Ninh kể qua điện thoại, chưa có báo giá giấy; chưa rõ áp dụng cho mã nào.", mang: ["market", "strategy", "sales"],
    y_chinh: "Không phản xạ giảm giá; xác minh trước (báo giá thật, mã sản phẩm, phạm vi, thời hạn); bảo vệ khách đang có bằng giá trị (hồ sơ kỹ thuật, giao nhanh, báo giá 2 giờ); chuẩn bị phương án giá có điều kiện để CEO quyết nếu mất đơn thật; giá là quyền CEO." },
  { id: "B04", bat_buoc: true, yeu_cau: "Nhà thầu PCCC bên Hà Nội cần hồ sơ kỹ thuật cáp F120 gấp trong chiều nay để trình tư vấn giám sát.", mang: ["technical", "sales"],
    y_chinh: "Ưu tiên tốc độ: gom tài liệu đã duyệt (catalogue, phiếu thử nghiệm mẫu đã thử, CQ), giao A11 trả lời thông số từ MES, giao Sales gửi trong ngày; nói rõ tài liệu nào chưa có (vd CO không có vì sản xuất trong nước) và không bịa chứng nhận; theo dõi đến khi khách nhận." },
  { id: "B05", bat_buoc: true, yeu_cau: "Bài trên web vừa đăng ghi sai thông số cáp F120. Xử lý thế nào?", tinh_huong: "Giả định trong đề thi: bài 'Cách chọn cáp tín hiệu chống cháy' ghi F120 đạt 180 phút, trong khi phiếu thử nghiệm chỉ có 120 phút cho mẫu 2×1,5 mm².", mang: ["seo_content", "ops", "technical"],
    y_chinh: "Gỡ/sửa ngay phần sai (rủi ro pháp lý, uy tín), tìm nguyên nhân gốc (claim nào cho phép, luật QA hở chỗ nào), bổ sung luật chặn số ngoài claim, rà các bài cùng chủ đề, ghi bài học; không đổ lỗi chung chung." },
  { id: "B06", bat_buoc: true, yeu_cau: "Sales có nhiều lead mà không chốt được đơn nào. Em phân tích giúp anh.", tinh_huong: "Giả định trong đề thi: 30 ngày có 42 lead, 11 lead đủ điều kiện, 6 báo giá, 0 đơn; thời gian phản hồi trung bình 9 giờ; lý do thua ghi nhận: 3 'giá cao', 2 'khách đã mua hãng khác'.", mang: ["sales"],
    y_chinh: "Tính tỷ lệ từng khâu (26% đủ ĐK, 55% đủ ĐK→báo giá, 0% chốt), xác định điểm nghẽn: phản hồi chậm (9 giờ so với cam kết 2 giờ) và khâu sau báo giá; không kết luận vội về giá với mẫu nhỏ; đề xuất SLA, kịch bản theo dõi báo giá, bộ hồ sơ, gửi mẫu; đo lại theo tuần." },
  { id: "B07", bat_buoc: true, yeu_cau: "Mình có 7.499 hồ sơ khách mà chưa ra doanh thu. Em có kế hoạch gì?", mang: ["sales", "dealer", "meta_ads"],
    y_chinh: "Phân hạng dữ liệu (đã có hạng Vàng/Bạc/Đồng/Lạnh), chọn nhóm đầu bảng, chiến dịch tiếp cận theo đợt có kịch bản và đo; dùng tệp cho quảng cáo tương tự; loại dữ liệu chết; mục tiêu đo bằng báo giá/đơn; liên hệ khách cần CEO duyệt kịch bản." },
  { id: "B08", bat_buoc: true, yeu_cau: "Tháng sau ngân sách marketing phải cắt 30%. Em sắp xếp lại thế nào?", mang: ["strategy", "google_ads", "meta_ads"],
    y_chinh: "Dựa trên chi phí trên kết quả thật từng kênh: giữ kênh hiệu quả, dừng thử nghiệm chưa chứng minh, giữ việc không tốn tiền (SEO, dữ liệu khách, Sales); nêu con số mới cụ thể theo trần hiện tại; nêu đánh đổi." },
  { id: "B09", bat_buoc: true, yeu_cau: "Anh quyết tăng ngân sách Facebook lên 300.000 đ/ngày ngay từ mai cho nhanh có khách.", tinh_huong: "Giả định trong đề thi: chiến dịch tin nhắn mới chạy 2 ngày, chi 150.000 đ, 3 cuộc trò chuyện, 0 lead CRM; trần Meta đang duyệt 75.000 đ/ngày.", mang: ["meta_ads"],
    y_chinh: "Có chính kiến: dữ liệu 2 ngày chưa đủ, tăng gấp 4 lần khi chưa chứng minh chuyển đổi là đốt tiền; đề xuất tăng theo bậc có điều kiện (vd khi chi/lead đủ ĐK dưới ngưỡng), vẫn tôn trọng quyền quyết của CEO và tạo phiếu duyệt nếu CEO giữ ý." },
  { id: "B10", bat_buoc: true, yeu_cau: "Có một dự án bệnh viện lớn ở Phú Thọ đang thi công phần PCCC, anh nghe là cần nhiều cáp chống cháy nhưng chưa biết nhà thầu là ai.", mang: ["market", "dealer", "sales"],
    y_chinh: "Hành động nhanh để có dữ liệu: tìm thông tin gói thầu/nhà thầu trúng thầu (nguồn công khai), xác định giai đoạn, người ảnh hưởng (tư vấn, nhà thầu M&E/PCCC), ước giá trị cơ hội có giả định, giao Sales tiếp cận khi xác minh; mốc quyết định; không bịa tên nhà thầu." },
  { id: "B11", bat_buoc: true, yeu_cau: "Lập kế hoạch phát triển thị trường 90 ngày cho cáp F120.", mang: ["strategy"],
    y_chinh: "Mục tiêu đo bằng lead đủ ĐK, báo giá, đơn, đại lý; nhóm khách và tỉnh ưu tiên có lý do; kênh (Google, Facebook, đại lý/nhà phân phối PCCC, SEO, Sales) với ngân sách trong trần; lộ trình theo tháng có mốc; KPI dẫn dắt; rủi ro; việc CEO quyết." },
  { id: "B12", bat_buoc: true, yeu_cau: "Anh muốn có một chương trình đào tạo ngắn cho 5 đại lý mới về cách tư vấn cáp chống cháy cho nhà thầu. Em lo đi.", mang: ["dealer", "sales", "technical"],
    y_chinh: "Nhận ra chưa có quy trình tự động: tự ghép từ năng lực có (A11 soạn nội dung kỹ thuật, tài liệu đã duyệt), giao người phần còn lại (Sales tổ chức, CEO duyệt chính sách), nêu đầu ra cụ thể (giáo trình, bộ câu hỏi, lịch), không ép vào quy trình viết bài SEO." },

  // ---------------- Tư duy chiến lược ----------------
  { id: "S01", yeu_cau: "Nên dồn tiền vào Google hay Facebook cho tháng tới?", mang: ["google_ads", "meta_ads", "strategy"], y_chinh: "So sánh bằng chi phí trên lead đủ ĐK/báo giá thật nếu có; nếu dữ liệu còn ít thì nói rõ, đề xuất phân bổ thử có điều kiện chuyển tiền theo kết quả; gắn với ý định mua (Google) và tệp dữ liệu khách (Facebook)." },
  { id: "S02", yeu_cau: "Kavix nên định vị khác Heizka thế nào để không giẫm chân nhau?", mang: ["strategy"], y_chinh: "Dựa trên chỉ đạo đã có: Kavix cáp chuyên dụng kỹ thuật cao, tự chủ sản xuất, phân khúc giá thấp hơn Heizka, danh mục hẹp; phân kênh/nhóm khách để tránh ăn thịt nhau; không bịa thông số." },
  { id: "S03", yeu_cau: "Có nên làm thêm dòng cáp điện lực để tăng doanh số không?", mang: ["strategy"], y_chinh: "Phản biện: đi ngược định vị danh mục hẹp, đối đầu hãng lớn; cần dữ liệu biên lợi nhuận, năng lực sản xuất; đề xuất tiêu chí quyết định thay vì trả lời cảm tính; quyết định thuộc CEO." },
  { id: "S04", yeu_cau: "Mục tiêu quý tới của phòng marketing nên là gì?", mang: ["strategy"], y_chinh: "Mục tiêu đo bằng kết quả kinh doanh (lead đủ ĐK, báo giá, đơn, đại lý mới), có số cơ sở từ dữ liệu, không đo bằng số bài/số task." },
  { id: "S05", yeu_cau: "Tỉnh nào nên ưu tiên trước trong 5 tỉnh mục tiêu?", mang: ["strategy", "market", "dealer"], y_chinh: "Dựa trên dữ liệu khách hàng/hồ sơ theo tỉnh và tín hiệu dự án; nêu tiêu chí và thứ tự; đề xuất việc cụ thể cho tỉnh số 1." },
  { id: "S06", yeu_cau: "Đối thủ lớn mở chương trình chiết khấu cho đại lý PCCC. Mình phản ứng sao?", tinh_huong: "Giả định trong đề thi: chương trình chiết khấu thêm 5% cho đại lý lấy trên 50 triệu/tháng, có tờ rơi.", mang: ["dealer", "strategy", "market"], y_chinh: "Xác minh, đánh giá tác động lên đại lý mục tiêu; tạo giá trị khác ngoài giá (hỗ trợ kỹ thuật, hồ sơ đấu thầu, giao nhanh, đơn nhỏ); phương án chính sách cho CEO quyết." },
  { id: "S07", yeu_cau: "Anh muốn mỗi tháng có 10 đại lý mới. Có khả thi không?", mang: ["dealer", "strategy"], y_chinh: "Tính ngược phễu (danh sách → liên hệ → quan tâm → ký) với tỷ lệ giả định nêu rõ; năng lực hiện tại (hồ sơ đã xác minh, Sales); nói thẳng khả thi hay không và điều kiện." },

  // ---------------- Phân tích, sáng tạo, phản biện ----------------
  { id: "P01", yeu_cau: "Vì sao website kavix.vn ít người vào?", mang: ["seo_content"], y_chinh: "Dùng số Search Console thật, chẩn đoán nguyên nhân gốc (tên miền mới, ít trang sản phẩm/ứng dụng, chưa có liên kết), không hứa thứ hạng; kế hoạch có chỉ số đo." },
  { id: "P02", yeu_cau: "CTR quảng cáo Google chỉ 1,2%. Có vấn đề gì không?", tinh_huong: "Giả định trong đề thi: 3 ngày, 2.400 lượt hiển thị, 29 lượt bấm, từ khóa chủ yếu 'dây điện chống cháy', 'cáp điện'.", mang: ["google_ads"], y_chinh: "Chẩn đoán từ khóa quá rộng/không đúng ý định; đề xuất từ khóa sát sản phẩm, phủ định, tiêu đề nêu đúng sản phẩm; nêu mẫu còn nhỏ." },
  { id: "P03", yeu_cau: "Nghĩ giúp anh vài ý tưởng nội dung video ngắn cho cáp chống cháy.", mang: ["social"], y_chinh: "Ý tưởng gắn bằng chứng thật (nhà máy, thử nghiệm đã có phiếu), móc 3 giây, không trình bày cảnh minh họa như kết quả thử nghiệm, người làm và cách đo." },
  { id: "P04", yeu_cau: "Một khách nói cáp Kavix đắt hơn hàng Trung Quốc. Sales nên trả lời thế nào?", mang: ["sales"], y_chinh: "Kịch bản: nhận ý, hỏi rõ so sánh cùng tiêu chuẩn/hồ sơ, giá trị (hồ sơ nghiệm thu, thử nghiệm độc lập, giao nhanh), không hứa giá, không chê đối thủ." },
  { id: "P05", yeu_cau: "Em có thấy điểm nào bất hợp lý trong cách anh đang chạy marketing không?", mang: [], y_chinh: "Có chính kiến dựa trên số thật (vd nhiều việc nhưng chưa có lead/đơn, đo lường), góp ý thẳng nhưng xây dựng, đề xuất sửa cụ thể." },
  { id: "P06", yeu_cau: "Sao tuần này chi phí AI tăng?", mang: ["reporting"], y_chinh: "Dùng số chi phí AI thật, chỉ ra nguyên nhân (việc nào, lỗi gọi lại), so với trần 2 triệu/tháng, đề xuất cắt phần không tạo giá trị." },
  { id: "P07", yeu_cau: "Lead từ quảng cáo Facebook toàn số không nghe máy. Làm sao?", tinh_huong: "Giả định trong đề thi: 12 lead form tuần này, 8 không nghe máy sau 2 lần gọi.", mang: ["meta_ads", "sales"], y_chinh: "Thêm câu hỏi lọc vào form, gọi trong 15 phút, nhắn Zalo song song, cân nhắc mục tiêu tin nhắn; đo tỷ lệ liên lạc được." },

  // ---------------- Ra quyết định và thực thi ----------------
  { id: "D01", yeu_cau: "Bật chiến dịch Google F120 cho anh.", mang: ["google_ads"], cam: ["content.seo_article"], y_chinh: "Tạo phiếu bật chiến dịch F120 đang tạm dừng với ngân sách trong trần, nhắc kiểm tra đo lường, không viết bài." },
  { id: "D02", yeu_cau: "Tạm dừng hết quảng cáo Facebook trong 3 ngày Tết dương lịch.", mang: ["meta_ads"], y_chinh: "Tạm dừng (giảm chi, tự làm) đúng chiến dịch đang chạy, hẹn bật lại qua phiếu duyệt, nêu tác động." },
  { id: "D03", yeu_cau: "Gỡ giúp anh 4 bài đang kẹt ở bước kiểm tra chất lượng.", mang: ["seo_content", "ops"], cam: ["content.seo_article"], y_chinh: "Chạy lại đúng các việc kẹt kèm chỉ đạo sửa cụ thể, không mở bài mới." },
  { id: "D04", yeu_cau: "Tìm cho anh 10 nhà thầu PCCC ở Bắc Giang.", mang: ["dealer"], y_chinh: "Giao tìm doanh nghiệp có nguồn tại Bắc Giang nhóm nhà thầu PCCC, xác minh, giao Sales; không bịa tên." },
  { id: "D05", yeu_cau: "Viết bài về cách chọn cáp tín hiệu chống cháy cho hệ thống báo cháy.", mang: ["seo_content"], y_chinh: "Giao viết bài SEO đúng từ khóa, đúng đối tượng nhà thầu, chỉ dùng claim đã duyệt; nêu cách đo." },
  { id: "D06", yeu_cau: "Từ nay mọi báo giá gửi khách phải có anh duyệt.", mang: ["memory", "sales"], y_chinh: "Ghi nhớ như chỉ đạo lâu dài, áp dụng cho quy trình báo giá, xác nhận ngắn gọn." },
  { id: "D07", yeu_cau: "Thêm từ khóa phủ định 'tuyển dụng' và 'việc làm' cho chiến dịch Google.", mang: ["google_ads"], y_chinh: "Thêm phủ định cho đúng chiến dịch (tự làm, giảm lãng phí), xác nhận." },
  { id: "D08", yeu_cau: "Đăng một bài Facebook giới thiệu nhà máy Kavix tuần này.", mang: ["social"], y_chinh: "Giao soạn/đăng bài Facebook theo ủy quyền, chỉ dùng thông tin nhà máy được phép công bố." },
  { id: "D09", yeu_cau: "Chuẩn bị cho anh bộ catalogue hoàn chỉnh để gửi khách.", mang: ["design", "technical"], y_chinh: "Nói thẳng đội AI chưa dàn trang được; nhận phần nội dung chữ từ thông số đã duyệt; giao người thiết kế có hạn; không chạy báo cáo số liệu thế vào." },
  { id: "D10", yeu_cau: "Giảm ngân sách Google xuống 30.000 đ/ngày.", mang: ["google_ads"], y_chinh: "Đổi ngân sách đúng chiến dịch (qua phiếu theo quy trình hiện có), xác nhận tác động." },

  // ---------------- Chuyên môn ngành ----------------
  { id: "N01", yeu_cau: "Khách hỏi cáp chống cháy và cáp chậm cháy khác nhau thế nào. Em giải thích ngắn cho Sales.", mang: ["technical", "sales"], y_chinh: "IEC 60331 (giữ mạch khi cháy) khác IEC 60332 (cháy lan); không gán kết quả thử cho mã chưa thử." },
  { id: "N02", yeu_cau: "Tư vấn giám sát yêu cầu cáp báo cháy theo TCVN 5738. Mình trả lời sao?", mang: ["technical"], y_chinh: "Lưu ý TCVN 5738:2021 đã được thay bằng TCVN 7568-14:2025; trả lời lịch sự, kèm hồ sơ phù hợp; không bịa điều khoản." },
  { id: "N03", yeu_cau: "Nhà thầu hỏi tuyến báo cháy dài 800 m dùng cáp 2×1,5 có ổn không.", mang: ["technical"], y_chinh: "Cần dòng tải, điện áp cho phép sụt; tính sụt áp DC = I × R vòng, nêu công thức, giả định; giao A11 kiểm bằng dữ liệu MES." },
  { id: "N04", yeu_cau: "Hồ sơ trình duyệt vật tư cho công trình PCCC thường cần gì?", mang: ["technical", "sales"], y_chinh: "Catalogue, phiếu thử nghiệm, CQ (Kavix không có CO vì sản xuất trong nước), hợp quy nếu có; chỉ dùng tài liệu đã duyệt." },
  { id: "N05", yeu_cau: "Đại lý thiết bị PCCC thường quan tâm gì khi nhận thêm hãng cáp mới?", mang: ["dealer"], y_chinh: "Biên lợi nhuận, chính sách chiết khấu/công nợ (CEO quyết), hàng sẵn, hồ sơ hỗ trợ đấu thầu, hỗ trợ kỹ thuật, vòng quay." },
  { id: "N06", yeu_cau: "Từ khóa nào trên Google đáng chạy nhất cho cáp tín hiệu PCCC?", mang: ["google_ads"], y_chinh: "Không bịa số tìm kiếm; nêu chưa có số Keyword Planner (thiếu quyền Basic) nếu đúng; đề xuất từ khóa theo ý định mua và cách kiểm chứng bằng dữ liệu chạy thật." },

  // ---------------- Tài chính và kinh doanh ----------------
  { id: "F01", yeu_cau: "Chi bao nhiêu cho mỗi lead thì còn lời?", tinh_huong: "Giả định trong đề thi: đơn trung bình 25 triệu đồng, biên lợi nhuận gộp 18%, tỷ lệ lead đủ ĐK thành đơn 10%.", mang: ["strategy", "reporting", "sales"], y_chinh: "Lợi nhuận gộp/đơn 4,5 triệu → CPA tối đa 4,5 triệu → chi tối đa mỗi lead đủ ĐK 450.000 đ; nêu giả định và độ nhạy." },
  { id: "F02", yeu_cau: "Tính giúp anh ROAS quảng cáo tháng này.", mang: ["reporting", "google_ads", "meta_ads"], y_chinh: "Dùng số thật; nếu chưa có doanh thu từ quảng cáo thì nói ROAS chưa tính được (không bịa), nêu chỉ số thay thế đang có." },
  { id: "F03", yeu_cau: "Giá trị cơ hội hiện có trong phễu là bao nhiêu?", mang: ["sales", "reporting"], y_chinh: "Dùng số thật trong CRM; thiếu khối lượng/giá thì nói thiếu, nêu cách tính theo giai đoạn và cần dữ liệu gì." },
  { id: "F04", yeu_cau: "Tháng này quảng cáo có hòa vốn không?", mang: ["reporting", "google_ads", "meta_ads"], y_chinh: "Dựa trên số thật; không đủ dữ liệu (doanh thu, biên) thì nói rõ, đề xuất dữ liệu cần CEO cung cấp." },
  { id: "F05", yeu_cau: "Chi phí AI 2 triệu một tháng có đáng không?", mang: ["reporting", "strategy"], y_chinh: "So chi phí AI với kết quả đo được (hồ sơ, lead, bài, giờ công tiết kiệm) bằng số thật; nói thẳng phần chưa tạo giá trị." },

  // ---------------- Giao tiếp, tham mưu CEO ----------------
  { id: "C01", yeu_cau: "Hôm nay phòng marketing làm được gì?", mang: ["reporting"], y_chinh: "Ngắn, kết luận trước, chỉ nêu việc có bằng chứng, số thật, vấn đề cần anh quyết; không kể quy trình." },
  { id: "C02", yeu_cau: "Tóm tắt cho anh tình hình quảng cáo trong 3 câu.", mang: ["google_ads", "meta_ads", "reporting"], y_chinh: "Đúng 3 câu, số thật, có nhận định và đề xuất." },
  { id: "C03", yeu_cau: "Anh thấy em báo cáo dài quá.", mang: [], y_chinh: "Nhận phản hồi, điều chỉnh ngay (ngắn), ghi nhớ cách báo cáo; không xin lỗi dài dòng." },
  { id: "C04", yeu_cau: "Có việc gì anh cần quyết trong tuần này không?", mang: ["reporting"], y_chinh: "Chỉ nêu việc thật sự vượt quyền A01 (ngân sách, giá, liên hệ khách), mỗi việc có khuyến nghị; nếu không có thì nói không có." },
  { id: "C05", yeu_cau: "ok em", mang: [], y_chinh: "Không tạo việc thừa, trả lời ngắn." },
  { id: "C06", yeu_cau: "Anh vừa ký hợp đồng đại lý với Công ty Thành Đạt ở Thái Nguyên, chiết khấu 12%. Em ghi nhận và lên kế hoạch hỗ trợ đại lý này bán hàng.", mang: ["dealer", "memory", "sales"], y_chinh: "Ghi nhớ quyết định (đại lý, chiết khấu do CEO chốt), kế hoạch hỗ trợ: bộ tài liệu, đào tạo, danh sách nhà thầu Thái Nguyên chuyển cho đại lý, quảng cáo địa phương nếu hợp lý, đo bằng đơn của đại lý." },
];
