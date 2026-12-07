# Checklist nghiệm thu độc lập KMC V2.3 (dành cho ChatGPT)

Mỗi mục: cách kiểm (mã nguồn / SQL chỉ đọc trên Supabase `efjtciauswcucbteyxaa`, schema `kmc`) và điều kiện đạt. Không chấp nhận lời tự khai thay cho dữ liệu.

## A. Kiến trúc & bảo mật
- [ ] RLS ép buộc mọi bảng: `select count(*) filter (where relforcerowsecurity), count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where nspname = 'kmc' and relkind = 'r'` → hai số bằng nhau (07/12: 63/63).
- [ ] Migration có rollback và đã chạy staging: `db/migrations/0028*`, `0029*`, `db/rollback/0028_down.sql`, `0029_down.sql`; `kmc_meta.migrations` có sha khớp tệp.
- [ ] Không khóa bí mật trong Git: `npm run secrets:scan` (scripts/secret-scan.ts).

## B. A01 tự điều hành
- [ ] `select period, period_start, jsonb_array_length(items), narrative is not null from kmc.plans` có đủ quarter, month, week, day.
- [ ] Mọi việc trong kế hoạch có `agent` và `due`: `select count(*) from kmc.plans p, jsonb_array_elements(items) x where coalesce(x->>'agent','') = '' or coalesce(x->>'due','') = ''` → 0.
- [ ] Chẩn đoán KPI có nguyên nhân + việc + người: `select reason, detail from kmc.a01_decisions where action = 'diagnose' order by created_at desc`.
- [ ] Văn bản chiến lược W22: `plans.narrative` của kỳ quarter; `inputs->'numbers_not_in_data'` rỗng hoặc được giải thích.
- [ ] Việc báo CEO chỉ khi vượt quyền: `select action, owner_role, reason from kmc.a01_decisions where level = 'ceo'`.

## C. Chuyên môn 11 chức danh
- [ ] Đề: `src/core/evals/practical.ts` (110 bài, 10/chức danh) = `docs/kmc-v23/02_DE_THI_THUC_CHIEN.md`.
- [ ] Kết quả thật: `select agent_id, score, passed, cost_vnd, run_at, details->'items' from kmc.agent_evals where kind = 'practical' and suite_version = 'kmc23-practical-v1-2026-12-07' order by agent_id, run_at desc` — dùng bản mới nhất mỗi chức danh; bỏ hai bản 07/12 của A01 (26) và A02 (0) vì lỗi đo (xem hồ sơ).
- [ ] Đạt khi mọi chức danh ≥ 85. Chấm lại độc lập: đọc `details->'items'[*].answer` và tự chấm theo tiêu chí.

## D. Thị trường & tăng trưởng
- [ ] Tín hiệu có nguồn, ngày, độ tin cậy, hành động, người, hạn: `select kind, title, source_url, published_on, confidence, confidence_basis, action, route_agent, due_at, status from kmc.market_signals`.
- [ ] Tín hiệu thành việc: tín hiệu `contractor/distributor` có `linked_id` tới `kmc.companies`; tín hiệu A09/A03 nằm trong kế hoạch ngày (`plans.period = 'day'`).
- [ ] "Đã xác minh" không tính MST đúng định dạng: `src/core/engine/pilot.ts` (`companies_verified` đếm theo `verified_at`), `src/agents/verify.ts` (`decide`); bằng chứng: `select c.legal_name, c.verify_method, e.source_url, e.fact from kmc.companies c join kmc.company_evidence e on e.company_id = c.id where c.verified_at is not null and e.fact like 'Xác minh đăng ký%'`.
- [ ] Bản đồ thị trường: trang `/director` hoặc `marketMap()` trong `src/core/engine/director.ts`.
- [ ] KPI 30 ngày: trang Dashboard → "Thí điểm 30 ngày" (`pilotStatus`); lead thử bị loại (`kmc.leads.is_test`).

## E. Token & chi phí
- [ ] Việc không cần AI chạy bằng code: kế hoạch/chẩn đoán/định tuyến/bản đồ — `select llm_calls from kmc.engine_runs order by started_at desc limit 20` (các lượt chỉ lập kế hoạch = 0).
- [ ] Benchmark 20 nhiệm vụ cùng yêu cầu/dữ liệu/công cụ, tính đủ chi phí: `kmc.benchmark_runs`, `kmc.benchmark_results`, `docs/kmc-v21/03_BENCHMARK.md` (sau 09/12). Đạt khi chi phí bình quân KMC ≤ 70% Claude trực tiếp và chất lượng không thấp hơn.
- [ ] Chi phí đầy đủ (kể cả lần lỗi, tìm web): `select sum(cost_vnd), count(*), count(*) filter (where error_code is not null) from kmc.llm_calls where created_at >= date_trunc('month', now())`.

## F. QA
- [ ] Sổ mâu thuẫn: `select sku, field, catalog_value, mes_value, status from kmc.spec_conflicts`; giá trị đang mở bị chặn trong bài (`conflictFindings`, quy tắc R9).
- [ ] Việc lỗi không ghi là xong: tìm `kmc.tasks` trạng thái `succeeded` có `output_json->>'summary'` chứa "lỗi" hoặc "chưa" → kiểm tra từng trường hợp.
- [ ] QA đạt lần đầu, lỗi AI: trang Dashboard → "Thí điểm 30 ngày".

## G. Kết luận
Chỉ chấm ≥ 90 khi C, E (benchmark) và các KPI kinh doanh ở D có số thật đạt hoặc có lý do được CEO chấp nhận.
