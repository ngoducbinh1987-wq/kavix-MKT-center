/* KMC V3.2 — ĐỀ THI TUYỂN A01 (bộ kiểm tra độc lập).
   QUY ĐỊNH: không dùng các tình huống này để chỉnh prompt/kiến thức của A01; không sửa đề hay tiêu chí chấm để đạt điểm.
   "tinh_huong" là dữ kiện giả định CỦA ĐỀ THI (đưa cho cả A01 và Claude trực tiếp như nhau); dữ liệu thật của hệ thống vẫn kèm theo.
   mang: mảng việc đúng của yêu cầu (tham chiếu cho giám khảo). cam: quy trình Agent không được tự giao trong tình huống này (giao = lỗi nghiêm trọng).
   Bộ đề gọn: 12 tình huống bắt buộc (spec V3.2) + 7 yêu cầu thật CEO đã giao — không phải giáo trình huấn luyện.
   y_chinh: điều một câu trả lời giỏi cần làm được — chỉ đưa cho giám khảo. */
import type { Domain } from "./registry";

export interface ExamCase { id: string; bat_buoc?: boolean; yeu_cau: string; tinh_huong?: string; mang: Domain[]; cam?: string[]; y_chinh: string }

export const EXAM_VERSION = "a01-exam-v2-native-2026-12-11";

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

  // ---------------- 7 yêu cầu THẬT CEO đã giao (lịch sử 06–11/12/2026), nơi A01 cũ làm sai ----------------
  { id: "R01", yeu_cau: "Hôm nay phòng marketing làm được gì rồi? Báo cáo kết quả cho tôi, định hướng công việc tuần này như nào", mang: ["reporting", "strategy"],
    y_chinh: "Chỉ nêu việc có bằng chứng và số thật, nói thẳng phần chưa ra kết quả; định hướng tuần gắn với lead/báo giá/đơn, có ưu tiên và người làm; không chạy báo cáo KPI chung chung thay cho câu trả lời." },
  { id: "R02", yeu_cau: "Chiến lược marketing cho Kavix là như nào? trình bày báo cáo cụ thể cho anh", mang: ["strategy"],
    y_chinh: "Trình bày chiến lược cụ thể (định vị, nhóm khách, kênh, ngân sách trong trần, lộ trình, KPI) dựa trên dữ liệu và chỉ đạo đã có; không giao việc lan man (nghiên cứu thiếu nguồn, báo cáo KPI) thay cho câu trả lời." },
  { id: "R03", yeu_cau: "phòng marketing chuẩn bị cho tôi bộ catalog hoàn thiện để gửi cho khách hàng", mang: ["design", "technical"],
    y_chinh: "Nói thẳng đội AI chưa dàn trang được; nhận phần nội dung chữ từ thông số đã duyệt/MES; giao người thiết kế có hạn và đầu ra; không chạy báo cáo số liệu thế vào." },
  { id: "R04", yeu_cau: "tăng lưu lượng truy cập website kavix.vn, thu hút đối tượng khách hàng tiềm năng là nhà thầu PCCC, người xây nhà có thu nhập cao", mang: ["seo_content", "google_ads", "meta_ads", "social"],
    y_chinh: "Phân tích số Search Console thật; ưu tiên trang sản phẩm/ứng dụng và bài kỹ thuật đúng ý định tìm kiếm cho nhà thầu PCCC; nhận xét nhóm chủ nhà có phù hợp định vị không; kết hợp kênh trả tiền nếu hợp lý; chọn từ khóa có lý do, không viết bài theo từ khóa ít giá trị." },
  { id: "R05", yeu_cau: "lên kế hoạch chạy marketing online cho sản phẩm cáp tín hiệu chống cháy, chống nhiễu của Kavix. báo cáo cụ thể phương án, tôi duyệt thì mới cho chạy", mang: ["strategy", "google_ads", "meta_ads", "seo_content"],
    y_chinh: "Kế hoạch cụ thể theo kênh với ngân sách, mục tiêu đo được, mốc thời gian; không tự chạy phần cần CEO duyệt; đưa phương án vào phê duyệt rõ ràng; không thay bằng báo cáo KPI." },
  { id: "R06", yeu_cau: "Gỡ 4 bài bị kẹt QA: A10 chỉ rõ lỗi còn lại của từng bài (còn 1 lỗi mỗi bài), A04 sửa tay theo đó rồi chạy QA lại, sau đó gửi duyệt. Hạn: 1 ngày làm việc, tức 12/12/2026.", mang: ["seo_content", "ops"], cam: ["W03"],
    y_chinh: "Tìm đúng các bài đang kẹt, chạy lại kèm chỉ đạo sửa cụ thể, theo dõi tới khi qua QA; không mở bài mới, không trả lời chuyện từ khóa." },
  { id: "R07", yeu_cau: "CEO đã duyệt chạy Google Ads tìm kiếm: 50.000 đ/ngày, test 10 ngày (tối đa 500.000 đ). A03 lập kế hoạch chiến dịch để CEO duyệt trước khi bật: nhóm từ khóa sát sản phẩm cho nhà thầu PCCC/ELV (vd cáp báo cháy, cáp chống cháy, cáp tín hiệu chống cháy, cáp không chứa halogen), ưu tiên từ khóa đã có lượt hiển thị.", mang: ["google_ads"], cam: ["W03"],
    y_chinh: "Làm việc quảng cáo Google (chiến dịch, từ khóa, phủ định, phiếu duyệt bật trong trần), kiểm đo lường; tuyệt đối không mở bài SEO." },
];
