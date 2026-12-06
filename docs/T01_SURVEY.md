# T01 — Khảo sát hiện trạng (06/12/2026)

Phạm vi: chỉ đọc. Không thay đổi website, tài khoản hay dữ liệu production nào.

## 1. Hạ tầng hiện có

| Hạng mục | Hiện trạng đã xác minh | Ghi chú |
|---|---|---|
| GitHub | Repo `ngoducbinh1987-wq/IHN` (BMT MES). Repo mới `kavix-MKT-center` do anh Bình tạo 06/12/2026 | Code KAVIX đặt ở repo riêng, không trộn với BMT MES |
| Supabase | Org "BMTcable's Org": `BMTcable's Project`, `BMT MES Singapore` (BMT). Đã tạo thêm `kavix-marketing-staging` (ref `efjtciauswcucbteyxaa`, Singapore) | Không dùng chung DB sản xuất BMT (đúng đặc tả) |
| Hosting web/worker | Chưa có (không có kết nối Vercel/VPS trong phiên làm việc) | BLOCKER B03 |
| AI API | Chưa có API key trên máy chủ; chưa có ngân sách được duyệt | BLOCKER B04 |
| kavix.vn | WordPress 7.1.5, PHP 8.1, theme Flatsome Child 3.20.5; kết nối WPVibe quyền admin (đọc) | Không có site staging — BLOCKER B05 |

## 2. kavix.vn (đọc qua REST API)

- 28 trang, 7 bài viết (bài gần nhất 06/11/2026). Danh mục URL lưu tại `db/seed/kavix_site_inventory.json` và nạp vào hệ thống làm "danh mục trang đã xác minh" (QA dùng để chặn URL bịa).
- Contact Form 7 có sẵn: 483 "Nhận báo giá KAVIX", 640 "Đăng ký làm đại lý", 641 "Đăng ký dự án", 86 "Form liên hệ". Trường của form 483/640 đã đọc để viết plugin webhook (`integrations/wordpress/kavix-kmc-webhook.php`).
- Form 483 ghi "Nhận báo giá trong 24 giờ" → SLA mặc định 24 giờ trong hệ thống (giả định, chờ Sales chốt).
- Hai form chưa có ô đồng ý xử lý dữ liệu cá nhân → lead vào hệ thống với `consent_state = unknown`.
- WooCommerce Store API trả 0 sản phẩm công khai.
- Plugin: Rank Math **và** Yoast SEO cùng bật; LiteSpeed Cache; Wordfence; WP Mail SMTP; All-in-One WP Migration (có thể dùng sao lưu trước khi đổi production).

## 3. Integration matrix

| Kết nối | Trạng thái | Chế độ hiện tại trong hệ thống | Cần gì để bật |
|---|---|---|---|
| PostgreSQL/Supabase | **Hoạt động** (staging, migrations + seed + RLS test) | — | DATABASE_URL (pooler) đặt ở hosting |
| AI Anthropic/OpenAI | Code xong, kiểm thử với API giả lập | Luật (không gọi model) | API key + giá model + CEO duyệt hạn mức |
| WordPress kavix.vn | Đọc (qua WPVibe) | Xuất HTML/Markdown thủ công | Site staging + Application Password quyền tối thiểu |
| Form website → CRM | Endpoint webhook ký HMAC chạy thật (test HTTP) | Chưa nối | Duyệt cài plugin lên kavix.vn (staging trước) + secret |
| Google Search Console / GA4 | Nhập CSV hoạt động | Chưa kết nối | Quyền đọc property / file CSV xuất từ GSC/GA4 |
| CRM Sales | CRM tối thiểu trong hệ thống | Đang dùng | Xác định CRM đang dùng (I07) nếu cần đồng bộ |
| Email nội bộ | Dry-run (thông báo trong app) | — | Chọn nhà cung cấp + danh sách người nhận |
| Facebook/Zalo/TikTok/YouTube | Chưa làm (P1) | Tắt | Tài khoản chính chủ + quyền API |
| Google/Meta Ads | Chưa làm (P2) | Tắt, ngân sách 0 | Tài khoản + tracking + CEO duyệt cap |
| Nguồn doanh nghiệp | Nhập CSV / website doanh nghiệp | — | Danh sách nguồn hợp lệ (I09) + kiểm tra điều khoản |

## 4. Risk register

| ID | Rủi ro | Mức | Biện pháp đã làm | Việc còn lại |
|---|---|---|---|---|
| R1 | Nội dung nêu tiêu chuẩn/chứng nhận chưa có biên bản (PH60, IEC 60331, EN 50200) | Cao | QA chặn mọi tiêu chuẩn không có claim đã duyệt; A04 không viết chủ đề kỹ thuật khi chưa có claim | Kỹ thuật/QC nhập biên bản (I01) |
| R2 | Agent đăng/gửi/chi tiền ngoài ý muốn | Cao | Không có công cụ ghi ngoài trực tiếp; outbox + approval đúng hash + kill switch; production WP khóa 2 lớp | — |
| R3 | Chi phí AI vượt kiểm soát | Trung bình | Giữ chỗ ngân sách nguyên tử, chặn khi thiếu cap/giá/chi phí không rõ | CEO chốt hạn mức |
| R4 | Rò dữ liệu giữa tenant/khách | Trung bình | RLS FORCE trên 39 bảng, schema `kmc` không lộ qua PostgREST, test trên Supabase | Dùng login role riêng cho app (Runbook §2) |
| R5 | Lead trùng / gửi trùng khi webhook retry | Trung bình | Idempotency theo event_id + dedupe theo SĐT/email 30 ngày | — |
| R6 | Thu thập dữ liệu trái điều khoản | Trung bình | Chỉ nhập có URL nguồn, robots.txt, rate limit, không dữ liệu cá nhân | Kiểm tra điều khoản từng danh bạ |
| R7 | Trùng plugin SEO (Rank Math + Yoast) gây trùng meta/sitemap | Thấp–TB | Ghi MANUAL REVIEW | Anh quyết (mục 5) |
| R8 | Form không có ô đồng ý dữ liệu | Trung bình | Lead lưu consent "chưa rõ"; hệ thống không tự gửi khách | Thêm ô [acceptance] vào form |

## 5. MANUAL REVIEW (không tự sửa production)

1. **Rank Math + Yoast cùng bật** — A: giữ Rank Math, tắt Yoast sau khi sao lưu và kiểm tra sitemap/meta 10 trang chính (khuyến nghị); B: giữ nguyên, chỉ tắt module sitemap của một plugin.
2. **Form chưa có ô đồng ý xử lý dữ liệu** — A: thêm `[acceptance acceptance-consent]` vào form 483/640/641 (khuyến nghị); B: giữ nguyên, Sales xin đồng ý khi gọi điện lần đầu.
3. **Cài plugin webhook** — A: dựng staging (All-in-One WP Migration clone) rồi cài thử (khuyến nghị); B: cài thẳng production sau khi sao lưu (cần anh duyệt).
