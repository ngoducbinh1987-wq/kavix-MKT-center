# KMC V2.2 — Tiến độ và bằng chứng (07/12/2026, tối)

Nền: V2.1 (commit 709be16), ChatGPT chấm 73/100. Mục tiêu V2.2: 90/100.
Tách bạch: **nghiệm thu kỹ thuật** (mục 1–3, có bằng chứng code/test/production) và **hiệu quả kinh doanh** (mục 4, chỉ kết luận được sau 30 ngày, 05/01/2027).
Không tự tuyên bố đạt 90 điểm.

## 1. Thay đổi theo 8 nhiệm vụ

| # | Nhiệm vụ | Đã làm (commit) | Bằng chứng production |
|---|---|---|---|
| 1 | Autonomous Director | A01 tự điều chỉnh phân bổ A07 theo KPI: nhóm khách có tỉ lệ hồ sơ đạt < 30% (≥ 2 lượt/30 ngày) bị xếp sau; gợi ý thị trường của A02 được ưu tiên (fd7acd4). A01 tự mở chiến dịch SEO thật trong quyền (ngân sách 0 đ) | Chiến dịch `seo-kmc-t12` (f7bf37ab…) tạo 07/12 bởi agent:A01, ghi audit_logs |
| 2 | Expert Intelligence | Bài kiểm tra năng lực cho **đủ 11 chức danh** (thêm A02, A04, A05, A06, A08; A07 thêm 3 ca từ lỗi thật) — 51 tình huống, tất cả 100/100 (fd7acd4) | `src/core/evals/suites.ts`; engine chạy hằng tuần, ghi `kmc.agent_evals` |
| 3 | Market Intelligence | W19: A02 tự tìm dự án, gói thầu, đối thủ, quy chuẩn bằng tìm web; chỉ giữ mục có link trong kết quả tìm kiếm thật; ghi chú chờ duyệt; gợi ý cho A07/A03 (fd7acd4, 44ff884). Lịch thứ Hai, thứ Năm 09:23 | Chạy thật 07/12: lần 1 lỗi ghi trùng nguồn (đã sửa 44ff884); lần 2 thành công — chủ đề quy chuẩn: 9 mục có nguồn, 8 ghi chú chờ duyệt (QCVN 10:2025/BCA, TCVN 7568-14:2025…), 5 ý tưởng bài cho A03; tổng 1.976 đ (gồm lần lỗi) |
| 4 | Growth Engine | 3 mức tách bạch: hồ sơ có nguồn / doanh nghiệp đã xác minh (MST hợp lệ, không cờ, hoặc người xác minh) / lead có nhu cầu; cơ hội chuyển Sales gộp theo doanh nghiệp (f87a9f3). A09 phương án tư vấn (W17) | 44 hồ sơ có nguồn; số đã xác minh theo định nghĩa mới: xem Dashboard |
| 5 | Marketing Execution | Link CTA trong bài gắn mã chiến dịch (utm) → lead từ form tự gắn chiến dịch (plugin lưu UTM 30 ngày, đã kiểm mã nguồn); A06 nháp đa kênh (2e23162) | W18 chạy thật trên 2 bài đã đăng: 4 nháp/bài, 49 đ/bài, ghi rõ 4 kênh chưa kết nối |
| 6 | Token Optimization | A11: số trong bảng vật liệu MES là dữ liệu hợp lệ → hết nâng model mạnh oan (3/4 lần, ~850 đ/lần) (3816756). Benchmark 20 nhiệm vụ KMC vs Claude trực tiếp đã xếp lịch (đêm 08/12 và 09/12) | 1 cặp đã xong (xem hồ sơ V2.1) |
| 7 | Quality & Reliability | Không còn báo "xong" khi chưa làm được: nghiên cứu bài, A07, A09, A06 → `blocked` khi không gọi được AI (addbabc). A04 tự kiểm rule trước khi nộp, bỏ câu nêu tiêu chuẩn không có claim/nguồn — nguyên nhân số 1 trượt QA lần đầu (R1: 3/7 lỗi) (addbabc). A11 hết lỗi SCHEMA_INVALID:proposal (f87a9f3) | Rà production: 1 việc W10 "Chưa chạy việc nào" có trạng thái xong (trước sửa) |
| 8 | Business Accountability | Thử nghiệm 30 ngày, 8 chỉ tiêu + 1 chỉ số tham khảo (hồ sơ có nguồn) trên Dashboard; mục tiêu tháng 12: 8 bài, 10 lead | `org_settings.pilot_30d` |

## 2. Kiểm thử

211/211 test (Postgres thật, dựng từ migration). Thêm: 3 mức khách hàng, chiến dịch utm + QA link, A02 nguồn thật, gợi ý A02 → A07. Các ca W03 chạy với AI mô phỏng hoặc máy chủ AI giả có tìm web (không có API key trong test).

## 3. Ổn định và bảo mật

RLS + FORCE 59/59 bảng; không cấp cho anon/authenticated; Supabase advisor 0 cảnh báo; Git không lộ khóa thật.
Còn tồn tại (chỉ CEO làm được): đổi mật khẩu `admin` kavix.vn; bỏ file mật khẩu dạng chữ trên NAS; `SMTP_PASS` → kiểu Secret; rà chủ sở hữu lạ Search Console / GA4.

## 4. Hiệu quả kinh doanh (thực tế, chưa nghiệm thu)

Đến 07/12/2026: hồ sơ có nguồn 44; lead thật 0; báo giá 0; đơn 0; doanh thu N/A; chiến dịch thật có đo lường 1 (SEO, mới bắt đầu).

## 5. Chưa xong / điều kiện

1. Benchmark 20 nhiệm vụ: kết quả sau đêm 09/12.
2. QA lần đầu ≥ 90%, lỗi AI < 5%: cần đo lại sau các sửa đổi trên (ít nhất 7 ngày dữ liệu).
3. Bài đã đăng trước 07/12 chưa có utm trong link CTA (chỉ bài mới có).
4. Mạng xã hội chưa kết nối; MES PR #4 chờ CEO.

## 6. Cập nhật Kho kiến thức theo Catalogue 2026 v3 (07/12/2026)

- File CEO gửi 07/12 (`KAVIX_Catalog_San_Pham_2026_v3.pdf`, 5,3 MB) có nội dung chữ trùng khớp bản đã nạp 06/12 (bản nén 1,5 MB trong `kavix-tai-lieu/tai-lieu-in/`). So sánh toàn bộ mã sản phẩm, số liệu và từ ngữ: không có khác biệt.
- Thêm 4 tài liệu `datasheet` đã duyệt, tách theo dòng (F120, HOMESAFE, CTRL, phần chung: chọn cáp – thử nghiệm – lắp đặt – đặt hàng – liên hệ). Mọi số liệu đối chiếu tự động với catalogue: 0 số không có nguồn; hash trên DB khớp bản soạn.
  - 84000fae-6de9-469b-91b5-9531516aa62b · c8c0fb40-db47-4342-a6d0-cca176233510 · ab9fc79e-5ac1-486a-9d80-8dab018fef0e · 38451b30-b0e9-42c9-89ff-8f8998546cc0
- Ngừng dùng (status `expired`, effective_to 06/12/2026; không xóa) 3 bảng catalog cũ dạng xlsx mà v3 thay thế: 447da5af (cáp tín hiệu), 36d625a6 (dân dụng MASTER, ghi điện áp thử 2.000 VAC, mâu thuẫn v3 1.500 V AC / 5 phút), 31ad83e8 (cáp điều khiển AWG).
- Ghi chú cho agent trong tài liệu: chỉ cỡ 2 × 1,5 mm² F120 có phiếu QUATEST 1; HOMESAFE là "yêu cầu thiết kế", chưa có phiếu thử riêng; giá trị † là mục tiêu vật liệu.
- Sai lệch còn lại chờ CEO: bảng `kmc.products` (lấy từ MES spec v1) chưa có 10 mã của catalogue (F120-KV20S2LZ, HOME-KV10/15/25/40/60X2LZ, 4 mã CTRL-…S2PE), F120-KV15S2LZ còn ở trạng thái nháp, và thông số HOME-KV075X2LZ khác catalogue; "Bảng mã sản phẩm" ghi F120-KV20S2LZ là 2 × 2 mm, catalogue ghi 2 × 2,5 mm².
