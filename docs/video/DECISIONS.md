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
