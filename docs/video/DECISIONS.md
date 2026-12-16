# AI Video Studio — quyết định

| Mã | Ngày | Quyết định | Lý do | Duyệt |
|---|---|---|---|---|
| V-001 | 14/12/2026 | Video là loại nội dung của A01 (Skill video, W30 + công cụ video_*), không thêm agent | Nguyên tắc CEO: không thêm agent | Theo yêu cầu CEO |
| V-002 | 14/12/2026 | Byte tư liệu/video lưu trên đĩa VPS, DB chỉ giữ metadata | Supabase gói free 1 GB/50 MB tệp | Kỹ thuật |
| V-003 | 14/12/2026 | Worker trong Docker trên VPS, không mật khẩu DB/khóa AI, chỉ gọi API KMC bằng VIDEO_WORKER_TOKEN | Least privilege; render nặng không chạy được trên Vercel | Kỹ thuật (CEO tự chạy bộ cài) |
| V-004 | 14/12/2026 | CEO duyệt video = bản xuất đăng tay (manual_export); chưa đăng tự động video lên Facebook/TikTok | Chưa có tích hợp đăng video đã kiểm; không đăng khi chưa duyệt | Kỹ thuật |
| V-005 | 14/12/2026 | Bảng thông số trong video dựng từ MES bằng code, AI không viết số | Quy tắc CEO 13/12 (theo MES) | Theo quy tắc CEO |
| V-006 | 14/12/2026 | Giọng đọc FPT.AI và AI nhìn ảnh TẮT mặc định (fail closed) | Cần khóa/duyệt chi phí | Chờ CEO |
| V-007 | 14/12/2026 | P0_AUDIT ghi "Max không có API credit" đã lỗi thời: từ 07/10/2026 Max có 100 USD/tháng credit API; CEO chọn liên kết vào org Console của KMC | Tài liệu Anthropic | CEO 14/12 22:05 |
| V-008 | 15/12/2026 | Mọi video: logo KAVIX góc trên phải + hotline dưới logo suốt video + cảnh kết có số điện thoại. Hotline lấy từ video_studio.hotline (0965 639 719, CEO cung cấp 10/12), hệ thống ghi đè, AI không tự viết số; thiếu hotline = không dựng, QA chặn | Yêu cầu CEO 15/12 23:02 | CEO |
| V-009 | 15/12/2026 | Tự làm video theo kế hoạch CMO: auto_mode bật → ngày auto_days từ auto_hour (mặc định T3/T5/T7 08:00) tạo 1 việc W30; đề bài từ kế hoạch A01 (công cụ video_len_lich, org_settings video_plan), hết đề bài thì xoay vòng template đủ cảnh quay thật | Yêu cầu CEO 15/12; không thêm agent, dùng tick + W30 sẵn có | CEO |
| V-010 | 15/12/2026 | Thay V-004 khi publish_facebook bật: CEO duyệt từng video → outbox đăng bản điểm QA cao nhất lên Fanpage (kiểm lại phê duyệt, mã băm tệp, nút dừng channel:social; không tự thử lại khi kết quả không rõ). Vẫn ghi bản xuất tay | Yêu cầu CEO 15/12; dùng lại metaPagePostVideo đã chạy thật | CEO |
| V-011 | 16/12/2026 | Ảnh bài Facebook (W24): khi org_settings social_photo.enabled, lấy ảnh đại diện bài kavix.vn (chỉ thư viện kavix.vn), dựng bằng sharp trên Vercel: cắt 4:5 1080×1350 theo vùng chú ý, chỉnh sáng/tương phản nhẹ, logo KAVIX + hotline góc trên phải. Không dùng AI vẽ/sửa ảnh. AI (tier cheap) chỉ kiểm ảnh mờ/sai/đối thủ; chưa đạt hoặc AI không chạy → không tự duyệt theo fb_autopublish, CEO xem ảnh ở trang duyệt. Mã băm ảnh nằm trong phiên bản + phạm vi duyệt; lúc đăng dựng lại từ nguồn, lệch mã băm → chặn. Đăng dạng ảnh + lời + "Đọc chi tiết: link" + hotline. Lỗi dựng ảnh → đăng dạng link như cũ | CEO chọn "Làm bước xử lý ảnh" 16/12 07:08 | CEO |
