# Rà soát năng lực đội Agent — 06/12/2026

CEO yêu cầu: chủ động xử lý, đề xuất phương án, không nói "không" với yêu cầu.

## Nguyên tắc chung (áp cho cả 10 Agent — cấu hình v3, migration 0010)
1. Thiếu đầu vào → tự tìm trong dữ liệu hệ thống: Search Console, Kho kiến thức, claim đã duyệt, danh mục trang, tỉnh mục tiêu, CRM.
2. Vẫn thiếu → làm phần làm được + 2–3 phương án cụ thể (việc gì, ai làm, link) để CEO chọn.
3. Không bao giờ chạy với giá trị giữ chỗ (`<UNKNOWN>`, N/A…) — `cleanParams` chặn ở tầng tạo chuỗi việc.
4. Chỉ dừng ở ranh giới an toàn (không bịa thông số/chứng nhận, không tự đăng, không gửi khách, không chi tiền) — khi dừng luôn kèm cách gỡ.
5. Thông báo/email gồm: tóm tắt + đề xuất + việc cần bổ sung, có link bấm được.

## Từng Agent
| Agent | Trước | Sau |
|---|---|---|
| A01 Giám đốc | Thiếu từ khóa vẫn giao việc với `<UNKNOWN>`; câu hỏi lại chỉ nằm trong log; "nhà thầu" bị hiểu là tìm đại lý; yêu cầu chiến lược → "chưa có quy trình tự động" | Tự chọn từ khóa từ truy vấn Search Console thật (loại truy vấn thương hiệu/mã số) hoặc mẫu theo dòng SP có claim; chạy 1 bài (giữ ngân sách ngày), còn lại thành đề xuất gửi email; W02 thiếu tỉnh → tỉnh mục tiêu; yêu cầu không khớp quy trình → tự lập phương án SEO / đại lý / KPI từ dữ liệu; nhắc claim chờ duyệt kèm link |
| A02 Nghiên cứu | Không có URL → dừng; không đọc được → thất bại | Tự dùng nguồn đã lưu (`research_sources`); không có → phương án cụ thể (mẫu giao việc kèm URL, lưu nguồn dùng chung) |
| A03 SEO | Thiếu từ khóa → dừng; "… khí gì" bị coi là bài bán hàng | Tự chọn từ khóa như A01; nhận đúng câu hỏi "gì / như thế nào / bao nhiêu" là bài hỏi đáp |
| A04 Nội dung | Bài kỹ thuật thiếu claim → "không viết" | Vẫn không viết thông số chưa có chứng cứ (quy tắc T15), nhưng nêu: claim nào đang chờ duyệt (link), mã SP nào đã có claim, Kỹ thuật cần nhập gì; tự chạy lại ngay khi claim được duyệt |
| A07 Đại lý | Không có nguồn → dừng | Tỉnh có sẵn → chấm lại CRM; vẫn trống → 3 phương án: CSV (/crm?tab=import), giao kèm website doanh nghiệp (A07 tự đọc), nghiên cứu nguồn trước |
| A10 QA | Fail 2 vòng → "chờ người xử lý" | Liệt kê từng lỗi cần sửa + đoạn văn + link mở bài + hướng xử lý claim |
| A05 Sáng tạo, A06 Mạng xã hội, A08 Quảng cáo, A09 Chăm sóc lead | Chưa xây (P1/P2), đang tắt | Giữ tắt. Đề xuất ưu tiên xây A09 (soạn nháp trả lời lead cho Sales) vì đã có lead thật từ form |

## Màn duyệt
- Tách nút: "Duyệt phiên bản này" (xanh, to) và "Từ chối…" (thu gọn, bắt buộc lý do ≥5 ký tự).
- Chặn từ chối khi ghi chú chỉ là "ok / đồng ý / duyệt…" (nghi bấm nhầm).
- Kho kiến thức: nút từ chối tài liệu cũng thu gọn riêng.

## Kiểm thử
`tests/planner_proposals.test.ts` (14 ca, gồm đúng dữ liệu Search Console thật và 2 yêu cầu CEO ngày 06/12) + `tests/unit.test.ts`: 37/37 pass. tsc, eslint sạch.
