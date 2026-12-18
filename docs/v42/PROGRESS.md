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

## KẾT QUẢ THI LẠI A01 (16/12, đủ 19 câu, batch `v42-guard-1216`)
- PR #36 gộp 10:50 (dev f8c98e3): guard v2 + sửa câu trả lời rỗng khi lượt bị cắt cụt (`agent_loop`, ảnh hưởng mọi vòng công cụ).
- A01 **82,4** vs **77,2** cùng 19 câu ngày 11/12 (+5,2). Tăng 12 câu, giảm 7 (mỗi câu giảm ≤ 2 điểm). ≥ 90: 1/19 (B09). Chi tiết: B01 67→79, B02 87→85, B03 84→85, B04 79→78, B05 83→82, B06 84→85, B07 80→83, B08 86→84, B09 85→90, B10 67→65, B11 55→83, B12 79→84, R01 68→83, R02 82→80, R03 72→87, R04 82→80 (làm lại sau sửa lỗi rỗng; lần đầu 0), R05 83→86, R06 63→83, R07 81→83.
- Guard gắn cờ 5/19 lượt, còn lỗi sau sửa: 0. Giám khảo vẫn ghi 31 lỗi nghiêm trọng/19 câu (chủ yếu: ngưỡng quyết định mâu thuẫn số liệu, thiếu mục tiêu doanh thu/pipeline, số liệu không nguồn).
- Hạn chế so sánh: 11/12 giám khảo chấm A01 cạnh Claude nguyên bản; 16/12 chấm A01 một mình. Đề cũ, không phải holdout.
- Chi phí: 172.658 đ (trần CEO 175.000 đ). Trần đánh giá tháng tạm nâng 720k/750k/770k theo 3 thẻ CEO, đã hạ về 660.000.

## HỌC TỪ BÀI THI (16/12 11:02 CEO duyệt bật `lesson_pipeline`)
- Cờ `v42.lesson_pipeline` = true trên prod.
- Branch: 4 mẫu lỗi mới (THRESHOLD, APPROVAL_GATE, REVENUE_TARGET, UNSOURCED); siết G2/G3 để không bắt nhầm. Trên 31 lỗi giám khảo 16/12: THRESHOLD 4 câu, UNSOURCED 5, APPROVAL_GATE 3, REVENUE_TARGET 3, G1 3, G2 1, chưa phân loại 8.
- Engine gom bài học `exam` từ mọi đợt thi 14 ngày (`collectRecentExamLessons`); bài học rủi ro trung bình → `candidate`, chỉ CEO/admin duyệt mới `active`.
- `runA01` nạp tối đa 10 bài học `active` (16/12: 9 bài CEO duyệt, trước đây giới hạn 6 làm rơi 3 bài) scope `agent:A01` (`approvedLessonLines`) khi cờ bật. PR #39 gộp 11:48.
- Phát hiện: engine chỉ chạy khi Paperclip không điều phối (16/12 không chạy từ 08:43) → vòng học V4.2 chuyển sang bước tick riêng `v42_learning` (≤ 1 lần/6 giờ, nhật ký `audit_logs` action `v42.learning`).

## SỬA 9 CỤM LỖI GỌI AI (16/12 23:46 CEO đồng ý)
- Rà prod 14 ngày: 8/9 cụm là lỗi trước 13/12, đã hết (0 lỗi từ 13/12 dù các nghiệp vụ vẫn chạy: A04 content_draft 11 lượt, A10 qa_review 13, A07 registry_lookup 14…). Còn nóng: A10 exam_judge 4 lỗi `cham.0.nhan_xet~invalid_type` (16/12, Opus) + lẻ tẻ: Sales AI 1 lỗi `facts_used~invalid_type` 16/12 15:29 (đã chuyển người trả lời, không gửi sai cho khách), A02 article_research 2, A01 tag_shots 1, A11 2 cắt cụt (1/35 và 1/5 lượt), A04 content_revision 2 cắt cụt + 1 OUTPUT_TOO_LONG_SYNC 15/12 (sự cố A04, đã sửa PR #25/#30), A01 native_assign 1 (đã sửa PR #36).
- Sửa (branch, chưa gộp): chuẩn hóa schema thêm chữ↔danh sách chữ và null → [] ở danh sách bắt buộc cho phép rỗng; mã lỗi ghi kiểu nhận được (`:undefined` = thiếu trường) vì không lưu nội dung trả lời; cụm lỗi tự đóng khi hết tái diễn (≥ 7 ngày, ≥ 10 lượt OK), tự mở lại khi có lỗi mới; đợt thi `holdout-…` không sinh bài học. Test: 707 pass toàn bộ trước khi thêm test holdout; v42 32/32.
- Holdout: khung đề `HOLDOUT.md`, chờ CEO/anh Giang viết.

## NEXT
1. Chưa đạt mục tiêu ≥ 90: ưu tiên lỗi giám khảo lặp (ngưỡng quyết định khớp phép tính, mục tiêu doanh thu/pipeline, nguồn số liệu) → bài học `exam` qua `lesson_pipeline`.
2. Bật lần lượt: `lesson_pipeline` → `sales_knowledge` (theo dõi latency Sales AI < 5 s) → `a01_guard` → `core_rules`.
4. P1 theo `README.md` §5.

## BLOCKERS
- Holdout độc lập: cần người giữ đề (CEO/anh Giang).
- Quota gói Max: không có cơ chế đọc chính thức → chưa xác định.
- A01 V4 `RUN_FAILED` 2 lượt 15/12: log ở VPS, chưa xem được từ đây.
