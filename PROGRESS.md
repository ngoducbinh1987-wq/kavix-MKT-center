# PROGRESS — KAVIX AI Marketing Center

Ghi tiến độ theo từng đợt. Mỗi đợt: phạm vi → file đụng tới → kiểm thử → trạng thái. Không phân tích lại toàn repo; xem `git diff` của đợt.

## Đợt 1 — P0 nền tảng (06/12/2026) — XONG
Commit `2d9fe92` (nhánh dev). Chi tiết: docs/TASK_MAPPING.md, docs/TEST_REPORT.md.

## Đợt 2 — Token & Cost Optimization (06/12/2026) — XONG (chờ API key để benchmark thật)
Yêu cầu bổ sung 1–9 của CEO. Kế hoạch:
- [x] 2.1 Migration 0005: model_routes, llm_calls (ledger), llm_cache, llm_batch_items/llm_batches, benchmark, cột giới hạn trong agent_configs, giá cache/batch
- [x] 2.2 AI Gateway: router theo độ khó (cheap → strong khi chất lượng không đạt), result cache, prompt caching, giới hạn token/lượt gọi, ledger từng lượt
- [x] 2.3 Token Budget Manager: hạn mức ngày/tháng theo AI/Agent/campaign, cảnh báo 80%, chặn 100%
- [x] 2.4 Batch API (Anthropic + OpenAI) cho việc không gấp, event-driven (LISTEN/NOTIFY, claim duyệt → mở lại việc bị chặn)
- [x] 2.5 Context tối thiểu: RAG trên kho kiến thức đã duyệt, cắt nguồn web theo đoạn liên quan; Agent trao đổi bằng ID
- [x] 2.6 Rule-first: A01 lập kế hoạch bằng luật trước; dàn ý mẫu; AI review chỉ khi luật đã pass; tắt narrative mặc định
- [x] 2.7 Màn hình Token & chi phí, cấu hình route
- [x] 2.8 Benchmark ≥2 cấu hình model (harness + chấm chất lượng bằng luật)
- [x] 2.9 Test, áp Supabase, cập nhật tài liệu, push

Kết quả đợt 2: 56/56 test pass (thêm `tests/uat_cost.test.ts` 9 ca, `tests/benchmark.test.ts`, test đọc số). Migration 0005 đã áp Supabase staging, advisor bảo mật 0 cảnh báo.
Dữ liệu CEO chốt (06/12/2026) đã ghi Supabase: ai:month 2.000.000 đ, ai:day 70.000 đ, trần từng Agent; tỉnh mục tiêu Ninh Bình, Phú Thọ, Hà Nội, Bắc Ninh (gồm Bắc Giang cũ), Thái Nguyên; GĐKD Nguyễn Trường Giang 0965639719.
Còn mở: benchmark THẬT (cần API key + giá model đã xác minh) → chọn tuyến cheap/strong. Kết quả mô phỏng chỉ chứng minh bộ đo: `docs/evidence/benchmark-simulated.json`.

## Đợt 3 — Chạy web + worker trên Vercel — ĐANG LÀM
- [x] 3.1 /api/cron/tick (CRON_SECRET) chạy bảo trì + lịch + outbox + batch + xử lý việc trong ~45 giây
- [x] 3.2 Xử lý ngay sau sự kiện (after()) khi tạo việc / nhận webhook
- [x] 3.3 Role đăng nhập riêng `kmc_app` qua Supabase pooler
- [~] 3.4 Đã deploy (kavix-mkt-center.vercel.app), biến không bí mật đã đặt, pg_cron mỗi phút, tài khoản CEO đã tạo. CHỜ CEO dán DATABASE_URL + WEBHOOK_SECRET (Chrome không được gõ bí mật) rồi Redeploy
- [~] 3.5 kavix.vn: Yoast đã tắt sẵn (Rank Math bật). Plugin 0.2.0 đóng gói tại /downloads. CHỜ CEO đăng nhập wp-admin → sao lưu → cài/bật plugin → dán khóa → thử 1 form
- [x] 3.6 Kho tài liệu: migration 0009 (bucket riêng tư `kavix-tai-lieu`), nhập 67 file (11,96 MB) + 67 dòng brand_assets + 9 knowledge_docs (pending, chờ duyệt). Xem `docs/TAI_LIEU.md`

## Đợt 4 — Phân cấp, A11 Kỹ thuật, tự chủ kinh tế (06–07/12/2026) — XONG
- A01 tự chốt vướng mắc vận hành (migration 0014), CEO chỉ nhận email việc quan trọng
- A11 Kỹ thuật KAVIX: W11 hỏi kỹ thuật, W12 ghi chú vật liệu; claim cấu tạo từ MES; trình CEO khi MES không có (migration 0017_a11)
- A01 tự duyệt đăng bài kavix.vn; tư duy chi phí – lợi ích (src/core/economics.ts)
- CEO tạm phụ trách kinh doanh (acting_roles)
- Chạy thật: A11 trả lời F120-KV15S2LZ từ MES, tự phát hiện lệch màu vỏ RAL 2004/6037, trình CEO phương án thử IEC 60331


## KMC V2 — 07/12/2026 (Professional Autonomous AI Marketing Department)
Tài liệu cho người kiểm tra độc lập: `docs/kmc-v2/` (01 Audit + GAP, 02 Kiến trúc + Backlog, 03 Bằng chứng kiểm thử, 04 Hồ sơ năng lực Agent).
- Migration 0020 (prod 07/12 ~08:43): chiến dịch có UTM + KPI mục tiêu, lead gắn chiến dịch + giai đoạn RFQ, đơn gắn chiến dịch, view `v_campaign_funnel` (CPL, CAC, ROAS, chuyển đổi, đại lý có đơn), `kmc.plans`, `tasks.recoveries`, 7 loại tài liệu bộ nhớ doanh nghiệp. Rollback: `db/rollback/0020_down.sql`.
- Engine thêm: kế hoạch tuần (`plan.ts`), phát hiện chiến dịch không đạt KPI → W13 (`agents/campaign.ts`, không gọi AI), giám sát sức khỏe + tự chạy lại lỗi tạm thời ≤ 2 lần (`health.ts`).
- Giao diện: Phân tích → Chiến dịch (tạo, đổi trạng thái, nhập chi tiêu có nguồn, phễu); Dashboard CEO mobile-first; CRM thêm giai đoạn RFQ / gửi mẫu / đàm phán.
- Test: 173/173 (`tests/kmc_v2_e2e.test.ts` 8 ca E2E mới).
- Chưa có: dữ liệu chiến dịch/đơn hàng thật; A05/A06 tắt (chưa có token kênh).

## KMC 2.0 — 07/12/2026
- GAP Analysis + kiến trúc: https://claude.ai/artifact/Ag21jntYuNMVCWB9jbdbW1
- Đợt 1 Autonomous Engine: mục tiêu tháng/tuần (`kmc.goals`), sự kiện (`kmc.events`), nhật ký chạy (`kmc.engine_runs`), tự lập việc W02/W03, chặn theo ngân sách, nhắc Sales (lead quá hạn, báo giá/mẫu chờ phản hồi, hạng A chờ duyệt liên hệ).
- Đợt 2 CRM 2.0: giai đoạn gửi mẫu/đàm phán, báo giá, mẫu, chấm điểm lead lead-v1, sản phẩm phù hợp, bước tiếp theo; nhóm nhà thầu BMS/điện; 27 doanh nghiệp thật có URL nguồn ở 5 tỉnh (hàng đợi nhập).
- Đợt 3 Kiểm tra năng lực: 6 chức danh (A01, A03, A07, A09, A10, A11) đều 100/100 sau khi sửa 2 lỗi thật do bộ kiểm tra phát hiện.
- Đợt 4 Token: sửa bài theo đoạn thay vì viết lại cả bài; chế độ benchmark không đăng; benchmark thật từ log.
- Đợt 5: Dashboard kinh doanh `/dashboard`; tự cải tiến `kmc.lessons`.
- Test: 162/162 (bao gồm test nghiệp vụ, RLS bảng mới, rollback migration trên staging).

## KMC V3.0 — 07/12/2026 (nhánh `v3`, CHƯA lên production)
Tài liệu: `docs/v3/` (01 kiến trúc, 02 chuyển đổi + rollback, 03 kiểm thử, 04 nghiệm thu 63/100).
- 7 vị trí trên 11 mã cũ; 11 kỹ năng theo bước; cầu nối Paperclip (`src/v3/paperclip.ts`) và n8n (`src/v3/automation.ts`, `integrations/n8n`); bộ nhớ dùng chung; trần vị trí + trần tự kiểm tra; màn hình CEO mới.
- Migration 0030 chỉ thêm; V2.3 chạy được trên schema mới. Công tắc `npm run v3 -- on|off|paperclip|kmc`.
- `vercel.json` tắt deploy cho nhánh `v3` (bản xem trước dùng chung DB production).
- Test: 260/260.
