# KMC V4.2 — Checkpoint (đọc đầu tiên khi tiếp tục)

Cập nhật: 16/12/2026 ~00:30 (giờ VN). Branch `claude/project-thread-hrjyar`, nền `dev` 3640e40.

## DONE (P0 tuần 1 + một phần tuần 2)
- Audit + baseline prod chỉ đọc: `BASELINE.md`; script tái lập `scripts/v42/baseline.ts`.
- `src/v42/failures.ts` phân loại lỗi; gateway: chi tiết `đường_dẫn~loại_lỗi`, bọc đối tượng đơn thành mảng.
- `src/v42/a01_guard.ts` (G1 claim, G2 "đã làm", G3 thứ trong tuần) + `agent_loop.finalCheck` (≤ 1 lượt sửa) + nối `runA01` (cờ `a01_guard`), lưu `v42_checks` trong bài thi.
- `src/v42/core_rules.ts` (cờ `core_rules`), `src/v42/profiles.ts` (13 hồ sơ).
- Migration 0090 + rollback; `src/v42/learning.ts`; cổng rủi ro trong `promoteLessons`; lead thử nghiệm bị loại; engine nối pipeline (cờ `lesson_pipeline`).
- `src/v42/knowledge.ts`: Sales AI + chăm sóc CRM đọc /knowledge (cờ `sales_knowledge`).
- Test: `tests/v42.test.ts` 24 ca; toàn bộ 602 (598 đạt, 4 bỏ qua có sẵn); typecheck, lint, secrets scan đạt. Migration 0090: up → down → up → up đạt trên DB kiểm thử.

## NEXT
1. CEO duyệt PR + áp 0090 lên production (sao lưu `kmc.lessons` trước).
2. CEO duyệt ~175.000 đ chạy lại đề A01 19 tình huống với `a01_guard` bật (so sánh cùng đề, cùng giám khảo, cùng model).
3. Bật lần lượt: `lesson_pipeline` → `sales_knowledge` (theo dõi latency Sales AI < 5 s) → `a01_guard` → `core_rules`.
4. P1 theo `README.md` §5.

## BLOCKERS
- Holdout độc lập: cần người giữ đề (CEO/anh Giang).
- Quota gói Max: không có cơ chế đọc chính thức → chưa xác định.
- A01 V4 `RUN_FAILED` 2 lượt 15/12: log ở VPS, chưa xem được từ đây.
