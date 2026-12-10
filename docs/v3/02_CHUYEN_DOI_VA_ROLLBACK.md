# KMC V3.0 — Chuyển đổi production và rollback

Thứ tự bắt buộc.

**Trạng thái production (CEO duyệt 09/12/2026: chuyển sang V3, KMC điều phối):**
- Bước 1 xong 09/12 09:2x: bản sao toàn bộ `kmc` + `kmc_meta` trong schema `kmc_bak_20261209` (64 bảng, 18.212 dòng, khớp 100%).
- Bước 2 xong 09/12: migration 0030 (staging up/down/up đạt; production 11 thành viên, 7 vị trí, tổng trần 2.000.000 đ; cố vấn bảo mật Supabase 0 cảnh báo).
- Bước 3 xong 09/12: `dev` = 1458897 (v3 gộp dev, giữ sửa lỗi f9cad84). Kiểm thử 284/284, build đạt.
- Bước 4 xong 10/12 17:4x: `org_settings.v3` bật (orchestrator = kmc), A01 bật lại, 8 lịch cũ bật lại, gỡ dừng khẩn cấp `all`. 12 việc đánh giá V2.3 (benchmark W16, thi W23) đã hủy.
- Bước 5: đang theo dõi 48 giờ. Bước 6–9 (Paperclip, n8n) chưa làm.
- Lùi về trạng thái dừng: bật lại `control_flags` scope `all`. Lùi về V2.3: `org_settings.v3.enabled = false`.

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
