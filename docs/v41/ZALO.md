# Zalo cá nhân cho Sales (CEO giao 13/12/2026)

## 1. Kiểm chứng trước khi chọn công nghệ (13/12/2026)
| Loại | API chính thức của Zalo | Phù hợp yêu cầu "sales chat 1-1 trên số của mình" |
|---|---|---|
| Zalo OA | Có (OAuth, webhook) | Không: khách chat với OA công ty |
| Zalo Bot | Có | Không |
| Zalo cá nhân | **Không có** | Chỉ qua nhà cung cấp dùng phiên Zalo Web (không chính thức, có rủi ro khóa nick) |

- Trong repo trước đây: chỉ có chữ `zalo` trong danh sách kênh (0001, 0044), không có bộ kết nối nào.
- NextX: chỉ công bố "thu thập dữ liệu từ Zalo" và "Open API", không có tài liệu cơ chế/API Zalo cá nhân → chỉ dùng làm mẫu trải nghiệm.
- zca-js / ZaloCRM mã nguồn mở: giả lập Zalo Web, tự ghi "có thể bị khóa tài khoản". KMC KHÔNG dùng (không tự tạo QR, không giữ phiên).
- **ZaChat** (CÔNG TY TNHH DRUNK CODE) — tài liệu https://zachat.vn/docs/tich-hop-crm:
  - Liên kết: quét QR **trong ứng dụng ZaChat**; API không cấp QR → KMC không hiển thị QR.
  - Webhook `message.received` / `message.sent` (tin gửi từ điện thoại có `source = null`), ảnh/tệp có `media.url` (link có hạn → KMC tải ngay).
  - Chữ ký HMAC-SHA256 `timestamp.raw_body`, lệch ≤5 phút; giao ít nhất một lần → chống trùng theo mã.
  - Lấy bù: `GET /accounts/{id}/threads` (sync_cursor), `GET …/messages?before=`; tin 1-1 cũ hơn lúc kết nối KHÔNG lấy được.
  - Mất kết nối/thu hồi: `account.status_changed` (authorization_revoked, kicked, duplicate_login, restore_failed).
  - `GET /accounts` không trả số điện thoại → xác minh bằng `POST /accounts/{id}/lookup-phone` (khung trả về chưa có ví dụ trong tài liệu — kiểm khi có tài khoản thật; tra không được → quản trị viên xác minh thủ công, ghi rõ).
  - API chỉ có ở dùng thử 7 ngày hoặc gói Doanh nghiệp (giá chưa xác định).
- CEO chọn 13/12/2026 23:32: **thử ZaChat 7 ngày với 2 nick công việc**.

## 2. Thiết kế (tái dùng Sales Inbox 4.1, không CRM/agent mới)
- Migration `0055_zalo_personal.sql` (+ `db/rollback/0055_down.sql`): `zalo_accounts`, `zalo_gaps`, `sales_message_files`, `sales_file_blobs`, `quote_files`, view `v_zalo_waiting`; cột mới trên `sales_conversations` (zalo_account_id, work_scope, insights), `sales_messages` (zalo_account_id, lead_id, msg_type), `quotes.customer_responded_at`.
- Mỗi nick × cuộc chat = một hội thoại (`external_thread_id = <mã kết nối>:<mã chat>`), `mode = human`. Hai Sales cùng khách → hai hội thoại, gắn cùng lead. Không gộp theo tên hiển thị.
- DB chặn KMC gửi tin Zalo (`ZALO_SYNC_ONLY`); `approveQuote` không tạo tin gửi cho kênh Zalo.
- Kết nối: quản trị viên chọn nhân viên + số → lượt chờ 10 phút → Sales quét QR trong ZaChat → KMC tra số bằng chính nick vừa liên kết → uid khớp mới gán. Lệch → `mismatch`, không lưu dữ liệu nick đó. DB ghi nhật ký liên kết/bàn giao/thu hồi; chỉ CEO/Quản trị xác minh thủ công, bàn giao.
- Gián đoạn: `disconnected` → mở `zalo_gaps`; nối lại → `pending_reconcile`; chỉ `reconciled` sau khi lấy bù thành công. Bảng trưởng phòng gắn nhãn "Kênh gián đoạn chưa đối soát — chưa kết luận Sales chậm".
- Tệp: tải về, SHA-256, lưu trong DB (≤10 MB/tệp, trùng nội dung lưu 1 bản). Tải xuống `/api/sales/files/:id` chỉ khi xem được hội thoại, có nhật ký.
- Báo giá: Sales/CEO lưu PDF bản đã duyệt (DB chỉ nhận khi báo giá đã duyệt, chỉ người thật). PDF Sales gửi: trùng vân tay → "Đúng bản báo giá đã duyệt" + báo giá "Đã gửi"; chỉ trùng mã trong tên → "Chưa xác minh phiên bản"; trùng mã nhưng nội dung khác bản đã đăng ký → "KHÁC bản đã duyệt". Khách nhắn sau khi gửi → "Khách đã phản hồi".
- Phân tích (0 đ AI, code): chỉ phần mới ghi nhận; nhu cầu cáp, quy cách, khối lượng, hạn giao, vướng mắc, cảnh báo Sales tự gõ giá; mỗi mục có liên kết tin gốc; thiếu → "Chưa đủ thông tin". Phân tích bằng LLM chưa bật (sẽ tốn phí, cần CEO duyệt).
- Phân quyền: CEO/Quản trị/Trưởng phòng (`users.is_sales_lead`) xem mọi cuộc chat Zalo; Sales chỉ xem nick mình. Sales tự loại cuộc chat không phải công việc (ngừng lưu). Nhóm chat: ngoài phạm vi giai đoạn 1.
- Giao diện: `/sales/zalo` (quản lý nick), `/sales` (khối Zalo cho trưởng phòng + chi tiết hội thoại), trang lead (mọi cuộc chat, báo giá + trạng thái, lưu PDF bản duyệt, chọn đúng cơ hội).

## 3. Kiểm thử
- `npx vitest run tests/zalo_personal.test.ts`: 15 tình huống, **dữ liệu mô phỏng** theo khung tài liệu ZaChat (bài thử chính V1/V2, giao trùng, hai sales cùng khách, quét nhầm, hết hạn QR, gián đoạn + lấy bù lỗi/thành công, thu hồi, bàn giao, phân quyền, nhóm/không phải công việc, cảnh báo giá).
- Toàn bộ: 427/427 test, lint, typecheck, secrets:scan, `next build` đạt (13/12/2026).

## 4. Điều kiện còn thiếu để chạy thật
1. CEO đăng ký dùng thử ZaChat, thêm 2 nick công việc (QR trong ZaChat).
2. Đặt `ZALO_PROVIDER=zachat`, `ZACHAT_API_KEY`, `ZACHAT_WEBHOOK_SECRET` trên Vercel; tạo webhook trỏ `https://<miền KMC>/api/webhooks/zalo`.
3. CEO duyệt áp migration 0055 + đưa code lên production.
4. Tạo tài khoản KMC cho 2 Sales (hiện production chỉ có CEO).
5. Chạy bài thử từ điện thoại (mục 5 yêu cầu CEO). Chỉ đánh dấu hoàn tất khi đạt.

## 5. Cầu nối tự host thay ZaChat (16/12/2026, D41-17)
- CEO chọn bản fork ZaloCRM (MIT) chạy trên VPS Kavix, repo riêng tư `kavix-zalo-bridge` (tài liệu sửa đổi: `KAVIX-BRIDGE.md` trong repo đó).
- KMC: nhà cung cấp `zalocrm` (`src/v41/zalo/zalocrm.ts`), migration `0111_zalo_bridge` (+ `db/rollback/0111_down.sql`): thêm giá trị provider, mã lượt quét `link_session_id`, trạng thái quét `link_state`.
- Luồng kết nối: quản trị viên bấm "Kết nối Zalo" → KMC xin QR từ cầu nối cho đúng số được cấp → QR hiện ngay trên `/sales/zalo` (trang tự cập nhật 4 giây, không lưu ảnh QR) → Sales quét bằng Zalo trên điện thoại công việc → cầu nối tra số bằng chính nick vừa quét; KMC tra lại lần nữa → khớp mới gán. Sai nick → hủy phiên bên cầu nối, không lưu dữ liệu nick đó. QR đổi tối đa 5 lượt (~8 phút).
- Thu hồi trong KMC → gọi cầu nối hủy phiên Zalo. Webhook ký HMAC `ts.body` (`X-Bridge-Signature`), cầu nối gửi lại tới khi KMC nhận (outbox). Tệp tải qua cầu nối bằng khóa, chỉ đường dẫn `/api/bridge/files/…`.
- Biến môi trường KMC: `ZALO_PROVIDER=zalocrm`, `ZALOCRM_URL`, `ZALOCRM_API_KEY`, `ZALOCRM_WEBHOOK_SECRET`.
- Kiểm thử mô phỏng: `tests/zalo_bridge.test.ts` 9/9 (bộ kết nối thật + cầu nối giả); repo cầu nối `npm test` 15/15 (Postgres thật + zca-js giả). Toàn bộ KMC 691 test đạt.
- Còn thiếu để chạy thật: repo GitHub, cài Docker + cầu nối trên VPS (CEO chạy lệnh), tên miền HTTPS cho cầu nối, biến môi trường Vercel, CEO duyệt áp 0111 + production, tài khoản 2 Sales, bài thử từ điện thoại.
