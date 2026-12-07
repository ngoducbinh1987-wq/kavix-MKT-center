# KMC V3.0 — Chuyển đổi production và rollback

Chưa làm bước nào dưới đây trên production. Cần CEO duyệt. Thứ tự bắt buộc.

| # | Việc | Kiểm tra xong khi | Lùi lại |
|---|---|---|---|
| 1 | Sao lưu Supabase (dump schema `kmc`) | Có file dump, đọc được | — |
| 2 | Chạy `db/migrations/0030_v3_foundation.sql` | `select count(*) from kmc.position_members` = 11; V2.3 vẫn chạy | `db/rollback/0030_down.sql` |
| 3 | Gộp nhánh `v3` → `dev` (Vercel tự deploy) | Mở `/` thấy Tổng quan mới; `/system` là trang cũ | Vercel → Promote bản trước |
| 4 | `npm run v3 -- on` | Trang Mục tiêu có 5 KPI tuần | `npm run v3 -- off` (tức thời) |
| 5 | Theo dõi 48 giờ, điều phối vẫn là KMC | Lỗi gọi AI < 5%; chi/ngày trong hạn mức | bước 4 |
| 6 | Dựng máy chủ, `deploy/v3/docker-compose.yml` | Đăng nhập được Paperclip, n8n | tắt máy chủ; KMC không phụ thuộc |
| 7 | n8n: tạo credential "KMC automation", nhập `integrations/n8n/workflows`, `n8n publish:workflow --id=kmcN0xworkflow` từng cái | Trang Workflow báo Đạt | unpublish |
| 8 | `provision.mjs` → `npm run v3:link` → đặt biến trên Vercel (kiểu Secret) → Redeploy | Chạy tay 1 routine, phiếu thành done | — |
| 9 | `npm run v3 -- paperclip` | Trang Workflow: điều phối = Paperclip | `npm run v3 -- kmc` |

Việc cần chuẩn bị trước bước 4: nâng `autonomy_engine.max_articles_per_week` từ 2 lên 5 nếu giữ mục tiêu 5 bài/tuần; nhập danh sách trang đối thủ + RSS ở trang Workflow.

Tắt V3 bằng `off` đưa hệ thống về cách chạy V2.3, không mất dữ liệu. Các sửa lỗi (hạn mức ngày, báo lặp, tiêu chuẩn hết hiệu lực) vẫn giữ.
