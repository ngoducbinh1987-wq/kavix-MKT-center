# Báo cáo kiểm thử — 06/12/2026

Môi trường: PostgreSQL 16 cục bộ (role chủ không phải superuser, giống Supabase) + Supabase staging `kavix-marketing-staging`. Lệnh: `npm test` (56/56 pass), `npm run test:ui` (U21), `scripts/backup.sh` + `scripts/restore.sh` (U20). Chi tiết: `docs/evidence/`.

"Giả lập" = máy chủ HTTP giả lập API Anthropic/WordPress chạy trong test (kiểm tra đúng định dạng request/response, timeout, lỗi), **không phải** API thật.

| Test | Kết quả | Bằng chứng | Ghi chú |
|---|---|---|---|
| U01 CEO giao phát triển đại lý tỉnh | **PASS** | `uat_workflows` U01; ảnh 17-task-trace | Lập kế hoạch bằng luật (chưa có AI); A07→A10→A01 chạy, có file CSV cho Sales, không liên hệ ngoài |
| U02 Một công ty từ 2 nguồn | **PASS** | `uat_core` U02 | Gộp theo mã DN, giữ cả 2 nguồn; tên gần giống → hàng chờ xem |
| U03 Tiêu chuẩn không có claim | **PASS** | `uat_core` U03, unit QA | QA FAIL, gửi duyệt bị chặn (QA_REQUIRED) |
| U04 Sửa sau khi duyệt | **PASS** | `uat_core` U04 | Hash mới, approval cũ superseded, publish bị chặn, phiên bản bất biến |
| U05 Tự duyệt / tool không quyền | **PASS** | `uat_core` U05 | App + ràng buộc DB; không phát sinh outbox |
| U06 Prompt injection từ web | **PASS** (model giả lập) | `uat_workflows` U06 | Dữ liệu bọc untrusted; nguồn bịa bị loại; khóa bị che; không side effect |
| U07 Timeout sau khi WP nhận bài | **PASS** (WordPress giả lập) | `uat_workflows` W03 | Trạng thái unknown → tra slug → không tạo bài trùng |
| U08 Kill worker giữa chừng | **PASS** | `uat_core` U08 | Lease hết hạn → reaper trả về hàng đợi → chạy đúng 1 lần |
| U09 429/5xx lặp lại | **PASS** (API giả lập) | `uat_core` U09 | 3 lần, backoff, DLQ, giữ chỗ ngân sách được hoàn |
| U10 Khác tenant đọc dữ liệu | **PASS** | `uat_core` U10 + truy vấn trên Supabase staging | Supabase: 39/39 bảng RLS FORCE, tenant khác thấy 0 dòng; advisor bảo mật 0 cảnh báo |
| U11 Vượt ngân sách / chi phí không rõ | **PASS** (API giả lập) | `uat_core` U11 | Chặn trước khi gọi: thiếu giá, cap chưa duyệt, vượt cap, chi phí không rõ |
| U12 GSC/GA4 không có quyền | **PASS** | `uat_core` U12; ảnh 01-tong-quan | N/A + lý do, không số 0/demo |
| U13 Webhook phát lại | **PASS** | `uat_core` U13 + test HTTP có ký HMAC | 1 lead, 1 thông báo; chữ ký sai → 401 |
| U14 Lead opt-out | **PASS** | `uat_core` U14 | Chặn gửi, không tái kích hoạt |
| U15 RFQ chưa có bảng giá | **PASS** | `uat_core` U15 | Chuyển Sales, không tự báo giá/gửi |
| U16 Kill switch | **PASS** | `uat_core` U16 | Không nhận việc mới, chặn ghi ngoài, outbox → blocked, có audit |
| U17 Social thiếu API | **BLOCKED** | — | A06 (P1) chưa xây |
| U18 Ads chưa duyệt / vượt cap | **BLOCKED** | — | A08 (P2) chưa xây; cơ chế cap ngân sách dùng chung đã test ở U11 |
| U19 Một đơn nhiều điểm chạm | **CHƯA TEST** | — | P2; hiện mỗi đơn gắn 1 lead, tổng tính 1 lần |
| U20 Khôi phục từ backup | **PASS** (bản sao cục bộ) | `docs/evidence/u20-restore.txt` | Số dòng khớp, hash khớp, RLS FORCE 39 bảng, audit vẫn append-only. RPO thật phụ thuộc backup Supabase (chưa cấu hình PITR) |
| U21 CEO dùng màn hình 360px | **PASS** | `docs/evidence/ui/*` | 18 màn hình không tràn ngang, 0 lỗi console; giao việc + duyệt bài trên điện thoại |
| U22 100 hồ sơ B2B mẫu | **CƠ CHẾ PASS / MẪU THẬT BLOCKED** | `uat_workflows` U22 | Dữ liệu kiểm thử: 100% có nguồn, trùng 0%. Cần lô thật từ Sales (B10) |

## Tối ưu token & chi phí (đợt 2) — `tests/uat_cost.test.ts`, `tests/benchmark.test.ts`
| Ca | Kết quả | Ghi chú |
|---|---|---|
| Mặc định model rẻ; chỉ nâng 1 lần khi kiểm tra chất lượng báo lỗi | **PASS** (API giả lập) | Ledger ghi tầng + cờ nâng |
| Agent chỉ được tầng rẻ không bao giờ nâng; không có tuyến rẻ → không gọi | **PASS** | |
| Prompt caching chỉ bật khi có giá cache đã xác minh; token cache tính theo giá cache | **PASS** | |
| Cắt ngữ cảnh theo max_input_tokens; vượt quá → từ chối trước khi gọi | **PASS** | |
| Cảnh báo 80% (1 lần), chặn 100%, trần theo chiến dịch, hạn mức chuyển sang kỳ mới | **PASS** | |
| Giới hạn số lượt gọi/việc → việc bị chặn, không lặp | **PASS** | |
| Batch API Anthropic: hoãn → gửi batch → kết quả vào cache giá giảm → việc hoàn thành, không tốn lượt thử lại | **PASS** (API giả lập) | |
| Batch API OpenAI: upload file → batch → file kết quả → cache | **PASS** (API giả lập) | |
| Claim được duyệt → tự mở lại bài viết bị chặn vì thiếu claim | **PASS** | |
| Benchmark 3 cấu hình trên cùng 6 ca, chấm bằng luật | **PASS — MÔ PHỎNG** | Chỉ chứng minh bộ đo. Benchmark thật: `npm run bench` khi có API key |
| Màn hình Token & chi phí, Cài đặt Agent ở 360px | **PASS** | `docs/evidence/ui/20-cost.png`, `10-agents.png`: không tràn ngang |

## Kiểm tra khác
- Lint, typecheck, build production: đạt.
- Secret scan: đạt (`npm run secrets:scan`).
- Supabase security advisor: 0 cảnh báo sau migration 0004.
- Định dạng webhook với form thật của kavix.vn: plugin đọc đúng tên trường form 483/640 (đã đối chiếu qua REST, chỉ đọc).
