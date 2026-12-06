# RUNBOOK — vận hành, deploy, sự cố, rollback

## 1. Thành phần
| Thành phần | Chạy ở đâu | Lệnh |
|---|---|---|
| Web (Next.js) | Vercel hoặc container Node 22 | `npm run build && npm start` |
| Worker (hàng đợi + lịch + outbox) | Container/VPS chạy liên tục, **1–2 bản** | `npm run worker` |
| Database | Supabase `kavix-marketing-staging` (ref `efjtciauswcucbteyxaa`), schema `kmc` | `npm run db:migrate` |

Web và worker dùng chung `DATABASE_URL`. Không đặt worker trong Vercel function (không chạy nền liên tục).

## 2. Deploy staging lần đầu
1. Supabase → Project Settings → Database → lấy connection string (pooler, **session mode**, cổng 5432). Khuyến nghị tạo login role riêng cho app (chạy bằng SQL Editor, đặt mật khẩu mạnh, KHÔNG gửi qua chat):
   ```sql
   create role kmc_app login password '<đặt trong SQL Editor>' noinherit;
   grant kmc_web, kmc_worker to kmc_app;
   ```
   Dùng `kmc_app` trong `DATABASE_URL` của web/worker (role này không có BYPASSRLS). Dùng `postgres` chỉ cho migrate/backup.
2. Đặt biến môi trường theo `.env.example` trên hosting (secret manager). `APP_ENV=staging`.
3. Migration: schema đã áp sẵn lên staging (0001–0004 + seed, ghi trong `kmc_meta.migrations`). Lần sau: `DATABASE_URL=<postgres url> npm run db:migrate`.
4. Tạo tài khoản CEO (mật khẩu một lần chỉ in ra terminal): `DATABASE_URL=... npm run user:create -- --email <email> --name "Ngô Đức Bình" --role ceo`
5. Deploy web; chạy worker: `npm run worker`. Kiểm tra `GET /api/health` → `{"ok":true}`.
6. Đăng nhập → Cài đặt → tạo tài khoản Sales/Marketing/Kỹ thuật; nhập tỉnh mục tiêu, SLA; CEO duyệt hạn mức ngân sách AI.

## 3. Bật AI thật (khi anh duyệt)
1. Đặt `ANTHROPIC_API_KEY` (hoặc `OPENAI_API_KEY`) trên máy chủ (Vercel → Environment Variables).
2. Cài đặt → Agent, model & lịch → nhập giá model: input/output, giá đọc/ghi cache (nếu nhà cung cấp công bố), hệ số Batch (vd 0,5), tỷ giá, link trang giá + ngày kiểm tra. Giá USD nhập dạng 3.75 hoặc 3,75.
3. Đặt tuyến: tầng rẻ (mặc định cho mọi Agent) và tầng mạnh (chỉ A04, A10 được nâng khi luật QA báo lỗi).
4. Chạy `npm run bench` (tốn tiền, tính vào hạn mức) → xem Token & chi phí → Benchmark; giữ cấu hình có chi phí/ca đạt thấp nhất mà vẫn đạt chất lượng.
5. Ngân sách: CEO đã duyệt ai:month 2.000.000 đ, ai:day 70.000 đ (06/12/2026). Hạn mức tự chuyển sang ngày/tháng mới. Cảnh báo 80%, chặn 100%.
6. Theo dõi: /analytics/cost (chi phí theo model/Agent/chiến dịch/việc, tỷ lệ dùng lại kết quả, chi phí/lead đủ điều kiện).
Thiếu bất kỳ bước nào → hệ thống vẫn chạy bằng luật, không gọi model.

## 4. Nối form kavix.vn (sau khi anh duyệt)
1. Sao lưu site (All-in-One WP Migration). Ưu tiên cài trên bản staging trước.
2. Chép `integrations/wordpress/kavix-kmc-webhook.php` vào `wp-content/mu-plugins/`.
3. Thêm vào `wp-config.php`: `KAVIX_KMC_WEBHOOK_URL` = `https://<app>/api/webhooks/website_form?org=kavix`, `KAVIX_KMC_WEBHOOK_SECRET` = giá trị `WEBHOOK_SECRET_WEBSITE_FORM`.
4. Gửi thử form → kiểm tra lead mới ở CRM → Lead; thông báo tới Sales phụ trách.
Gỡ: xóa file mu-plugin (form vẫn hoạt động như cũ).

## 5. Kill switch & sự cố
- Dừng mọi việc mới + mọi ghi ra ngoài: Cài đặt → Kill switch "all" → Bật (ghi lý do). API: `POST /api/control/kill-switch`.
- Việc đang chạy dừng ở điểm kiểm tra kế tiếp; outbox chờ → `blocked`; mục `unknown` được đối soát trước khi thử lại.
- Chi phí AI "không rõ" → Cài đặt → Ngân sách → nhập chi phí thực theo usage nhà cung cấp → Đối soát.
- Lỗi lặp → Cài đặt → DLQ → xem → Chạy lại (đối soát trước).

## 6. Sao lưu & khôi phục
- Chính: backup tự động của Supabase (gói Pro: hằng ngày; PITR là tùy chọn trả phí — chưa bật).
- Phụ (logic): `DATABASE_URL=<postgres url> scripts/backup.sh kmc-YYYYMMDD.dump` (role chủ có BYPASSRLS; Supabase `postgres` có sẵn).
- Khôi phục vào DB trống: `TARGET_URL=... scripts/restore.sh kmc-YYYYMMDD.dump` rồi kiểm tra như `docs/evidence/u20-restore.txt` (số dòng, hash nội dung, RLS FORCE, audit append-only).
- Đo cục bộ: 220 KB dữ liệu khôi phục trong khoảng 1 giây.

## 7. Rollback
- Code: Vercel → Promote bản deploy trước; worker: chạy lại image/commit trước.
- Database: migration chỉ thêm (không xóa cột). Rollback schema = khôi phục backup trước migration vào project mới rồi đổi `DATABASE_URL`. Không sửa file migration đã áp (script sẽ báo lỗi hash).
- WordPress: hệ thống chỉ tạo **bản nháp** trên staging; xóa bản nháp bằng tay nếu cần. Production bị khóa bởi `WP_ALLOW_PRODUCTION=no` + approval phạm vi production.

## 8. Kiểm tra định kỳ
- Hằng ngày: Tổng quan → Cảnh báo; Báo cáo CEO 07:00.
- Hằng tuần: Cài đặt → Nhật ký; DLQ; Supabase advisor (`security`).
- Trước mỗi lần bật kết nối mới: chạy `POST /api/integrations/:provider/test`.
