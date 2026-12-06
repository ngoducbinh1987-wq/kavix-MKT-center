# BLOCKERS — việc chưa chạy thật vì thiếu quyền/đầu vào (06/12/2026)

Mỗi mục: thiếu gì → ảnh hưởng → người cần cung cấp → cách hệ thống xử lý trong lúc chờ.

| ID | Thiếu | Ảnh hưởng | Ai cung cấp | Trong lúc chờ |
|---|---|---|---|---|
| B01 | Datasheet, biên bản thử nghiệm, chứng nhận theo SKU (I01) | Không viết được nội dung kỹ thuật PH60/F120/HOMESAFE | Kỹ thuật/QC | A04 trả "blocked"; QA chặn mọi tiêu chuẩn chưa có claim |
| B02 | Danh mục SKU, bảng giá duyệt, chính sách đại lý (I02) | Sales tự báo giá; Agent không nêu giá | Sales/CEO | Lead chuyển Sales, không tự báo giá |
| B03 | Hosting cho web + worker (Vercel/VPS/container) | Chưa có link dùng thử; lịch 07:00 chưa tự chạy | IT/anh Bình | Chạy và kiểm thử trên môi trường của tôi; hướng dẫn deploy trong RUNBOOK |
| B04 | API key AI + giá model + hạn mức ngân sách AI (I08) | Agent chạy chế độ luật, không viết bài bằng AI | CEO/IT | Gateway chặn gọi thật (fail closed) |
| B05 | Site WordPress staging + Application Password (I05) | Chưa tạo bản nháp trên WordPress | IT/Marketing | Xuất HTML/Markdown; adapter đã test với WordPress giả lập |
| B06 | Duyệt cài plugin webhook lên kavix.vn | Form báo giá/đại lý chưa tự vào CRM | CEO/Admin website | Sales nhập lead tay; endpoint đã chạy thật |
| B07 | Quyền đọc GSC/GA4 (I06) | KPI traffic/SEO = N/A | Marketing/IT | Nhập CSV xuất từ GSC/GA4 |
| B08 | Danh sách Sales, tỉnh phụ trách, SLA, quy tắc chuyển lead (I07) | Phân công lead dùng giả định | Sales | Tạo tài khoản Sales + tỉnh ở Cài đặt → Người dùng |
| B09 | Tỉnh mục tiêu (chấm điểm khu vực) | Điểm khu vực tối đa 5/25 → ít hạng A | CEO/Sales | Nhập ở Cài đặt → Quy tắc kinh doanh |
| B10 | Nguồn doanh nghiệp hợp lệ + kiểm tra điều khoản (I09) | Chưa có lô 100 hồ sơ thật để nghiệm thu U22 | Sales | Cơ chế đã test với dữ liệu kiểm thử |
| B11 | Nhà cung cấp email + danh sách người nhận | Báo cáo 07:00 chỉ hiện trên dashboard | IT | Thông báo trong app |
| B12 | Dữ liệu đơn hàng/lợi nhuận gộp (I12) | Doanh thu, đại lý có đơn = N/A | Sales/Kế toán | Sales xác nhận đơn ngay trong lead |
| B13 | Social/Ads (I10, I11) — P1/P2 | A05, A06, A08, A09 chưa bật | Marketing/CEO | Agent tắt; không đăng, không chi tiền |
| B14 | Logo, guideline, ảnh thật nhà máy (I03) | A05 chưa có asset | Marketing | — |

Không bịa token, tài khoản, doanh số hay API ở bất kỳ chỗ nào.

## Cập nhật 06/12/2026 (đợt 2–3)
- **TLS tới Supabase chưa kiểm chứng CA**: kết nối được mã hóa nhưng chưa xác minh chứng chỉ máy chủ. Khắc phục: tải "SSL certificate" ở Supabase → Database Settings, đặt vào biến `DB_SSL_CA` trên Vercel (code đã hỗ trợ).
- **Benchmark model thật**: chưa chạy vì chưa có API key và giá model đã xác minh. Đã có bộ đo + kết quả mô phỏng (không dùng để chọn model).
- **Tài khoản GĐKD Nguyễn Trường Giang**: cần email để tạo tài khoản Sales lead.
- **Claim kỹ thuật**: CEO xác nhận đủ chứng từ; cần file biên bản/chứng nhận theo từng mã sản phẩm để nhập claim (không tự điền số hiệu).

## Cập nhật 06/12/2026 (đợt 4 — nguồn dữ liệu)
- B06: plugin webhook ĐÃ cài + bật trên kavix.vn. Còn: dán `WEBHOOK_SECRET_WEBSITE_FORM` vào Cài đặt → KAVIX Webhook.
- B07: GA4 (567496961) + Search Console (https://kavix.vn/) ĐÃ tạo, gắn thẻ, xác minh, cấp quyền đọc cho `kmc-reader@…`. Còn: tạo khóa JSON → `GOOGLE_SA_JSON` trên Vercel.
- B05: CEO chọn tạo nháp thẳng trên kavix.vn (chỉ nháp). Còn: user Contributor + Application Password → Vercel.
- B11: CEO chọn Zoho Mail. Còn: mật khẩu ứng dụng Zoho → `SMTP_PASS` (+ `SMTP_USER`) trên Vercel.
- B12: CEO chọn Sales xác nhận đơn trong lead.
- B04: ngân sách đã duyệt; còn `ANTHROPIC_API_KEY`.

## Cập nhật 07/12/2026 (A11, A01 tự chủ)
- **Đăng bài live lên kavix.vn**: A01 đã tự duyệt; bài hiện vào kavix.vn dạng NHÁP vì tài khoản WordPress đang là Contributor và `WP_ALLOW_PRODUCTION` chưa bật. Để đăng live: tạo Application Password cho tài khoản quyền Author/Editor, dán vào Vercel (`WP_PRODUCTION_USER`, `WP_PRODUCTION_APP_PASSWORD`), đặt `WP_ALLOW_PRODUCTION=yes`.
- **MES chỉ-đọc**: A11 đang dùng bản chép MES 06/12/2026 (20 mã F120 + 26 vật liệu). Muốn tự cập nhật hằng ngày cần duyệt `docs/MES_READONLY.md` (view + tài khoản chỉ-đọc trên MES).
- **Dữ liệu MES cần Kỹ thuật BMT xem**: (1) spec KAVIX F120 ghi vỏ RAL 2004 (cam) trong khi danh mục vật liệu ghi LSZH-O RAL 2004 dùng cho HEIZKA, LSZH-G RAL 6037 dùng cho KAVIX; (2) mọi spec F120 đã phát hành còn ghi chú "Cần pilot và duyệt BOM" hoặc "Rdc tính vượt tham chiếu"; (3) vật liệu CU-020/CU-025 tên ghi Ø0,20/Ø0,25 nhưng spec mua ghi Ø0,24.

## Cập nhật 07/12/2026 00:15 — bật đăng live
- CEO đồng ý cho tự động đăng bài: `kmc-ai` nâng lên Author, `WP_ALLOW_PRODUCTION=yes` trên Vercel.
- A01 đăng live khi bài qua đủ luật + AI kiểm duyệt đúng phiên bản (CEO 07/12/2026 00:05: "A01 được quyền duyệt và đăng bài"). Góp ý của A10: A04 chỉnh một lượt rồi đăng. Bài khung, thiếu AI kiểm duyệt, hoặc bài CEO từng từ chối → không tự đăng. Code: `src/core/publish.ts`.
- Bản nháp có sẵn cùng slug được đăng tại chỗ (không tạo bài thứ hai).

## Cập nhật 07/12/2026 — menu Tin tức, MES, màu vỏ F120
- kavix.vn: thêm mục chính **Tin tức** ở header (trước Liên hệ) với 2 mục con **Tin chuyên ngành** (`/category/tin-tuc/tin-chuyen-nganh/`) và **Tin nội bộ Kavix** (`/category/tin-tuc/tin-noi-bo-kavix/`). Sao lưu menu trước khi sửa: `docs/evidence/kavix-menu-backup-2026-12-07.json`. 6 bài cũ trong Tin tức được gắn thêm Tin chuyên ngành (giữ nguyên Tin tức). Bài hệ thống tự vào Tin chuyên ngành; tin nội bộ (`content_type = internal_news`) vào Tin nội bộ Kavix.
- Tin nội bộ chỉ viết đúng sự kiện CEO cung cấp (tiêu đề trong ngoặc kép + thời gian, địa điểm, con số). Chuyên mục đang trống: cần tin đầu tiên.
- Công tắc đăng thật: `org_settings.wp_publish_live.enabled` (CEO bật 07/12/2026) hoặc `WP_ALLOW_PRODUCTION=yes`; tắt khẩn cấp: `WP_ALLOW_PRODUCTION=off` hoặc kill switch `channel:wordpress`. Tài khoản `kmc-ai` = Author (đăng được bài của mình, không sửa bài người khác).
- MES chỉ-đọc: PR MES #4 chờ gộp/áp (xem `docs/MES_READONLY.md`).
- Màu vỏ F120: MES đã có quy tắc KAVIX F120 = RAL 2004 (20/20 mã đúng). Lệch chỉ ở câu mô tả spec mua LSZH-O/LSZH-G, PR #4 sửa. Ghi chú kỹ thuật "CEO chốt: toàn dòng F120 KAVIX vỏ RAL 2004" đã lưu cho A11.
- IEC 60331: CEO ghi "đã test lại LAB của BMT" — thử nội bộ, chưa dùng ra ngoài cho đến khi có biên bản thử nhập thành claim.
