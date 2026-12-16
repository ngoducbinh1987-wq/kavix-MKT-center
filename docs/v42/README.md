# KMC V4.2 — Học liên tục (Continuous Learning) — thiết kế, audit, kế hoạch

Branch: `claude/project-thread-hrjyar` (từ `dev` 3640e40, phiên bản thực tế trong repo: V4.0 + V4.1 Sales AI + Bảng giá + Video + CRM; `package.json` vẫn ghi 3.0.0).
Baseline: `BASELINE.md`. Tiến độ: `PROGRESS.md`. Quyết định: `DECISIONS.md`.

## 1. 5 vấn đề tác động lớn nhất (từ baseline)
1. **A01 sai ở phán đoán, không ở model:** 77,2 vs Claude trực tiếp 79,7; lỗi lặp: suy rộng claim, nhận "đã làm" khi chưa làm, sai thứ, thao tác trùng, kế hoạch thiếu phần cốt lõi. Lời nhắc đã cấm (A01_SYSTEM) nhưng không có lớp code kiểm tra.
2. **Số "lỗi gọi AI" trộn chính sách với lỗi model:** 51/131 "lỗi" 14 ngày là chặn trần ngân sách. Ra quyết định sai (vd đổi model) nếu không tách.
3. **Bài web lãng phí:** 3/19 bài đăng, TB 7 phiên bản/bài đăng; 63% hủy/chặn.
4. **Vòng học chưa khép:** 3 bài học active (chỉ A04), 1 bài học rác từ lead thử nghiệm; bài học từ thắng/thua/báo giá có thể TỰ áp dụng khi ≥ 3 bằng chứng (không có cổng rủi ro); A01 0 bài học/sai lầm.
5. **Tri thức không tới AI tiếp khách:** Sales AI và AI chăm sóc không đọc 99 tài liệu đã duyệt; 33/40 ghi chú kỹ thuật là phiếu việc.

## 2. Mapping module hiện có → V4.2 (tái sử dụng, không framework mới)
| Thành phần V4.2 | Dùng lại | Thêm (P0) |
|---|---|---|
| Trace job/chi phí/latency | `kmc.llm_calls`, `agent_runs`, `audit_logs` | `src/v42/failures.ts` phân loại lỗi; gateway ghi `đường_dẫn~loại_lỗi` zod |
| Kho tri thức + retrieval | `knowledge_docs`, `retrieveKnowledge` (full-text, lọc mảng trước xếp hạng) | `src/v42/knowledge.ts`: Sales AI/chăm sóc đọc top-3, mảng `sales_safe` (không đối thủ), bỏ phiếu việc |
| Learning loop | `kmc.lessons`, `collectLessons/promoteLessons/measureLessonEffects` | migration 0090 (trường lesson candidate, `proposal`, nguồn `failure`/`exam`, ràng buộc DB rủi ro cao cần người duyệt); `src/v42/learning.ts` |
| CEO Decision Memory | `kmc.exec_memory` (source = ceo) | view `kmc.v42_ceo_decisions` (RLS theo bảng gốc) |
| Core Rules / Role Skills / Task Context | `PROFESSIONAL_STANDARD`, `INJECTION_GUARD`, `src/v3/skills.ts` (nạp theo bước việc) | `src/v42/core_rules.ts` (chỉ phần còn thiếu, có phiên bản), `src/v42/profiles.ts` (hồ sơ năng lực 13 agent) |
| A01 điều hành | `src/v32/native.ts` + `agent_loop.ts` + công cụ có kiểm soát | `src/v42/a01_guard.ts` + `finalCheck` (tối đa 1 lượt sửa, không công cụ) |
| Eval | `src/v32/exam.ts` (19 tình huống), `src/core/evals/practical.ts`, `suites.ts` | Lưu `v42_checks` vào bài thi (không đổi điểm/critical đề cũ); `src/v42/metrics.ts` |
| Scheduler | engine tick (`src/core/engine/engine.ts`) | gom lỗi lặp + loại bài học lead thử nghiệm (cờ) — không thêm lịch n8n/Paperclip |

## 3. Learning loop (P0)
Job → `llm_calls`/kết quả → **lesson candidate** (`kmc.lessons`, có evidence IDs, root cause, action, rủi ro) → **duyệt theo rủi ro** → áp dụng đúng phạm vi → đo lại (`measureLessonEffects`) → thu hồi.
- Rủi ro thấp (QA lặp lại luật code, performance có đo/thu hồi): giữ cơ chế cũ (≥ 3 bằng chứng + bộ kiểm tra đạt → active).
- `failure` (lỗi gọi AI lặp ≥ 3): là **việc sửa code** cho A10, không nạp prompt, không tự áp dụng.
- Trung bình (`exam`, hành vi A01): chờ CEO/admin nghiệm thu.
- Cao (thắng/thua, báo giá, nhóm khách, sản phẩm, chiến lược): chỉ `proposal`; chỉ CEO duyệt; DB chặn `active` nếu thiếu approver.
- Không gọi AI để ghi metadata; không lưu chain-of-thought; không tự sửa prompt/SOP/rubric.

## 4. Cờ tính năng (org_settings `v42`, mặc định TẮT)
| Cờ | Tác dụng | Rollback |
|---|---|---|
| `a01_guard` | Kiểm tra code câu trả lời A01 + 1 lượt tự sửa; ghi `audit_logs` `v42.a01_guard` | Tắt cờ |
| `core_rules` | Nạp KMC Core Rules v1 vào system prompt mọi Agent qua gateway (~250 token/lượt) | Tắt cờ |
| `lesson_pipeline` | Engine gom lỗi gọi AI lặp lại + loại bài học lead thử nghiệm | Tắt cờ |
| `sales_knowledge` | Sales AI + AI chăm sóc đọc top-3 tài liệu đã duyệt (0 đ, SQL) | Tắt cờ |

Thay đổi luôn bật (an toàn hơn, không tăng chi phí): cổng rủi ro bài học; bỏ lead thử nghiệm khỏi bài học; bọc đối tượng đơn thành mảng khi schema cần mảng; chi tiết lỗi schema.

## 5. Kế hoạch diff tiếp theo
- **P0 tuần 2:** chạy lại đề A01 (chỉ A01, guard bật) trên đề 19 tình huống — cần CEO duyệt ~175.000 đ; holdout ≥ 30 tình huống mới do **người giữ đề độc lập** (CEO/anh Giang) — Claude Code không tự viết holdout (sẽ không còn mù).
- **P1:** đề theo vai trò 10–15 câu/agent (dùng `profiles.ts`), tab "Năng lực AI" (đọc `metrics.ts`, chỉ số thật, "chưa đủ dữ liệu" khi thiếu), đáp án mẫu từ Sales/CEO, bài học tích lũy cho Sales AI (sửa/từ chối lặp ≥ 3), tách phiếu việc khỏi kho (đổi doc_type cần CEO duyệt), dữ kiện `shared_findings` dùng lại, lý do hủy bài có cấu trúc, lượt tổng hợp đêm 23:00 (chỉ khi có backlog).
