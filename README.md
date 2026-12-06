# KAVIX AI Marketing Center

Webapp mobile-first + đội 10 AI Agent phối hợp qua hàng đợi bền vững, để tạo cơ hội bán hàng và phát triển đại lý cho KAVIX. Mọi hành động đối ngoại (đăng bài, gửi khách, chi tiền) đều phải được người có quyền duyệt đúng phiên bản.

- Đặc tả gốc: `docs/spec/` · Kế hoạch: `docs/IMPLEMENTATION_PLAN.md` · Kiến trúc: `docs/ADR.md`
- Trạng thái T01–T32: `docs/TASK_MAPPING.md` · Kiểm thử U01–U22: `docs/TEST_REPORT.md`
- Việc đang chờ quyền: `docs/BLOCKERS.md` · Vận hành/rollback: `docs/RUNBOOK.md`

## Cấu trúc
```
db/migrations/        SQL schema (RLS, hàng đợi, ngân sách, phê duyệt) — chỉ thêm, không sửa file đã áp
db/seed/              danh mục trang kavix.vn đã xác minh (dữ liệu thật, chỉ đọc)
scripts/              migrate, seed, user:create, backup/restore, secret-scan
src/core/             nghiệp vụ: workflows, ai gateway, approvals, outbox, dealer, qa, leads, reports, adapters
src/agents/           10 Agent (cấu hình + handler theo bước workflow)
src/worker/           worker: claim task, lease/heartbeat, retry, DLQ, lịch, outbox
src/app/              giao diện + API nội bộ (/api/tasks, /api/approvals/:id/decide, /api/webhooks/:provider, ...)
integrations/wordpress/ plugin gửi form CF7 sang webhook (chưa cài lên kavix.vn)
tests/                unit + UAT (Postgres thật) + UI 360px (Playwright)
```

## Chạy cục bộ
Yêu cầu: Node 22, PostgreSQL 15+.
```bash
npm ci
cp .env.example .env.local        # điền DATABASE_URL cục bộ
npm run db:migrate && npm run db:seed
npm run user:create -- --email ceo@example.vn --name "CEO" --role ceo   # in mật khẩu một lần
npm run dev        # web: http://localhost:3000
npm run worker     # tiến trình riêng
```

## Kiểm thử
```bash
# DB kiểm thử: owner không phải superuser (giống Supabase)
psql -c "create role kmc_owner login createrole bypassrls password 'kmc_owner_local'"; psql -c "create database kmc_test owner kmc_owner"
npm test                     # 45 test: unit + UAT (RLS, approval, queue, budget, webhook, workflows)
npm run lint && npm run typecheck && npm run secrets:scan
BASE_URL=http://localhost:3000 npm run test:ui   # U21: 360px, cần Chrome
```

## Nguyên tắc an toàn đã cài sẵn
- Không có API key/giá model/hạn mức được CEO duyệt → không gọi AI trả phí (fail closed).
- Không có claim kỹ thuật đã duyệt đúng SKU → không viết/không qua QA nội dung nêu tiêu chuẩn, chứng nhận.
- Đăng website: chỉ tạo **bản nháp trên staging**; production khóa bởi `WP_ALLOW_PRODUCTION=no` + approval phạm vi production.
- Kill switch dừng việc mới và chặn mọi ghi ra ngoài.
- Thiếu dữ liệu → N/A, không thay bằng 0 hay số mẫu.

## Deploy
Xem `docs/RUNBOOK.md` §2. Supabase staging: `kavix-marketing-staging` (đã áp schema + seed). Web: Vercel/Node container. Worker: container chạy liên tục.
