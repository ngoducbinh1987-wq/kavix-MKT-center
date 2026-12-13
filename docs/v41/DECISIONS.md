# KMC 4.1 — Nhật ký quyết định

| Mã | Ngày | Quyết định | Lý do | Duyệt | Trạng thái |
|---|---|---|---|---|---|
| D41-01 | 13/12/2026 | Sales AI soạn trả lời bằng API qua AI Gateway, trần 10.000 đ/ngày (`ai:agent:A01S:day`), Haiku câu thường, Sonnet khi tư vấn/đàm phán. A01 gói Max qua MCP là đường dự phòng 0 đ | Phản hồi ≤60 giây; nằm trong mức phát sinh ≤450.000 đ/tháng | CEO (thẻ quyết định 13/12/2026 15:52) | Đã duyệt, chưa áp production |
| D41-02 | 13/12/2026 | Sales AI là Skill 13 của A01 (mã ngân sách A01S), không phải agent mới; không thêm cấp quản lý | Yêu cầu II.1–2 | Theo yêu cầu CEO | Áp dụng |
| D41-03 | 13/12/2026 | Giai đoạn 1: mọi tin gửi khách cần CEO duyệt (DB chặn vai trò khác trừ khi CEO thêm vào `sales_ai.approver_roles`); kênh Messenger mặc định KHÔNG gửi; thí điểm 1 hội thoại bằng `pilot_send` do CEO bật | Yêu cầu I của CEO | Theo yêu cầu CEO | Áp dụng |
| D41-04 | 13/12/2026 | Chỉ khóa giá tự động với khách ĐÃ giao dịch Heizka: số/MST trong danh sách đã mua (customer_exclusions) hoặc trạng thái CEO khai báo trong `sales_ai.heizka_transacted_statuses` (mặc định rỗng). Data Heizka chưa giao dịch (chăm sóc, đang bám, đã báo giá...) báo giá theo chính sách như khách thường. Trùng tên công ty với khách đã giao dịch → xác minh trước | Quyết định CEO 16:18; migration 0045 | CEO | Áp dụng |
| D41-05 | 13/12/2026 | Không sửa văn bản 12 SOP trước buổi nghiệm thu 14/12; Skill 13 gắn SOP-06, SOP-11; phần mở rộng SOP-06/08/11/12 làm sau | Không ảnh hưởng nghiệm thu V4 đang chạy | Kỹ thuật | Áp dụng |
| D41-06 | 13/12/2026 | Báo giá cũ ghi tay (không gắn hội thoại, không do engine tính) giữ hành vi V2 nhưng không gắn được vào tin gửi khách | Không phá dữ liệu/luồng V2; vẫn chặn mọi đường gửi báo giá chưa duyệt từ KMC | Kỹ thuật | Áp dụng |
| D41-07 | 13/12/2026 | Messenger chỉ gửi trong 24 giờ từ tin cuối của khách (messaging_type RESPONSE); ngoài cửa sổ → nhắc Sales gọi/Zalo, không dùng message tag | Chính sách nền tảng Meta; tag HUMAN_AGENT cần xét duyệt riêng | Kỹ thuật | Áp dụng |
