# Bảng mapping T01–T32 (cập nhật 06/12/2026)

Trong file Excel cập nhật, cột Trạng thái chỉ có 4 giá trị: Xong → "Hoàn thành"; Một phần → "Đang làm"; phần còn lại chờ quyền/đầu vào → "Blocked". Ghi chú chi tiết nằm trong comment của từng ô.

Trạng thái: **Xong** = chạy thật + có test · **Xong (chờ kết nối)** = code + test với giả lập, chờ quyền thật · **Một phần** · **Blocked** · **Chưa làm**.

| ID | Module | Trạng thái | Đã làm | Còn lại / blocker | Code chính |
|---|---|---|---|---|---|
| T01 | Khảo sát | Xong | Kiểm kê repo, Supabase, kavix.vn (chỉ đọc), integration matrix, risk register | CRM Sales hiện dùng chưa rõ (I07) | docs/T01_SURVEY.md |
| T02 | Architecture | Xong | ADR 13 mục, cấu trúc thư mục, sơ đồ luồng | — | docs/ADR.md |
| T03 | DevOps | Một phần | Repo, nhánh dev, .env.example, CI (lint/type/test/build/secret scan) | Deploy staging: B03 | .github/workflows/ci.yml |
| T04 | Database | Xong | 5 migration, RLS FORCE 39 bảng, ràng buộc, áp lên Supabase staging, seed không có số demo | — | db/migrations |
| T05 | Auth | Xong | 6 vai trò, kiểm quyền máy chủ mọi mutation, UI ẩn theo quyền | Lệch đặc tả: tự quản thay Supabase Auth (ADR-04) | src/lib/auth-core.ts, rbac.ts |
| T06 | Knowledge | Một phần | Tải tài liệu (text), duyệt, tìm toàn văn, claim registry, duyệt SKU/claim | PDF cần dán văn bản; chưa có tài liệu thật (B01) | knowledge page |
| T07 | Orchestrator | Xong | State machine, DAG, queue, lease, timeout, retry, cancel, DLQ, lịch | — | src/worker, core/workflows.ts |
| T08 | AI gateway | Xong (chờ kết nối) | Anthropic/OpenAI, schema, giá, ngân sách nguyên tử, mock có nhãn | Chưa gọi API thật (B04) | core/ai/gateway.ts |
| T09 | Approval | Xong | QA gate, duyệt đúng hash/phạm vi, audit bất biến, kill switch | — | core/approvals.ts |
| T10 | Dashboard | Xong | 8 nhóm màn hình, mobile 360px | Chưa có link online (B03) | src/app |
| T11 | A01 Director | Xong | Lập DAG (luật; AI khi có key), báo cáo CEO, gửi duyệt | — | agents/research_director.ts |
| T12 | A02 Research | Một phần | Fetch an toàn, evidence, QA nguồn, trích xuất AI | Cần danh sách nguồn + key AI | agents/research_director.ts |
| T13 | A07 Dealer | Một phần | Nhập CSV/website, chuẩn hóa, dedupe, chấm điểm, review, xuất Sales | Nguồn tìm kiếm tự động + mẫu thật (B10) | core/dealer |
| T14 | A03 SEO | Một phần | Brief, intent, CTA từ URL thật, chống trùng chủ đề, nhập CSV GSC/GA4 | Audit crawl kỹ thuật toàn site | agents/content.ts |
| T15 | A04 Content | Xong | Nháp theo brief, chỉ claim đã duyệt, thiếu claim → blocked | Chất lượng văn phong cần key AI | agents/content.ts |
| T16 | A10 QA | Xong | 11 luật + AI review, vòng sửa tối đa 2 | — | core/qa/rules.ts |
| T17 | Workflow W02 | Xong | End-to-end không liên hệ ngoài | — | — |
| T18 | Workflow W03 | Xong | Brief → nháp → QA → duyệt → xuất WordPress | — | — |
| T19 | Workflow W09 | Xong | Báo cáo ngày, N/A, email dry-run | Email thật (B11) | — |
| T20 | WordPress | Xong (chờ kết nối) | Adapter, idempotency theo slug, staging-only, production khóa 2 lớp | Site staging (B05) | core/adapters/wordpress.ts |
| T21 | Analytics | Một phần | Nhập CSV GSC/GA4/Ads, UTM, last sync | OAuth đọc trực tiếp (B07) | analytics page |
| T22 | Inbound CRM | Xong (chờ cài plugin) | Webhook ký HMAC, pipeline, phân công, opt-out, plugin WP viết sẵn | Duyệt cài plugin (B06) | api/webhooks, integrations/wordpress |
| T23 | A09 Lead care | Chưa làm (P1) | Đã có: SLA, nhắc trong app, chặn opt-out | Soạn phản hồi nháp | — |
| T24 | A05 Creative | Chưa làm (P1) | — | Asset thật (B14) | — |
| T25 | A06 Social | Chưa làm (P1) | — | Quyền API (B13) | — |
| T26 | W05/W06/W07 | Một phần | W06 xong (lead vào → Sales) | W05, W07 | — |
| T27 | A08 Ads | Chưa làm (P2) | Ngân sách ads mặc định 0, cap dùng chung | — | — |
| T28 | Attribution | Một phần | Đơn gắn lead, UTM theo lead, không cộng trùng | First/last non-direct | — |
| T29 | Observability | Một phần | Trace, cost, latency, DLQ + replay, last sync, cảnh báo dashboard | Cảnh báo ngoài (email/chat) | — |
| T30 | Security/UAT | Một phần | 45 test + UAT 360px + backup/restore + advisor | UAT lại trên staging online | docs/TEST_REPORT.md |
| T31 | Bàn giao | Một phần | README, runbook, env template, tài liệu | Người khác deploy theo README | README.md, docs/RUNBOOK.md |
| T32 | Tối ưu 90 ngày | Chưa làm | — | Cần dữ liệu thật | — |
