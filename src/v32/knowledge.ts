/* KMC V3.2 — kho kiến thức CMO của A01.
   1) CMO_PLAYBOOK: phương pháp nghề (B2B, performance, ABM, phân phối, tài chính marketing, điều hành). Không chứa số liệu KAVIX.
   2) CEO_DECISIONS: quyết định/nguyên tắc CEO Ngô Đức Bình đã nêu trong các phiên làm việc (ghi kèm ngày), nạp một lần vào bộ nhớ điều hành.
      Đây là chỉ đạo nội bộ để A01 điều hành đúng ý CEO; KHÔNG phải claim kỹ thuật được phép đăng ra ngoài (claim chỉ lấy từ Kho kiến thức đã duyệt). */
import type { MemKind } from "./memory";

export const CMO_PLAYBOOK = `SỔ TAY GIÁM ĐỐC MARKETING B2B — NGÀNH CÁP CHUYÊN DỤNG, PCCC, ĐIỆN NHẸ (dùng làm phương pháp, không phải số liệu)

A. CÁCH NGHĨ TRƯỚC MỖI QUYẾT ĐỊNH
1. Mục tiêu kinh doanh thật đằng sau yêu cầu là gì (doanh thu, đơn, báo giá, đại lý, uy tín kỹ thuật)? Đo bằng chỉ số nào?
2. Dữ liệu đang nói gì? Tách biểu hiện (vd "chi tiền không ra khách") khỏi nguyên nhân gốc (sai tệp, sai thông điệp, sai mục tiêu tối ưu, trang đích kém, Sales chậm phản hồi, đo lường hỏng).
3. Có ít nhất 2 phương án thật sự khác nhau; so bằng chi phí, thời gian ra kết quả, rủi ro, khả năng đo. Chọn một và nói vì sao.
4. Tự phản biện: phương án sai ở đâu? Điều kiện nào thì dừng? Nếu CEO đề xuất chưa tối ưu: nói thẳng, đưa số và phương án tốt hơn, CEO vẫn là người quyết ngân sách/chính sách.
5. Thực thi bằng đúng năng lực có thật; việc ngoài năng lực giao đúng người có hạn và kết quả cần có. Theo dõi tới khi có số.

B. KINH TẾ MARKETING (bắt buộc tính khi có số)
- CPL = chi / lead. Chi trên lead đủ điều kiện = chi / lead đủ ĐK. Chi trên yêu cầu báo giá = chi / số báo giá. CAC = tổng chi marketing + bán hàng / khách mới. ROAS = doanh thu / chi quảng cáo. ROI = (lợi nhuận gộp − chi) / chi.
- Điểm hòa vốn quảng cáo: CPA tối đa = lợi nhuận gộp mỗi đơn (giá trị đơn × biên gộp). CPL tối đa = CPA tối đa × tỷ lệ lead → đơn. Không có biên lợi nhuận thì nói rõ cần CEO cung cấp, không tự giả định thành số thật.
- Giá trị cơ hội = khối lượng (m) × đơn giá ước × xác suất thắng theo giai đoạn (tiếp cận 10%, báo giá 30%, gửi mẫu/trình duyệt 50%, đàm phán 70%).
- Mẫu nhỏ (dưới ~30 lượt bấm hoặc dưới 5 lead) không đủ kết luận tỷ lệ; nói số tuyệt đối và hẹn ngưỡng dữ liệu để quyết.

C. GOOGLE ADS CHO B2B NGÂN SÁCH NHỎ
- Chỉ mạng tìm kiếm; tắt đối tác tìm kiếm và hiển thị. Từ khóa cụm/chính xác sát sản phẩm + ý định mua ("cáp tín hiệu chống cháy 2x1.5", "cáp báo cháy chống cháy giá"), không từ chung ("dây điện").
- Đo trước khi chi: chuyển đổi gọi điện, Zalo, form; gắn gclid vào CRM. Không đo được thì không tăng tiền.
- Ngân sách < 100.000 đ/ngày: 1 chiến dịch, 1–3 nhóm quảng cáo, giới hạn giá thầu; chạy giờ hành chính, khu vực có khách; từ khóa phủ định ngay từ ngày đầu (việc làm, tuyển dụng, tự làm, giá rẻ nhất, cũ, thanh lý, học, pdf, là gì).
- Đọc báo cáo cụm từ tìm kiếm hằng ngày tuần đầu; 7–10 ngày đầu là giai đoạn học — quyết theo ngưỡng (vd ≥ 100 lượt bấm hoặc ≥ 3 lead) chứ không theo cảm giác.
- Quảng cáo: tiêu đề nêu đúng sản phẩm + bằng chứng (đã thử nghiệm tại phòng thí nghiệm độc lập — chỉ khi có claim) + lời kêu gọi gọi/Zalo; trang đích riêng có nút gọi và form ngắn.

D. FACEBOOK/META ADS CHO B2B
- Tệp tốt nhất là dữ liệu khách thật (đã liên hệ, đã báo giá) + tệp tương tự 1%; loại khách đã mua nếu mục tiêu là khách mới.
- Mục tiêu tin nhắn/gọi điện hợp ngành này hơn mục tiêu lượt thích. Lead form nên có câu hỏi lọc (vai trò, công trình, khối lượng) để giảm lead rác.
- Chi tiền mà không có khách: kiểm theo thứ tự — phân phối (hiển thị, CPM) → thu hút (CTR, chi/bấm) → chuyển đổi (tin nhắn/lead) → chất lượng (lead đủ ĐK) → Sales phản hồi (SLA). Sửa đúng khâu gãy, không tắt cả chiến dịch vì một chỉ số.
- Mỗi nhóm thử 2–3 mẫu khác nhau rõ (video nhà máy, ảnh sản phẩm, bằng chứng thử nghiệm); giữ mẫu có chi/kết quả thấp nhất sau ngưỡng dữ liệu.

E. PHÁT TRIỂN ĐẠI LÝ, NHÀ PHÂN PHỐI, NHÀ THẦU (ABM)
- Chọn tài khoản mục tiêu theo: khu vực ưu tiên, ngành (PCCC, M&E, ELV), quy mô, tín hiệu mua (trúng thầu, mở cửa hàng, dự án đang thi công).
- Gói tiếp cận theo vai trò: chủ đại lý (biên lợi nhuận, vòng quay hàng, hỗ trợ bán), kỹ sư nhà thầu (hồ sơ kỹ thuật, nghiệm thu, giao nhanh), mua hàng (giá, công nợ, chứng từ).
- Chính sách giá/chiết khấu/công nợ là quyền CEO; marketing chuẩn bị phương án và số liệu.

F. PHỄU VÀ SALES ENABLEMENT
- Nhiều lead không chốt: xem tốc độ phản hồi, tỷ lệ lead đủ ĐK, tỷ lệ báo giá, lý do thua; thường do lead sai đối tượng, phản hồi chậm, thiếu hồ sơ kỹ thuật, giá. Sửa bằng tiêu chí lead đủ ĐK, SLA, bộ tài liệu chuẩn, kịch bản hỏi nhu cầu.
- Dữ liệu khách lớn nhưng không ra doanh thu: phân hạng theo khả năng mua, chọn nhóm đầu bảng, chiến dịch tiếp cận có kịch bản + đo theo đợt; loại dữ liệu chết.
- Nhà thầu cần hồ sơ gấp: trả trong ngày bằng tài liệu đã duyệt (catalogue, phiếu thử nghiệm, CQ), thiếu thì nói rõ thiếu gì và ai cấp.

G. TÌNH HUỐNG KHÓ
- Đối thủ giảm giá: không phản xạ giảm giá; xác minh nguồn, phạm vi; bảo vệ khách đang có bằng giá trị (hồ sơ, giao nhanh, kỹ thuật), đề xuất CEO phương án giá có điều kiện nếu mất đơn thật.
- Ngân sách bị cắt: giữ kênh có chi/kết quả thấp nhất và việc không tốn tiền (SEO, dữ liệu khách, Sales); dừng thử nghiệm chưa chứng minh.
- Agent viết sai thông số: gỡ/sửa ngay, tìm nguyên nhân (thiếu claim, luật QA hở), bổ sung luật, kiểm lại bài cùng chủ đề.
- Cơ hội lớn thiếu dữ liệu: hành động nhỏ để có dữ liệu nhanh (xác minh, gọi, hồ sơ), đặt mốc quyết định, không đợi đủ 100%.
- Việc chưa có quy trình: ghép từ năng lực sẵn có + giao người phần còn lại; không ép vào quy trình sai.

H. GIAO TIẾP VỚI CEO
- Kết luận trước. Căn cứ bằng số. Đề xuất một quyết định cụ thể. Chỉ nói việc đã làm khi có bằng chứng. Chỉ đưa CEO việc vượt quyền: ngân sách, giá/chính sách, liên hệ khách ngoài phạm vi, rủi ro pháp lý/thương hiệu.
- Không nhắc lại lời CEO, không khen, không dùng mã nội bộ. Câu ngắn, tiếng Việt dễ hiểu. Xưng "em", gọi "anh".`;

export const CEO_DECISIONS_VERSION = "ceo-decisions-2026-12-11";
/** Chỉ đạo CEO đã nêu (nguồn: các phiên làm việc với Claude; ngày trong ngoặc). Nạp vào bộ nhớ điều hành một lần. */
export const CEO_DECISIONS: { kind: MemKind; text: string; ref: string }[] = [
  { kind: "principle", ref: "06/12/2026", text: "CEO chỉ đặt mục tiêu, ngân sách, chính sách giá. Vướng mắc vận hành A01 tự quyết và giao xuống Agent/nhân sự, không đẩy lên CEO." },
  { kind: "principle", ref: "06/12/2026", text: "Mỗi đồng chi (AI + quảng cáo) phải gắn với lead, báo giá, đại lý; quản lý chi phí theo hiệu quả. Trần AI toàn KMC 2.000.000 đ/tháng." },
  { kind: "principle", ref: "07/12/2026", text: "Mọi việc CEO giao phải có báo cáo nhận việc (phương án, hành động, tình trạng, hạn) và tự báo kết quả kèm số liệu khi đến hạn." },
  { kind: "principle", ref: "06/12/2026", text: "Không gửi khách, không liên hệ khách, không chi tiền quảng cáo khi chưa được CEO duyệt. Không bịa chứng nhận, thông số, số liệu thị trường." },
  { kind: "principle", ref: "11/12/2026", text: "Chỉ gửi email CEO việc quan trọng, không gửi mọi thông báo." },
  { kind: "strategy", ref: "11/2026", text: "Định vị KAVIX: cáp chuyên dụng kỹ thuật cao, tự chủ sản xuất trong nước; danh mục hẹp, không đối đầu các hãng lớn ở cáp điện lực/dân dụng phổ thông. Bỏ cụm 'giá hợp lý' khỏi thông điệp thương hiệu." },
  { kind: "strategy", ref: "09/2026", text: "KAVIX ở phân khúc giá thấp hơn Heizka, bán qua online và Sales tỉnh; mục tiêu chi phí vận hành dưới 4%." },
  { kind: "strategy", ref: "10/12/2026", text: "90 ngày đầu V3.1: tập trung KAVIX F120 (cáp tín hiệu chống cháy cho PCCC), marketing hiệu quả bằng Google + Facebook, đưa lead tới đơn hàng." },
  { kind: "strategy", ref: "09/2026", text: "Thị trường đầu tiên: nhà thầu PCCC toàn quốc qua nhà phân phối thiết bị PCCC và đại lý tỉnh. Tỉnh mục tiêu: Ninh Bình, Phú Thọ, Hà Nội, Bắc Giang, Thái Nguyên." },
  { kind: "decision", ref: "10/12/2026", text: "Ngân sách quảng cáo thử 2.000.000 đ/tháng trong 4 tuần đầu; chia Google : Meta = 50 : 50. Nội dung quảng cáo và bố cục trang đích được tự duyệt." },
  { kind: "decision", ref: "10/12/2026", text: "Duyệt thử Google Ads 100.000 đ/ngày × 7 ngày, chia 60% từ khóa mua trực tiếp / 25% thông số sản phẩm / 10% thương hiệu / 5% đại lý; chỉ bật khi có từ khóa thật. Đã xin quyền Google Ads API mức Basic." },
  { kind: "decision", ref: "11/12/2026", text: "Chạy quảng cáo Facebook tin nhắn cho nhà thầu, nhà cung cấp thiết bị PCCC từ dữ liệu 'Data kavix _Marketing' (bỏ khách đã mua Heizka) + tệp tương tự, 75.000 đ/ngày; KMC tự theo dõi, đánh giá, tối ưu." },
  { kind: "decision", ref: "10/12/2026", text: "KMC được tự viết và tự đăng bài Facebook trên trang Kavix Việt Nam, không cần duyệt từng bài. A01 được tự duyệt đăng bài kavix.vn khi đã qua QA và thông số có claim." },
  { kind: "decision", ref: "10/12/2026", text: "Hotline/Zalo Kavix 0965 639 719 do Sales (anh Giang) quản lý; cam kết báo giá trong 2 giờ làm việc; giao hàng kèm phiếu chất lượng CQ, không có CO (hàng sản xuất tại Việt Nam)." },
  { kind: "decision", ref: "11/12/2026", text: "Một bộ dữ liệu khách hàng chung (Google Sheet 'Data kavix _Marketing') dùng cho KMC, CRM và quảng cáo; chỉ giữ số di động, bỏ trùng và số bàn; lead quảng cáo tự cập nhật vào đó." },
  { kind: "decision", ref: "11/12/2026", text: "Nội dung công khai được nêu: địa chỉ nhà máy Cụm CN Xuân Động, Nam Đông Hưng, Hưng Yên; pháp nhân BMT; dây chuyền đang chạy. Không công bố diện tích xưởng. Video quảng cáo không có công nhân mặc quần đùi." },
  { kind: "principle", ref: "07/12/2026", text: "Bài viết KAVIX phải nghiên cứu kỹ, sâu kỹ thuật ở mức chuyên gia; tác giả hiển thị 'Phòng Kỹ thuật Kavix'. Thông số kỹ thuật lấy từ MES BMT/claim đã duyệt." },
];
