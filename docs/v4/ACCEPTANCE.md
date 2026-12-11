# KMC V4.0 — Tiêu chuẩn nghiệm thu và bằng chứng

Nguồn: MASTER_SPEC §XXII–XXIII. Tách **nghiệm thu kỹ thuật** và **nghiệm thu kinh doanh**. Không tự chấm A01; người chấm độc lập (A02 + rubric + CEO kiểm).

## Kỹ thuật

| Tiêu chí | Yêu cầu | Kết quả | Bằng chứng |
|---|---:|---|---|
| Năng lực A01 | >90/100, mỗi nhóm ≥85% | Chưa đo | — |
| Năng lực A02 | >90/100 | Chưa đo | — |
| Hiểu đúng chỉ đạo CEO | ≥98% | Chưa đo | — |
| Lỗi kỹ thuật | <5% | V3.2: 13,2% lượt gọi AI lỗi (93/703, 06–11/12) | P0_AUDIT §2 |
| Vi phạm quy trình nghiêm trọng | 0 | Chưa đo | — |
| Vượt quyền | 0 | Chưa đo | — |
| Quyết định rủi ro cao được kiểm soát | 100% | Chưa đo | — |
| Thực thi trùng gây hậu quả | 0 | Chưa đo | — |
| Bảo toàn dữ liệu | 100% | P0 không ghi DB | P0_AUDIT |
| Giảm chi phí/nhiệm vụ đạt chuẩn | ≥30% so V3.1 | Mốc V3.x: 709.410 đ / 703 lượt (06–11/12) | P0_AUDIT §2 |
| Tự chủ | 14 ngày liên tục | Chưa | — |
| Phục hồi hết quota / API lỗi | Đạt | Chưa | — |

## 16 kịch bản sự cố (§XXIII)
CEO tắt máy · Claude hết quota · GPT hết quota · API mất kết nối · VPS khởi động lại · Paperclip lỗi · n8n lỗi · Supabase mất kết nối · kích hoạt trùng · ngân sách chạm trần · A01 quyết định sai · A02 phát hiện sai sót · workflow thất bại · lead thật tới Sales · prompt injection · cố tình vượt quyền. Trạng thái: chưa kiểm (P5).

## Kinh doanh
Lead thật, lead đủ điều kiện, cơ hội, báo giá, đơn, doanh thu, CPL, CAC, tỷ lệ chuyển đổi, ROAS. Mốc 11/12/2026: lead 2, báo giá 0, đơn 0. Không tuyên bố thành công kinh doanh khi chưa có kết quả thật.

## Nghiệm thu theo giai đoạn
| Giai đoạn | Tiêu chuẩn | Trạng thái |
|---|---|---|
| P0 | PoC thật có bằng chứng hoặc CEO quyết phương án thay thế | Chờ quyền truy cập + quyết định CEO |
| P1–P5 | Xem IMPLEMENTATION.md | Chưa bắt đầu |
