# KMC V4.3 Creative Studio — Checkpoint tiến độ

Cập nhật: 16/12/2026. Branch `claude/project-thread-pwvp65`. KHÔNG deploy, KHÔNG áp 0100 lên production.

| Giai đoạn | Nội dung | Trạng thái |
|---|---|---|
| P0 | Audit + Gap Analysis (README §1–2) | Xong |
| P1 | Migration 0100 + rollback: bảng creative_*, cột media_assets, A13/A14, skills registry, cờ (tắt), hàm claim job | Xong — kiểm trên DB test, chưa áp prod |
| P2 | Lõi dựng: 16 template, 15 style, 6 khổ + tùy chỉnh, sharp, Product Lock, 17 kiểm tra code | Xong |
| P3 | A13 Designer (brief + 3 concept, Claude/quy tắc), A14 Review (rubric 100, quyết định bằng code, ≤ 2 sửa, SHA-256) | Xong (live chưa chạy) |
| P4 | Thư viện (14 nhóm, tìm tiếng Việt, SHA-256 + pHash, đa dạng, backlog), Brand/Product asset, Learning + Playbook | Xong |
| P5 | UI `/creative` 8 tab + trình chỉnh sửa (CreativeEditor) + API ảnh/doc/preview | Xong — UI test 23/23 (desktop + mobile 360) |
| P6 | Batch (stage → người xác nhận → chạy, cô lập lỗi), biến thể, sửa ảnh có sẵn | Xong |
| P7 | Benchmark offline A 30 + B 15 | Xong (BENCHMARK.md) |
| P8 | Docs, PR | Xong khi PR mở |

## Kiểm thử (16/12)
- Creative: 54/54 (render 18, studio 12, library 14, flow 8, benchmark 2). Toàn bộ `npm test` (sau khi gộp dev có V4.2): 652 pass, 4 skip (sau khi sửa 1 test cũ đếm agent_configs = 11 → loại A12/A13/A14).
- typecheck, lint, build: sạch. UI Playwright: 23/23.

## Việc tiếp theo (cần CEO)
1. Duyệt PR + áp 0100 lên prod (backup trước).
2. Đặt ngân sách `ai:agent:A13:day`, `ai:agent:A14:day`; chọn model; nhập giá ảnh đã xác minh nếu dùng nền AI.
3. `SUPABASE_SERVICE_ROLE_KEY` trên Vercel (nếu muốn lưu ảnh ra Storage).
4. Duyệt bảng màu chính thức; tải ảnh sản phẩm gốc nền đồng màu cho từng SKU.
5. Sau đó: chạy benchmark live có giới hạn chi phí.

## P10 (16/12 23:15) — sau chạy thử thật
- Bước 3 xong: Gemini `gemini-nano-banana-2.1`, 1.400 đ/ảnh, cờ Tạo ảnh AI bật, `GEMINI_API_KEY` trên Vercel (CEO tự thêm).
- Chạy thử 1 ảnh F120-KV15S2LZ: A13 Haiku 56 đ; nền chọn trúng trang catalog có chữ → D43-16. Nhãn Designer hiển thị sai "A13 chưa chọn model" (A13 đi theo tuyến bậc model_routes) → sửa, dùng `agentModelLabel`.
- Trần Gemini 3 lượt/ngày (D43-15), ô "lượt/ngày" + "hôm nay x/3" ở tab Tài nguyên thương hiệu.
- Test: 705 pass / 4 skip; thêm 4 test (trần Gemini trên DB, chọn GPT trước, quy tắc nền, kiểm nền A13).

## P11 (16/12 23:50) — ảnh Studio cho bài Facebook
- `src/creative/social.ts`: creativePhotoForArticle → startDesign(from_article, SKU) → submitForReview (A14) → meta `kind: creative`; outbox + trang duyệt + /api/content/versions/[vid]/photo đọc ảnh Studio.
- Cờ mới `social_posts` (mặc định tắt). Test 706 pass.
- Website/Zalo/TikTok: xem D43-18.
- 16/12 23:50: PR #46 gộp (dev cb652c9), cờ `social_posts` bật trên prod.

## P12 (17/12 00:00) — ảnh đại diện bài website
- `ensureFeaturedImage` (adapter WordPress), `websiteFeaturedImage` (creative/social), outbox publish_website gọi sau upsertPost (D43-19). `startDesign` thêm `noProduct` (ảnh chung không đoán SKU).
- Zalo OA, TikTok: vẫn chưa kết nối (D43-18).
- 17/12 00:02: PR #48 gộp (dev 71013e6). Lượt thật đầu 18/12 08:14: A14 loại ảnh bài RS-485 (58/100) → D43-20.

## P13 (18/12) — A01 điều phối ảnh + ảnh không gắn mã
- `src/creative/a01.ts`: anh_tao (startDesign → A14 → gắn bài nếu APPROVED), anh_thu_vien (searchLibrary), anh_xem (thiết kế + trần ngày A13/A14). Nối vào `toolsFor` (src/v4/a01_api.ts).
- validateDesign: ảnh chung chỉ tiêu đề (D43-20).
- 18/12 14:02: PR #78 gộp (dev c887a2e).

## P14 (18/12) — kế hoạch sáng tạo tuần + Học Creative
- `src/creative/plan.ts` (proposePlan/decidePlan/creativePlanTick/creativeLearningTick/needsWeeklyPlan), công cụ A01 `ke_hoach_sang_tao`, thẻ "Kế hoạch sáng tạo tuần" ở tab Tổng quan /creative, sự kiện `E-KE-HOACH-SANG-TAO`, 2 bước tick. D43-22, D43-23.
- Nghẽn còn lại: 0 ảnh gốc sản phẩm (product_references) — chủ đề có mã SP sẽ dựng ảnh không có sản phẩm cho tới khi có ảnh gốc.
