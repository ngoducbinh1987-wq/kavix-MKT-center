# KMC V2.1 — Hồ sơ nghiệm thu (bản đợt 1, 07/12/2026 17:10)

Trạng thái: **CHƯA ĐẠT 85/100** theo tự đánh giá. Hồ sơ này là nghiệm thu KỸ THUẬT đợt 1; nghiệm thu hiệu quả kinh doanh làm sau 30 ngày vận hành (05/01/2027).
Mọi số liệu lấy từ Supabase KMC production (`efjtciauswcucbteyxaa`) và nhật ký Git nhánh `dev`. Không dùng dữ liệu mô phỏng làm bằng chứng.

## 1. Thay đổi và commit (07/12/2026, sau 16:00)

| Commit | Nội dung |
|---|---|
| 546759a | A07 tự tìm doanh nghiệp (W15); thử nghiệm 30 ngày; bài học đo trên bài thật; mọi việc có tiêu chí; đo lượt tìm web; cache chỉ khi đọc lại; sửa engine làm lại việc cũ; migration 0025 |
| 6816ea2, 96e5c59 | Sửa regex gộp trùng; A07 đủ chỗ đầu ra |
| 81c952e | Mục tiêu tháng theo đặc tả; tài liệu audit |
| 3453676 | A07 kiểm chứng chất lượng hồ sơ (MST, nhà sản xuất cáp, tên ↔ nguồn, nguồn tổng hợp) |
| c1826f0, 2c4cdf7, e097cf7 | W16 benchmark KMC vs Claude trực tiếp |
| 1f19b47 | A09 phương án tư vấn (W17), A06 nội dung đa kênh (W18), migration 0026 |

Migration production: 0025 (~16:10), 0026 (~16:45). Cả hai đã chạy thử lên/xuống/lên trên staging; file đảo ngược trong `db/rollback/`.

## 2. Đối chiếu lỗi

Danh sách lỗi của ChatGPT về V2 chưa được cung cấp. Bảng lỗi do Claude tự audit: `01_AUDIT_NGUYEN_NHAN_VA_TIEN_DO.md` mục 2 (8 lỗi gốc, đã sửa 8).
Lỗi phát hiện thêm khi chạy thật A07 lần đầu (16:20): MST là số điện thoại; 2 nhà sản xuất cáp (đối thủ) bị nhập; 1 tên công ty không khớp trang nguồn → đã sửa code (3453676) và làm sạch dữ liệu (2 hồ sơ loại, 5 hồ sơ chuyển "cần xác minh").

## 3. Kiểm thử

- 199/199 test tự động (Postgres thật dựng từ migration), gồm `tests/kmc_v21.test.ts` (11 ca: A07 kiểm chứng/nhập/chọn mục tiêu, tiêu chí việc, thử nghiệm 30 ngày, bài học hiệu quả/thu hồi, chính sách cache, benchmark rule, A09/A06 chỉ nháp).
- Bảo mật production: RLS bật + FORCE trên 59/59 bảng; không bảng nào cấp cho anon/authenticated; Supabase security advisor 0 cảnh báo; quét lịch sử Git không thấy khóa thật (chỉ khóa giả trong test và mật khẩu Postgres cục bộ 127.0.0.1).

## 4. Bằng chứng Agent tự khởi tạo và hoàn thành việc (production)

| Bằng chứng | Số |
|---|---|
| A01 tự lập kế hoạch tuần 07/12 (0 lần gọi AI) | 1 kế hoạch |
| A07 tự tìm doanh nghiệp (16:20 Hà Nội × nhà phân phối; 16:24 Bắc Ninh × đại lý PCCC) | 19 tìm được, 17 giữ, 4 đủ điều kiện giao Sales, chi phí 660 đ/lượt |
| Giám sát vận hành tự phát hiện | 1 cảnh báo (lỗi AI 24h > 20%, từ lần chạy tối 06/12) |
| Lịch tự chạy: A07 08:47 hằng ngày; báo cáo CEO 07:00; engine 15 phút | — |

## 5. Phát triển thị trường

Doanh nghiệp tiềm năng: 27 → 44 (17 do A07 tự tìm, có URL nguồn). Lead thật: 0. Chiến dịch: 0. Báo giá/đơn/doanh thu: 0 / 0 / N/A.

## 6. Token và chi phí

- Chi AI hôm nay 57.325 đ; tháng 12: 66.563 đ / 2.000.000 đ. Lỗi gọi AI hôm nay 4/68 = 5,9% (mục tiêu < 5%).
- Benchmark nội bộ (trước/sau KMC 2.0): token/bài −48,6% (`docs/kmc-v2/...`, RUNBOOK).
- **Benchmark KMC vs Claude trực tiếp — cập nhật 08/12/2026 09:45: 7/20 cặp hợp lệ đã xong** (4 cặp bị loại vì mẫu W09 là dữ liệu có cấu trúc / không dựng được mẫu; 11 cặp chạy đêm 09/12; thêm #23 lượt A07 08:47 ngày 08/12 và #24 câu hỏi W11 #5 để đủ 20).

  | # | Loại | KMC (đ) | Trực tiếp (đ) | Rule code KMC / trực tiếp | Giám khảo KMC / trực tiếp |
  |---|---|---|---|---|---|
  | 1 | Bài viết | 1.405 | 1.997 | 50 / 0 | 4,8 / 8,3 |
  | 3 | Kỹ thuật | 1.912 | 642 | 100 / 60 | 5,0 / 8,8 |
  | 4 | Bài viết | 1.880 | 1.704 | 0 / 0 | 6,1 / 8,5 |
  | 5 | Tìm doanh nghiệp | 660 | 3.536 | 78 / 67 | 3,3 / 8,0 |
  | 6 | Bài viết | 2.267 | 1.776 | 75 / 0 | 7,4 / 8,4 |
  | 8 | Bài viết | 1.394 | 1.962 | 100 / 0 | 5,5 / 8,8 |
  | 9 | Kỹ thuật | 29 | 765 | 100 / 40 | 6,3 / 8,3 |
  | **Cộng** | | **9.547** | **12.382** | **TB 71,9 / 23,9** | **TB 5,49 / 8,44** |

  - Chi phí: KMC thấp hơn 22,9% (mục tiêu ≥ 30%) — **chưa đạt**.
  - Chất lượng theo giám khảo mù: Claude trực tiếp tốt hơn ở **7/7 cặp** — **chưa đạt** điều kiện "không thấp hơn". Theo rule bằng code (claim đã duyệt, từ tuyệt đối, chữ nội bộ lọt ra bài) KMC tốt hơn rõ. Không đổi tiêu chí sau khi có kết quả: điều kiện nghiệm thu vẫn là chất lượng không thấp hơn theo giám khảo.
  - Nguyên nhân đã tìm thấy ở cặp #1 (giám khảo nêu cụ thể): bước tự sửa lỗi (autoFix) cắt câu bên trong ô bảng → bảng vỡ, bảng F120 còn mỗi tiêu đề; bài lệch ý định từ khóa. **Đã sửa 08/12 (commit `1d1dbb6`)**: dòng bảng giữ/xóa nguyên dòng, bảng rỗng bị bỏ. Hai bài đã đăng trên kavix.vn kiểm tra không bị lỗi bảng. Cặp #5 (tìm doanh nghiệp): KMC rẻ hơn 5 lần nhưng hồ sơ kém (nhiều tên không thấy trên trang nguồn) — tiếp tục rà.

## 7. Tự đánh giá 6 nhóm

| Hạng mục | Tối đa | Tự chấm | Lý do chính |
|---|---:|---:|---|
| Kiến trúc hệ thống | 20 | 17 | Hàng đợi + engine sự kiện + rule trước AI + RLS + migration có rollback. Trừ: 2 phiên Claude cùng sửa code song song; nhiều luồng mới chưa ổn định trên production |
| Khả năng tự chủ | 20 | 15 | Kế hoạch tuần, A07 hằng ngày, tự phục hồi, W13/W17/W18 tự mở. Trừ: vòng tối ưu chiến dịch chưa có dữ liệu thật; nhiều vòng mới chỉ có bằng chứng test |
| Năng lực chuyên môn marketing | 20 | 13 | Bài chuyên gia có nghiên cứu nguồn; nháp đa kênh. Trừ: QA đạt lần đầu 67% (< 90%); 0 chiến dịch; mạng xã hội chưa kết nối |
| Phát triển thị trường và hỗ trợ bán hàng | 20 | 13 | A07 tự tìm, kiểm chứng, giao Sales; A09 phương án tư vấn. Trừ: lần chạy đầu lẫn lỗi chất lượng; 0 lead thật; chưa có cơ hội nào được liên hệ |
| Tối ưu token và chi phí | 10 | 6 | Định tuyến model, cache có điều kiện, batch, trần cứng. Trừ: benchmark 7/20 cặp — rẻ hơn 22,9% nhưng giám khảo đánh giá thấp hơn ở 7/7 cặp |
| Độ ổn định và bảo mật | 10 | 8 | RLS 59/59, advisor 0, không lộ khóa trong Git, 199 test. Trừ: lỗi AI 5,9% > 5% |
| **Tổng** | **100** | **73** | **Chưa đạt 85; 3 hạng mục dưới 80%** |

## 8. Còn tồn tại / điều kiện thiếu / chưa thể nghiệm thu

1. Benchmark 20 nhiệm vụ: kết quả đầy đủ sau đêm 09/12/2026.
2. Chưa có chiến dịch thật → vòng Campaign → Revenue, CPL/CAC/ROAS chưa có số production.
3. Chưa có lead thật → A09 chưa chạy trên khách thật.
4. Mạng xã hội chưa kết nối (Facebook, Zalo, TikTok, YouTube) → A06 chỉ soạn nháp.
5. MES chỉ đọc: PR #4 repo IHN chờ CEO merge.
6. Credential cần CEO xử lý (không thuộc quyền AI): đổi mật khẩu `admin` kavix.vn; bỏ file mật khẩu dạng chữ trên NAS; `SMTP_PASS` trên Vercel chuyển kiểu Secret; xác nhận giữ/bỏ chủ sở hữu lạ trên Search Console và người chỉnh sửa lạ trên GA4.
7. Tạm thời: A10 trần ngày 40.000 đ và cho phép Batch API để chạy benchmark (cấu hình v7) — trả về 20.000 đ sau 10/12/2026.
8. Báo cáo lỗi của ChatGPT về V2: chưa có để đối chiếu.
