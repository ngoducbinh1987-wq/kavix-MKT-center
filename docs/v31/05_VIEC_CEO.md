# V3.1 — Danh sách duy nhất CEO cần xử lý (10/12/2026)

Xếp theo thứ tự chặn việc. Mã bí mật anh tự nhập vào Vercel (Settings → Environment Variables) hoặc qua lệnh máy chủ; không gửi vào chat.

| # | Việc | Vì sao cần | Mất bao lâu |
|---|---|---|---|
| 1 | **Duyệt đưa V3.1 lên hệ thống thật:** chạy migration 0031 (chỉ thêm, có đường lùi), gộp nhánh `v3.1` vào `dev` | Có Lead-to-Deal và bộ quảng cáo chạy thật; chưa chi tiền | Anh trả lời "duyệt" |
| 2 | **Tạo tài khoản Sales trong KMC** (anh Giang và người gọi khách). Gửi tỉnh phụ trách và xác nhận hạn liên hệ 15 phút / 2 giờ / 24 giờ | Hiện 0 Sales: mọi lead về anh. Lead Gấp cần người gọi trong 15 phút | 10 phút |
| 3 | **Chọn ngân sách quảng cáo:** 10, 20 hay 30 triệu/tháng (khuyến nghị 10 triệu trong 4 tuần đầu, xem 04_NGAN_SACH_THU_NGHIEM.md) | Chưa có trần thì hệ thống không bật được quảng cáo | Anh chọn |
| 4 | **Google Ads API:** (a) xin developer token trong Google Ads → Công cụ → API Center (Google duyệt "Basic access" vài ngày); (b) cho phép KMC truy cập tài khoản 787-483-0498 bằng một lần đăng nhập Google (em gửi đường dẫn); (c) cho biết có tài khoản quản lý (MCC) không | Tạo, sửa, đọc chiến dịch, từ khóa, cụm tìm kiếm | 15 phút + chờ Google duyệt |
| 5 | **Meta:** (a) tạo mã system user `kmc-reader` có quyền ads_management, ads_read, leads_retrieval, pages_manage_ads, pages_read_engagement; (b) mã trang Kavix Việt Nam; (c) App Secret của ứng dụng KAVIX Marketing Center; (d) tạo Pixel cho kavix.vn và mã Conversions API | Tạo, tạm dừng quảng cáo, nhận Lead Ads về CRM, đo chuyển đổi web | 20 phút |
| 6 | **Duyệt nội dung quảng cáo** (03_THU_VIEN_QUANG_CAO.md) và **bố cục 4 trang đích** (02_LANDING_VA_DO_LUONG.md) | Trang đích phải có trước khi chạy quảng cáo | Anh đọc, sửa |
| 7 | **Ảnh và video thật:** cáp F120 (cắt lớp, cuộn 500 m), dây chuyền và khâu QC tại BMT | Quảng cáo không dùng ảnh AI hoặc ảnh không rõ nguồn | Quay chụp 1 buổi |
| 8 | **Số hotline và Zalo** dùng trên trang đích và quảng cáo | Không tự điền số | 1 phút |
| 9 | **Chốt mã cáp 2 × 2,5 mm²:** catalogue ghi F120-KV20S2LZ, MES ghi F120-KV25S2LZ | Chưa chốt thì không dùng mã trong quảng cáo | 1 phút |
| 10 | **Có chính sách đại lý chưa?** Nếu chưa, bỏ nhóm quảng cáo đại lý G4/B4–B6 | Không hứa điều chưa có | 1 phút |
| 11 | **Cho phép sửa plugin form trên kavix.vn:** thêm 5 ô ẩn gclid/gbraid/wbraid/fbclid/utm_id, ô đồng ý, nút Zalo | Biết lead đến từ quảng cáo nào, đo đến cấp đơn hàng | Anh duyệt, em sao lưu rồi sửa |

Việc đã có sẵn, không cần anh làm thêm: dừng khẩn cấp quảng cáo (Cài đặt → Kill switch → ads), trần cứng, nhật ký mọi lệnh, tự tạm dừng khi chạm trần tháng.
