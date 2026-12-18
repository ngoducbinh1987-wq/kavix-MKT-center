# SEO kavix.vn — A01 quản trị web (18/12/2026)

Branch `claude/project-thread-16mw4m`. Migration 0120. Code `src/web/*`, công cụ A01 trong `src/v32/tools.ts`, plugin `integrations/wordpress/kavix-kmc-webhook.php` 0.6.0.

## 1. Vì sao làm
- 16/12 22:36 CEO giao A01 cải thiện website. A01 không có công cụ quét/sửa web. Nó giao cho vai trò "quản trị web" (`giao_nguoi`), nhưng không ai giữ vai trò này, nên thông báo quay về chính CEO. Báo cáo 17/12 lại ghi "đề xuất chưa được duyệt" dù không có phiếu duyệt nào; câu này do code tự sinh (`ceo-assignments.ts`).
- 18/12 CEO chọn phương án 1 (sửa nền + bản đồ từ khóa). CEO cấp quyền A01 mức **"Biên tập viên + SEO"** (thẻ quyết định 18/12 08:07).

## 2. Quyền (đúng thẻ CEO chọn)
| Việc | A01 | Kiểm soát |
|---|---|---|
| Xem toàn site, chấm điểm SEO (code, 0 đồng) | tự làm | — |
| Sửa tiêu đề/mô tả SEO, từ khóa chính (Rank Math) | tự làm | sổ `kmc.web_changes` lưu giá trị cũ; tối đa `auto_per_day` lần/ngày (mặc định 15) |
| Sửa 1 đoạn nội dung trang/bài | tự làm | đoạn cũ phải xuất hiện đúng 1 lần; cấm script/iframe/form/style/on*=; qua kiểm claim (`checkClaims`, chỉ claim đã duyệt) |
| 301 (gộp trang, đổi URL) | xin duyệt | phiếu `seo_change` cho CEO/admin; chỉ áp khi duyệt; chỉ trong kavix.vn, không chuyển trang chủ, không tạo chuỗi |
| Hoàn tác mọi thay đổi | tự làm | `hoan_tac_web`; nội dung bị người khác sửa sau đó → chỉ đảo đúng đoạn đã thay, không ghi đè |
| Cài plugin, sửa giao diện, người dùng, xóa trang | **cấm** | WordPress user `kmc-ai` = Editor (không có quyền này) |

Tài khoản WordPress `kmc-ai` (ID 8) đã nâng từ Author lên **Editor** ngày 18/12 qua WPVibe (CEO duyệt). Muốn hạ lại quyền: `wp user set-role kmc-ai author`.

## 3. Công cụ A01 (W10 + MCP Paperclip)
`xem_website_chi_tiet`, `ban_do_tu_khoa` (xem/cap_nhat, lưu `org_settings.seo_keyword_map`; 1 từ khóa chỉ 1 URL), `sua_seo_trang`, `sua_noi_dung_trang`, `de_xuat_chuyen_huong`, `hoan_tac_web`.
- `giao_nguoi(vai_tro=quan_tri_web)` bị từ chối, kèm hướng dẫn dùng công cụ trên hoặc `xin_ceo_quyet`.
- `giao_viec(W03, keyword)` bị từ chối nếu từ khóa/chủ đề đã có trang trong bản đồ hoặc đã có bài (chống tự tranh hạng).
- SOP-09: thêm quyền và công cụ web; việc tuần dùng công cụ mới.
- GSC: mỗi lần đồng bộ lưu top 200 truy vấn vào `metrics_daily` (channel `gsc_query`), có lịch sử thứ hạng theo tuần.
- MCP VPS lấy danh mục công cụ từ `/api/v4/a01/tools`, nên không cần cài lại; nếu A01 chưa thấy công cụ mới thì khởi động lại phiên.

## 4. Cài đặt (cần CEO duyệt production)
1. Sao lưu kavix.vn (All-in-One WP Migration → Xuất).
2. Cài plugin 0.6.0: `https://kavix-mkt-center.vercel.app/downloads/kavix-kmc-webhook-0.6.0.zip` (đè 0.5.0, giữ cài đặt cũ).
3. Áp migration `db/migrations/0120_web_admin.sql` (bảng `web_changes`, cờ `web_admin` mode on, 15 lần/ngày).
4. Kiểm tra: `GET https://kavix.vn/wp-json/kmc/v1/site` bằng tài khoản kmc-ai phải trả JSON. A01 chạy `xem_website_chi_tiet` phải ra điểm.
5. Đo chuyển đổi (0.6.1, 18/12): plugin gọi thẳng `gtag('event','generate_lead')` (gửi form 483/640/641/86 thành công) và `gtag('event','contact',{method:phone|zalo})`. Google tag trong GTM xử lý được lệnh gtag (đã thử trên trang thật). GA4 → Quản trị → Sự kiện quan trọng: `generate_lead`, `contact`. Không cần sửa GTM. Tài khoản Google trên Chrome của CEO chưa có quyền vào GTM-M5BVGFMQ.
6. (Chỉ khi có quyền GTM) GTM `GTM-M5BVGFMQ`, KHÔNG thêm thẻ GA4 cho cùng sự kiện (sẽ đếm trùng):
   - Trigger Custom Event `kavix_lead` → thẻ sự kiện GA4 `generate_lead`, đánh dấu Key event.
   - Trigger `kavix_contact` → thẻ `contact` (tham số `kavix_channel` = phone/zalo).
   - Nhập chuyển đổi GA4 vào Google Ads.

## 5. Tắt / rollback
- Tắt nhanh có 3 cách:
  - `org_settings.web_admin.mode = "off"`: A01 chỉ còn đọc.
  - Kill switch `channel:wordpress` hoặc `all`.
  - `wp user set-role kmc-ai author`.
- Hoàn tác từng thay đổi: `hoan_tac_web` hoặc đọc cột `before` trong `kmc.web_changes`.
- Gỡ 301: `DELETE /wp-json/kmc/v1/redirects/{id}`, hoặc tắt plugin (mọi 301 của plugin ngừng ngay).
- Gỡ schema Product F120: `wp post meta delete 1571 rank_math_schema_Product`.
- DB: `db/rollback/0120_down.sql` (xóa sổ, nên xuất bảng trước). Plugin: cài lại 0.5.0.

## 6. Bản đồ từ khóa (Google Keyword Planner, tài khoản KAVIX, VN, tiếng Việt, 12/2025–11/2026, lượt/tháng TB)
| Từ khóa | Lượt | Ý định | Trang đích đề xuất |
|---|---|---|---|
| cáp chống cháy | 320 | sản phẩm | /cap-chong-chay/ (841) |
| cáp chống cháy chống nhiễu | 320 | mua | /cap-tin-hieu-kavix-f120/ (1571) |
| dây điện chống cháy | 260 | sản phẩm | chưa có trang phù hợp (KAVIX chỉ làm cáp tín hiệu → cân nhắc không nhắm) |
| dây tín hiệu báo cháy | 90 | mua | F120 (1571) hoặc trang quy cách mới |
| cáp chống cháy cadisun / cadivi | 70 / 70 | thương hiệu đối thủ | không nhắm trực tiếp |
| cáp điện chống cháy, dây chống cháy chống nhiễu | 50 / 50 | sản phẩm | /cap-chong-chay/, F120 |
| cáp báo cháy | 40 | mua | F120 (GSC đang vị trí 22) |
| cáp tín hiệu chống cháy, cáp tín hiệu báo cháy | 30 / 30 | mua | F120 |
| cáp chống cháy 2x1 5, cxv fr 2x1 5 | 30 / 30 | quy cách | trang quy cách (cần thông số đã xác minh) |
| tiêu chuẩn cáp chống cháy, ký hiệu cáp chống cháy | 30 / 30 | kiến thức | /iec-60331-va-iec-60332-.../ (742) |
| dây tín hiệu báo cháy 2x1.0 / 2x0.75 mm2 | 20 / 20 | quy cách | trang quy cách |
| giá / báo giá cáp chống cháy | 10 / 10 | mua | F120 (giá theo `pricing`, không bịa) |
| cáp chống cháy là gì | không có số liệu KP; GSC vị trí 27 | kiến thức | /cap-chong-chay-la-gi/ (605) |

Kết luận: thị trường tìm kiếm nhỏ (vài trăm lượt/tháng). Muốn ra lead thì phải nhắm đúng ý định mua cho F120, không nên chạy theo số lượng bài viết.

## 7. Danh sách sửa đầu tiên (trình CEO 18/12, chưa làm)
Số liệu đọc trực tiếp từ DB WordPress ngày 18/12. Mỗi mục: sao lưu giá trị cũ → sửa → kiểm lại trên site. Không xóa trang nào; trang thừa chỉ chuyển 301.

**Gộp trang trùng (301):**
1. /ve-chung-toi/ (302, không nằm trong menu) → /gioi-thieu-kavix/ (1425, trong menu).
2. /trang-chu/ (41, không phải trang chủ, không nằm trong menu) → / (trang chủ thật là 929).
3. /he-thong-cap-dong/ (818, trống) → /he-thong-cap-dong-2/ (826).
4. /san-pham/ (10, trống) → /cap-tin-hieu-kavix-f120/.
5. /cap-chong-chay-la-gi-phan-biet-iec-60331-60332/ (2000, bài KMC 34 KB): bài này trùng ý với cả 605 và 742. Trước khi 301 về 742, đưa phần riêng (bảng phân biệt) vào bài 742.

**Sửa SEO (Rank Math):**
6. F120 (1571): từ khóa chính "cáp chống cháy chống nhiễu" (320 lượt), phụ "cáp tín hiệu chống cháy", "dây tín hiệu báo cháy", "cáp báo cháy". Tiêu đề và mô tả viết lại theo đó.
7. /cap-chong-chay/ (841): từ khóa chính "cáp chống cháy" (320 lượt). Thêm link nổi bật sang F120.
8. /cap-chong-chay-la-gi/ (605): đổi từ khóa chính từ "cáp chống cháy" sang "cáp chống cháy là gì" để hết tranh với 841.
9. Bài 742: từ khóa chính "tiêu chuẩn cáp chống cháy". Các bài KMC đăng 06–16/12 thêm từ khóa chính theo bản đồ.
10. Schema Product cho F120: chỉ tên, thương hiệu KAVIX, nhà sản xuất, ảnh, mô tả. Không ghi giá, không ghi đánh giá, vì chưa có số liệu đã duyệt.

**Đo chuyển đổi:**
11. Plugin 0.6.0 đẩy sự kiện `kavix_lead`/`kavix_contact`, sau đó cài GTM như mục 4.5.

**Cần CEO quyết:**
12. /bao-gia-cap-tin-hieu-chong-chay/ (1950) đang để noindex. Nếu là trang chỉ dành cho quảng cáo thì giữ noindex (tránh trùng F120). Nếu muốn lên Google thì bỏ noindex và đổi nội dung cho khác F120.
13. Trang lạc chủ đề (/he-thong-cap-quang/, /tu-thiet-bi-ha-tang/): giữ nguyên.

### Đã làm 18/12 (CEO duyệt 08:31; mục 5 đổi theo CEO chọn 09:37)
- 301: /ve-chung-toi/→/gioi-thieu-kavix/, /trang-chu/→/, /he-thong-cap-dong/→/he-thong-cap-dong-2/, /san-pham/ (trang shop, 0 sản phẩm)→F120, /cap-chong-chay-la-gi/ (605)→bài 2000 (bài 2000 đầy đủ nhất nên giữ làm bài chính; 742 giữ cho "tiêu chuẩn").
- 4 link nội bộ tới 605 đổi sang 2000. SEO meta + schema Product F120. Từ khóa chính 841, 742, 2000, 6 bài KMC. Tất cả ghi trong `kmc.web_changes` (actor `claude:thread-seo-kavix`).
- Còn: ẩn 5 URL đã 301 khỏi sitemap Rank Math.

### Chạy lại SOP-09 18/12 chiều (KAV-228, sau PR 73 + plugin 0.6.2)
- A01: lỗi 57→51, tự sửa 4 trang; hết 15 lần sửa/ngày. Lịch SOP-09 đã bật (9:00 thứ Ba).
- Điểm cũ = 100 − tổng lỗi toàn site → về 0 khi có ~10 lỗi cao, sửa bao nhiêu vẫn 0. Đổi: điểm = trung bình từng URL (100 − 10 × trọng số lỗi URL đó, sàn 0).
- /tin-tuc/ là trang danh sách bài → không chấm "trang trống".
- Trang 826 /he-thong-cap-dong-2/ bị đếm 0 chữ vì thẻ HTML hỏng `<p class="kavix-cert-` (không đóng ngoặc kép) nuốt hết chữ khi bỏ thẻ. Đã sửa trên site (web_changes 2d8bcfbf), chữ không đổi.

### Ảnh cho bài website (CEO 18/12 18:03: bài nào cũng phải có ảnh đại diện + ảnh minh họa)
- Rà 15 bài: 2000, 2001, 2022, 742 thiếu ảnh đại diện; 2000, 2001, 2022, 1938 không có ảnh trong bài. Đã gắn bằng ảnh THẬT có sẵn trong thư viện kavix.vn (ghi web_changes, chú thích = mô tả ảnh). 743 đổi ảnh đại diện sang ảnh của chính bài (trước dùng chung ảnh với 742).
- Nguyên nhân: ảnh đại diện chỉ lấy từ Creative Studio; Studio tắt (2000, 2001) hoặc A14 loại ảnh (2022, 58/100) thì bài không có ảnh. W03 cũng không chèn ảnh nào vào bài.
- Sửa (`src/web/images.ts`, outbox): sau khi bài đã lưu, nếu bài chưa có ảnh thì chèn ≤ 2 ảnh thật hợp chủ đề từ thư viện (chọn bằng code, 0 đ). Nếu Studio không cho ảnh thì lấy ảnh hợp nhất làm ảnh đại diện. Không ghi đè ảnh người chọn. Lỗi chỉ ghi nhật ký `wordpress.featured_image`, không chặn bài.
- Điều kiện ảnh: có mô tả ≥ 15 ký tự, rộng ≥ 700 px, không phải icon/logo/banner, không thuộc riêng bài khác.
