# KMC V3.0 — Kiểm thử (07/12/2026)

Ba loại bằng chứng, không trộn: **THẬT** (phần mềm thật chạy) · **MÔ PHỎNG** (dữ liệu/AI giả lập) · **CHƯA** (chưa kiểm được).

| Hạng mục | Loại | Kết quả |
|---|---|---|
| Bài kiểm thử V2.3 trên code + schema V3 | THẬT (Postgres) | 223/223 đạt |
| Bài kiểm thử mới `tests/v3.test.ts` | THẬT (Postgres), AI giả | 37/37 đạt |
| Migration 0030 tiến → lùi → tiến, dữ liệu còn nguyên | THẬT | Đạt |
| 8 bộ chạy song song, 12 việc: mỗi việc chạy đúng 1 lần | THẬT | Đạt |
| Paperclip 2026.1202.0: dựng công ty, 7 nhân sự, 8 lịch; lịch → việc → kết quả → đóng phiếu, báo chi phí | THẬT phần mềm, AI mô phỏng | Đạt |
| CEO giao mục tiêu trong Paperclip → CMO phân rã → đi tìm → báo kết quả | THẬT phần mềm, AI mô phỏng | Đạt |
| Vị trí mở quy trình ngoài quyền | THẬT | Bị từ chối, phiếu hủy có lý do |
| KMC sập giữa lúc Paperclip gọi | THẬT | 2 lần lỗi rồi tự chạy xong khi KMC lên lại |
| n8n 2.50.8: N01–N07 chạy; trang lỗi 503 thử lần 3 được; workflow lỗi → N00 báo KMC | THẬT phần mềm, nguồn web mô phỏng | Đạt |
| Chuỗi liên hệ thống: RSS (n8n) → cơ hội Phú Thọ → lịch Paperclip → tìm nhà thầu Phú Thọ | THẬT phần mềm, dữ liệu mô phỏng | Đạt |
| 19 màn hình × 1280 px và 360 px: không lỗi, không tràn ngang | THẬT | Đạt |
| Lint, kiểu dữ liệu, quét bí mật, build | THẬT | Đạt |
| AI thật (Claude) chạy theo V3 | CHƯA | Khóa API chỉ ở Vercel production |
| Nguồn web thật (VietQR, báo, kavix.vn) qua n8n | CHƯA | Môi trường dựng không ra internet |
| Docker compose; Paperclip chế độ có đăng nhập | CHƯA | Không có Docker; đã thử bằng npm, chế độ nội bộ |

## Lỗi thật phát hiện nhờ chạy với Paperclip/n8n thật (đều đã sửa)
1. Paperclip tự dừng cả công ty ngay lượt đầu vì không biết giá một lượt chạy → đặt `unpricedUsagePolicy: allow`, KMC báo chi phí thật.
2. Quy trình nhiều nhân sự đứng giữa chừng, Paperclip gọi lại rồi khóa phiếu → chạy hết các bước của quy trình trong nhịp, việc dài báo "đang chờ".
3. Phiếu "blocked" bị từ chối vì thiếu người gỡ → ghi đúng định dạng.
4. Phiếu bị hủy lại báo "xong"; phiếu CEO báo xong khi việc con chưa xong → sửa cách đọc trạng thái.
5. Báo chi phí hai lần do lệch phần nghìn giây → so mốc chính xác.

## Sửa theo hồ sơ đánh giá 08/12/2026
| Lỗi | Cách sửa | Kiểm thử |
|---|---|---|
| L3 Kết quả AI bị cắt cụt rồi gọi lại (57% tiền lượt lỗi) | Trần token tự học theo lịch sử từng bước (`learnedOutputCap`), vẫn trong hạn mức chi phí của việc; nâng trần W21, W22, W19 | Trần đi vào lượt gọi (máy chủ AI giả) |
| L4 Phiếu báo CEO lặp dù việc đã xong | Việc xong/hủy → phiếu tự đóng | Có |
| L6 Ghi "Hoàn thành" khi chưa có catalog | Nhận diện sản phẩm đội AI không tự làm được; A01 phải khai `ket_qua`; trang Việc CEO giao hiện "Chưa có kết quả" | Có |
| L8 Tín hiệu sai tỉnh, tin cũ, sai số hiệu quy chuẩn | `checkSignal`, `expiredReason` (code): 5/5 gói thầu cũ trong dữ liệu thật bị loại | Chạy với tin thật |
| KPI tuần đếm hồ sơ chưa xác minh | Chỉ đếm doanh nghiệp đã xác minh; cơ hội chỉ đếm dự án/gói thầu rõ ngày, rõ tỉnh; còn hồ sơ chờ thì xác minh trước khi tìm thêm | Có |

L1, L2, L5 đã sửa ở fa4a977 và a2ab6fa. Tổng: 271/271 đạt. Chưa đo bằng AI thật.
