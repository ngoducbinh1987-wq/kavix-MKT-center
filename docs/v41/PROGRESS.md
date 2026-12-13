# KMC 4.1 — Tiến độ (đọc đầu tiên khi tiếp tục)

Cập nhật: 13/12/2026 (giờ Việt Nam). Branch `claude/project-thread-49djmr`. Thiết kế + audit: `README.md`. Quyết định: `DECISIONS.md`.

## Đã xong (code + kiểm thử trên DB thử, CHƯA lên production)
- P0 audit (README §1).
- P1: Skill 13 `sales-execution` (src/v4/skills.ts), Sales Playbook v1.0 dự thảo (src/v41/playbook.ts), hồ sơ khách 16 trường có trạng thái (src/v41/profile.ts).
- P2: Sales Inbox (src/v41/inbox.ts, messenger.ts, send.ts), đồng bộ Messenger mỗi phút, duyệt/sửa/từ chối, bàn giao, phát hiện nhân viên trả lời thẳng trên trang, chống trùng/sai thứ tự, ngừng liên hệ, 24 giờ.
- P3: Commercial Policy Engine (src/v41/pricing.ts), đối chiếu Heizka bằng hàm DB, quy trình báo giá + cổng DB (src/v41/quotes.ts, migration 0044).
- P4: Sales AI 1 lượt gọi (src/v41/sales_ai.ts), vòng `salesTick` (src/v41/cycle.ts), chăm sóc chủ động bằng view `v41_sales_followups`, trang `/sales` + 17 chỉ số (src/v41/dashboard.ts), dữ liệu học (bản AI gốc khi CEO sửa, lý do từ chối).
- P5 (phần không cần AI): 20 kiểm thử tự động 4.1; bộ 100 tình huống + công cụ chạy/chấm (chưa chạy AI thật).

## Kết quả kiểm thử
Xem báo cáo cuối thread / commit. Lệnh: `npx vitest run tests/v41_sales.test.ts`.

## Chưa làm / chờ
1. ✓ 13/12 16:17 CEO duyệt lên production chế độ an toàn: đã áp 0044 + 0045 (Supabase), trần `ai:agent:A01S:day` = 10.000 đ, gộp `dev`. Gửi tin và AI soạn vẫn tắt (chưa có `sales_channels`/`sales_ai.drafting`).
   - 0045: Heizka chỉ khóa khách đã giao dịch (D41-04).
2. CEO nhập bảng giá + ma trận thẩm quyền (hiện 0 chính sách → hệ thống từ chối báo giá, đúng thiết kế).
3. CEO duyệt Playbook v1.0 (đang là dự thảo; dùng tạm ở chế độ giám sát vì mọi tin đều qua CEO).
4. Tạo tài khoản Sales (hiện chỉ có CEO).
5. P5 chạy 100 tình huống bằng AI thật trên DB thử (~30.000 đ, cần CEO duyệt) → A02 + nhân sự chấm.
6. P6 shadow mode, P7 bật từng kênh: chỉ khi CEO cho phép.
7. Sau nghiệm thu 12 SOP (14/12): cập nhật văn bản SOP-06/08/11/12 cho Sales (chưa sửa để không ảnh hưởng nghiệm thu).

## Sửa lỗi 13/12/2026 18:13 (CEO duyệt "Có nhé")
Phát hiện khi quay video App Review (17:39–17:48):
1. Tin Meta tự tạo trong hội thoại bị ghi là "nhân viên trả lời trên trang" → hội thoại chuyển "Sales tiếp quản", AI không soạn, và bị tính là "đã trả lời khách".
   Ba loại: ghi chú nội bộ "Đã phát hiện và thu thập thông tin về khách hàng tiềm năng", "X đã trả lời một quảng cáo." (`meta:notice`, khách không thấy);
   lời chào sẵn của quảng cáo "Chào X! Chúng tôi có thể giúp gì cho bạn?" (`meta:auto`).
   Sửa: `metaAutoRef` (src/v41/inbox.ts) → lưu `author_kind = 'system'` + `author_ref` meta:*, không chuyển người, không tính "đã trả lời"
   (salesCycle, draftReply). AI vẫn đọc `meta:auto` để không chào lại. Trang Bán hàng/lead ghi "Meta (tự động)".
   Migration 0048 (+ rollback): đổi 36 tin cũ, tính lại last_outbound_at; hội thoại chỉ có tin Meta (1 hội thoại) → trả lại AI soạn (danh nghĩa CEO).
2. Bản nháp AI bị cắt ở 900 token (lượt dùng mô hình mạnh 17:43). Sửa: max_tokens 900 → 2000; trần chi mỗi lượt mô hình mạnh 1.500 → 2.500 đ
   (để còn chỗ thử lại khi bị cắt). Trần ngày `ai:agent:A01S:day` 10.000 đ giữ nguyên.
Kiểm thử: 2 test mới trong tests/v41_sales.test.ts; toàn bộ 403/403 đạt.
