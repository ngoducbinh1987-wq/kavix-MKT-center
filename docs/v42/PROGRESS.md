# KMC V4.2 — Checkpoint (đọc đầu tiên khi tiếp tục)

Cập nhật: 16/12/2026 ~08:30 (giờ VN). Branch `claude/project-thread-hrjyar`, nền `dev` 6233ded (PR #34 đã gộp).

## DONE (P0 tuần 1 + một phần tuần 2)
- Audit + baseline prod chỉ đọc: `BASELINE.md`; script tái lập `scripts/v42/baseline.ts`.
- `src/v42/failures.ts` phân loại lỗi; gateway: chi tiết `đường_dẫn~loại_lỗi`, bọc đối tượng đơn thành mảng.
- `src/v42/a01_guard.ts` (G1 claim, G2 "đã làm", G3 thứ trong tuần) + `agent_loop.finalCheck` (≤ 1 lượt sửa) + nối `runA01` (cờ `a01_guard`), lưu `v42_checks` trong bài thi.
- `src/v42/core_rules.ts` (cờ `core_rules`), `src/v42/profiles.ts` (13 hồ sơ).
- Migration 0090 + rollback; `src/v42/learning.ts`; cổng rủi ro trong `promoteLessons`; lead thử nghiệm bị loại; engine nối pipeline (cờ `lesson_pipeline`).
- `src/v42/knowledge.ts`: Sales AI + chăm sóc CRM đọc /knowledge (cờ `sales_knowledge`).
- Test: `tests/v42.test.ts` 24 ca; toàn bộ 602 (598 đạt, 4 bỏ qua có sẵn); typecheck, lint, secrets scan đạt. Migration 0090: up → down → up → up đạt trên DB kiểm thử.

## PRODUCTION (16/12, CEO duyệt gộp 08:00)
- Backup `kmc_bak_20261216.lessons` (4 dòng), `.org_settings` (35 dòng). 0090 áp trong 1 giao dịch, ghi `kmc_meta.migrations`. PR #34 gộp → dev 6233ded, Vercel success.
- Cờ `v42.a01_guard` = true (thẻ CEO 06:37). Các cờ khác tắt.
- Thi lại batch `v42-guard-1216` (chỉ thí sinh a01, task copy từ `native2-1211`): 10/19 câu chấm xong (B01–B10). A01 81,6 vs 80,2 cùng 10 câu ngày 11/12. Guard gắn cờ 2/10, sửa hết 2. Chi ~71.000 đ. Lưu ý: lần này giám khảo chấm A01 một mình (11/12 chấm cạnh Claude nguyên bản).
- 9 câu còn lại bị `EVAL_CAP` (org_settings v3 `eval_month_cap_vnd` 660.000, đã dùng ~659.500). Chờ CEO duyệt tạm nâng 720.000 rồi hạ lại; sau đó đặt task về `queued`.
- Guard sót (giám khảo bắt): claim "cùng kết cấu" trong chữ giao Sales (B04), "em đã ghi bài học" khi chạy thử (B05) → guard v2 (branch này).

## NEXT
1. Gộp guard v2 (chặn claim ở công cụ giao ra ngoài + động từ "ghi/lưu").
2. Thi nốt 9 câu khi CEO duyệt trần đánh giá.
3. Bật lần lượt: `lesson_pipeline` → `sales_knowledge` (theo dõi latency Sales AI < 5 s) → `a01_guard` → `core_rules`.
4. P1 theo `README.md` §5.

## BLOCKERS
- Holdout độc lập: cần người giữ đề (CEO/anh Giang).
- Quota gói Max: không có cơ chế đọc chính thức → chưa xác định.
- A01 V4 `RUN_FAILED` 2 lượt 15/12: log ở VPS, chưa xem được từ đây.
