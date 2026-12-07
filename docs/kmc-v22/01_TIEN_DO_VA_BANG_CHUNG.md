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
