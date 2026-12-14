# E2E AI Video Studio — 14/12/2026 (môi trường thử, 4 CPU)

Lệnh: `VIDEO_E2E=1 ... npx vitest run tests/video_e2e.test.ts` → 4/4 bước chạy. Số đo gốc: `evidence/2026-12-14_e2e_report.json`. Ảnh ghép khung hình mỗi 2 s: `evidence/e2e-*.jpg`.

Tư liệu: 2 ảnh nhà máy BMT (gốc), 2 ảnh kỹ thuật viên + 2 đoạn video cắt từ video quảng cáo đã duyệt (cắt bỏ dải chữ in sẵn). Không có video gốc sạch, không có cảnh thử lửa. Kịch bản: Creative Mode (Claude Code, 0 đ). Không giọng đọc (chưa có khóa FPT.AI).

| Video | Tỷ lệ | Thời lượng | Render | QA tự động | Mất điểm | Chi phí |
|---|---|---|---|---|---|---|
| Thương hiệu (brand) | 16:9 1920×1080 | 27,2 s | 193 s | 98 | không lời | 0 đ |
| Sản phẩm F120-KV15S2LZ (product) | 9:16 1080×1920 | 22,4 s | 116 s | 89 | đứng hình 3 đoạn, −18,2 LUFS, không lời, 2 lỗi vùng an toàn | 0 đ |
| Quảng cáo (sales_ad) | 1:1 1080×1080 | 18,4 s | 97 s | 95 | đứng hình 1 đoạn, không lời | 0 đ |

Phân tích 6 tư liệu: 11 s (FFmpeg, 0 đ). Bảng thông số video sản phẩm lấy thẳng từ MES (khớp claim CLM-F120-KV15S2LZ-CAU-TAO-V1). Cảnh "IEC 60331-21 tại Quatest 1, 750 °C, 120 phút" gắn claim CLM-F120-KV15S2LZ-IEC60331-21.

## Kết luận: CHƯA ĐẠT nghiệm thu (người xem lại khung hình)
QA tự động cho 89–98 nhưng xem khung hình thì chưa đạt chuẩn quảng cáo:
1. Tư liệu: đoạn cắt từ video quảng cáo còn chữ in sẵn ("GIÁ CAO, CHỜ HÀNG LÂU") đè lên chữ mới; khung 1080×608 phóng lên Full HD bị mềm. Cần video gốc sạch từ Drive "2. Nhà máy".
2. Ghép cảnh sai nghĩa: chưa bật AI nhìn ảnh nên thẻ gắn theo cả tệp, không theo từng cảnh → cảnh "Cuộn cáp thành phẩm" ra máng làm mát/sàn trống.
3. 2/4 cảnh nội dung video sản phẩm và cảnh bằng chứng quảng cáo là nền trơn (không có cảnh quay cấu tạo/ứng dụng/thử nghiệm). Đã thêm trừ điểm cho tỷ lệ cảnh có hình.
4. Không có giọng đọc tiếng Việt → cần khóa FPT.AI (free 100.000 ký tự/tháng).
5. QA tự động chưa nhận ra chữ in sẵn và sai nghĩa cảnh → cần AI nhìn ảnh (gắn thẻ + phát hiện chữ in sẵn) hoặc người duyệt; CEO vẫn duyệt cuối.

KPI: 3–5 video/ngày khả thi (render 1,5–3,5 phút/video trên 4 CPU). Chi phí/video hiện 0 đ; khi có giọng đọc FPT (gói trả phí ≈ 333 đ/1.000 ký tự, ~300 ký tự/video ≈ 100 đ) + AI nhìn ảnh 1 lần/tư liệu (ước tính chưa xác minh) vẫn dưới 5.000 đ/video.
