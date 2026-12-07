# KMC V2.1 — Audit nguyên nhân gốc và tiến độ (07/12/2026, 16:30)

Người làm: Claude (phiên Claude Code). Người kiểm tra độc lập: ChatGPT.
Lưu ý: báo cáo lỗi của ChatGPT về V2 **không có** trong GitHub hay tài liệu dự án, nên bảng dưới là audit của Claude trên dữ liệu production thật. Khi có danh sách lỗi của ChatGPT, bổ sung đối chiếu từng lỗi vào mục 3.

## 1. Số đo production trước khi sửa (Supabase KMC, 07/12/2026)

| Chỉ số | Số đo | Mục tiêu V2.1 |
|---|---|---|
| Doanh nghiệp tiềm năng | 27 (cả 27 do người nạp URL) | 100 / 30 ngày, A07 tự tìm |
| Lead thật | 0 (1 lead thử) | 10 |
| Chiến dịch | 0 | ≥ 1 có theo dõi chuyển đổi |
| Lỗi gọi AI hôm nay | 3/53 = 5,7% (2 lần cắt cụt đầu ra nghiên cứu, tốn 10.646 đ; 1 lỗi schema) | < 5% |
| QA đạt lần đầu 24h | 14/21 = 67% | ≥ 90% |
| Việc thiếu tiêu chí hoàn thành (7 ngày) | 48/155 (W03 qa/revise/approval tạo thêm) | 0 |
| Prompt cache 7 ngày | ghi 258.677 token, đọc lại 124.500 | ghi ≤ đọc |
| Engine | xử lý lại cùng 10 hồ sơ doanh nghiệp mỗi lượt | 0 việc thừa |
| Bài học | 2 đang áp dụng, chỉ qua bộ test cố định | đo trên đầu ra thật |

## 2. Nguyên nhân gốc

| # | Vấn đề | Nguyên nhân gốc | Sửa |
|---|---|---|---|
| 1 | A07 không tự phát triển thị trường | W02 chỉ xử lý URL do người đưa; không có bước tìm kiếm | W15: A07 tìm web hằng ngày, tỉnh × nhóm ít hồ sơ nhất (commit 546759a) |
| 2 | Việc thiếu tiêu chí | Vòng QA/sửa W03 chèn việc trực tiếp, không mang tiêu chí | Trigger DB điền tiêu chí theo bước + điền bù việc cũ (migration 0025) |
| 3 | Cache tốn hơn tiết kiệm | Bật cache cho mọi lần gọi kể cả gọi một lần | Chỉ cache khi cùng việc/mục đích vừa gọi (5–10 phút) |
| 4 | Không đo riêng chi phí tìm web | Lượt tìm cộng thẳng vào cost_vnd | Cột `llm_calls.web_searches` (0025) |
| 5 | Bài học không kiểm chứng trên đầu ra | Chỉ chạy lại bộ test cố định | `measureLessonEffects`: tỉ lệ bản nháp bị chặn đúng lỗi đó trước/sau; tăng → A01 thu hồi |
| 6 | Engine làm lại việc cũ | Điều kiện chọn hồ sơ "chưa có sản phẩm phù hợp" luôn đúng với hồ sơ không khớp sản phẩm nào | Chỉ chọn hồ sơ chưa có bước tiếp theo |
| 7 | Gộp trùng lỏng khi tìm lặp lại | Không có khóa "cùng tên + cùng tỉnh" | Thêm khóa cùng nguyên tên (kể cả loại hình) + cùng tỉnh |
| 8 | Không có chỉ tiêu 30 ngày tách mục tiêu/thực tế | — | `pilot.ts` + `org_settings.pilot_30d` + Dashboard |

## 3. Trạng thái các hạng mục V2.1

| Hạng mục | Trạng thái | Bằng chứng |
|---|---|---|
| A07 tự tìm 5–10 DN/ngày | Đã triển khai; lịch 08:47 và 13:47 hằng ngày; chạy thật lần đầu 16:20 và 16:24 ngày 07/12 | Kết quả chạy thật: xem `kmc.tasks` W15, `kmc.artifacts` kind `prospect_discovery` |
| Thử nghiệm 30 ngày (8 chỉ tiêu) | Đã triển khai, đo thật | Dashboard → "Vận hành thử 30 ngày" |
| Bài học đo trên đầu ra thật | Đã triển khai, chạy mỗi lượt engine | `kmc.lessons.effect` |
| Mọi việc có tiêu chí | Đã triển khai (trigger + điền bù) | `kmc.tasks.acceptance_criteria` |
| Đo token đủ (input, output, cache đọc/ghi, tìm web, lỗi) | Đã có | `kmc.llm_calls` |
| Benchmark 20 nhiệm vụ KMC vs Claude trực tiếp | **CHƯA LÀM** | — |
| A09 phương án tư vấn, A05/A06 nội dung đa kênh | **CHƯA LÀM** | — |
| Rà soát credential từng lộ | **CHƯA LÀM** (xem danh sách đã biết trong `docs/BLOCKERS.md`, `docs/RUNBOOK.md` §9) | — |
| Hồ sơ nghiệm thu + bảng tự đánh giá 6 nhóm | **CHƯA LÀM** — chỉ làm sau khi có số chạy thật | — |

Kiểm thử: 195/195 test (`tests/kmc_v21.test.ts` 7 ca mới). Migration 0025 chạy thử lên/xuống/lên trên staging, áp production 07/12 ~16:10.
