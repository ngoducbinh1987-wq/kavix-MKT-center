# KMC 4.1 — Tiến độ (đọc đầu tiên khi tiếp tục)

Cập nhật: 13/12/2026 (giờ Việt Nam). Branch `claude/project-thread-49djmr`. Thiết kế + audit: `README.md`. Quyết định: `DECISIONS.md`.

## CẬP NHẬT 16/12/2026 — Tin tự động Meta không còn bị tính là Sales trả lời (CEO duyệt 22:03: "làm cả 2")
- PR #2 (13/12) chưa từng gộp → 3 ngày qua lời chào quảng cáo, "Đã phát hiện…", "X đã trả lời một quảng cáo." vẫn lưu `human / page:inbox` (47 hội thoại).
- Branch `claude/v41-meta-auto-16-12` = PR #2 (cherry-pick lên dev mới) + nhận diện thêm lời chào 16/12 (quảng cáo "Cảm ơn bạn đã quan tâm tới Kavix…", tin trả lời tự động của Trang "…tới sản phẩm Kavix…") và câu mặc định Meta "Xin chào, cảm ơn bạn đã liên hệ với chúng tôi…".
- Migration 0048 (chưa áp nơi nào trước đó) cập nhật mẫu mới; rollback `db/rollback/0048_down.sql`. Gồm cả sửa lỗi 2 của PR #2 (max_tokens 2.000, trần lượt mạnh 2.500 đ) mà CEO đã duyệt 13/12 18:13.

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

## Zalo cá nhân cho Sales (13/12/2026, branch `claude/project-thread-9z8yco`)
- Thiết kế, kiểm chứng nhà cung cấp, điều kiện còn thiếu: `docs/v41/ZALO.md`. Quyết định D41-10, D41-11.
- Đã xong (chưa lên production): migration 0055 + rollback, bộ kết nối ZaChat, webhook `/api/webhooks/zalo`, kết nối/xác minh/thu hồi/bàn giao, lấy bù gián đoạn, tệp + đối chiếu PDF báo giá, phân tích 0 đ, giao diện `/sales/zalo`, khối Zalo trên `/sales`, trang lead.
- Kiểm thử mô phỏng: `tests/zalo_personal.test.ts` 15/15; toàn bộ 427/427.
- Chờ: tài khoản ZaChat + khóa API/webhook, CEO duyệt áp 0055 + production, tài khoản 2 Sales, bài thử từ điện thoại.
- 14/12: 0055 + code lên production. 16/12: chuyển sang cầu nối tự host `kavix-zalo-bridge` (D41-17, `docs/v41/ZALO.md` §5): nhà cung cấp `zalocrm`, migration 0111 (CHƯA áp), QR trong KMC. Kiểm thử mô phỏng 9/9 + cầu nối 15/15; toàn bộ 691 đạt. Chờ repo, cài VPS, duyệt production, bài thử điện thoại.

## CRM khách hàng + AI chăm sóc (15/12/2026, branch `claude/project-thread-02vxmf`)
- Thiết kế, luồng kênh, chu kỳ, quyền: `docs/crm/README.md`. Quyết định D41-12..D41-15. Migration 0080 (+ `db/rollback/0080_down.sql`).
- Đã xong (CHƯA áp 0080, chưa production): hồ sơ 360° `/crm/leads/[id]` (thông tin, tóm tắt + đề xuất, chăm sóc, Zalo, lịch sử mọi kênh, gộp trùng), danh sách `/crm/leads` (lọc, desktop + thẻ di động), bảng điều hành `/crm/care` (theo Sales, quá hạn, Facebook→Zalo, tỷ lệ phản hồi, chuyển đơn, chi phí AI/khách/đơn), engine chăm sóc `src/crm/care/*` chạy trong `salesTick`, gợi ý xin SĐT/chuyển Zalo cho Sales AI.
- Kiểm thử: `tests/crm_care.test.ts` 20/20; toàn bộ 546 đạt, 1 lỗi có sẵn (`tests/facebook.test.ts` W24, lỗi cả trên `dev` chưa sửa), 4 bỏ qua; lint, typecheck, secrets, build đạt; giao diện 1366px + 360px không tràn ngang (DB cục bộ, dữ liệu minh họa).
- Chờ CEO: duyệt áp 0080 + production; bật "AI soạn tin chăm sóc" (`care_ai`); tự gửi (`care_auto_send`) giữ TẮT tới khi Meta duyệt pages_messaging + thử xong.
- 15/12 16:53: CEO duyệt, đã áp 0080 + PR #20 lên production (dev f445e76); `care_ai` bật, `care_auto_send` tắt.
- 15/12 (giai đoạn 2, theo bản mẫu CEO): chấm điểm khách lead-v2 + hạng A/B/C (D41-16), loại khách PCCC/M&E (0081, CHƯA áp), màn hình một trang "Điều hành khách hàng" (tổng quan cơ hội, bảng theo Sales, lọc nhanh, ngăn chi tiết 4 tab, xuất CSV theo quyền). Kiểm thử: toàn bộ 561 đạt, 4 bỏ qua; typecheck, lint, secrets, build đạt; 1440px + 390px không tràn ngang (DB cục bộ, dữ liệu minh họa). Chờ CEO: duyệt áp 0081 + gộp PR.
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

## 18/12/2026 — P6 Báo giá & doanh thu (D41-25)
- Migration 0130 (+ rollback 0130_down): `org_settings.sales_quote` (ngưỡng 3%, hiệu lực 7 ngày, thông tin công ty — chỉ CEO sửa), `is_senior_manager`,
  `quote_max_discount`, `quote_guard` mới (form chung + báo giá ngoài), `expire_quotes()` (chạy trong salesTick), cột hợp đồng ở `orders`, bảng `invoices` (không xóa được, hủy = status cancelled).
- Code: `src/v41/sales_quotes.ts` (lõi), `sales_quotes_view.ts`, `quote_pdf.ts` (PDF theo mẫu, cùng báo giá → cùng tệp, đăng ký dấu vân tay cho đối chiếu Zalo),
  `src/app/actions/quotes.ts`, API `/api/sales/quotes/[id]/pdf`. Trang `/sales/quotes` (KPI tháng, tìm khách, danh sách, cài đặt CEO), `/sales/quotes/new` (form + `?ext=1` báo giá ngoài),
  `/sales/quotes/[id]` (duyệt, PDF, đã gửi, hợp đồng/từ chối), `/sales/invoices` (dán bảng kê MISA, nhập tay, gắn hợp đồng). Nút trên trang lead + menu "Báo giá & doanh thu".
- Kiểm thử: tests/sales_quotes.test.ts 11/11; toàn bộ test đạt; E2E `tests/ui/quotes_setup.ts` + `tests/ui/quotes.ts` 17/17 (DB giả lập).
- Khi lên production: cấp quyền `quote_senior` cho anh Giang (migration 0131: chỉ duyệt báo giá, không ban hành bảng giá như BoD); CEO điền tên pháp nhân, địa chỉ, MST, hotline ở tab "Cài đặt mẫu báo giá".
