# V4.3 Creative Studio — Quyết định

| # | Quyết định | Lý do | Trạng thái |
|---|---|---|---|
| D43-01 | Chỉ 2 nhân sự AI: A13 Designer (Claude), A14 Art Director (OpenAI). Không thêm agent khác | Theo Master Prompt V4.3; kiểm soát chéo khác nhà cung cấp | Chốt theo yêu cầu CEO |
| D43-02 | Ảnh dựng bằng template + sharp (0 đ); AI ảnh chỉ làm NỀN | Không bịa sản phẩm; chi phí 0 khi chưa duyệt ngân sách | Đề xuất — chờ CEO xác nhận khi duyệt PR |
| D43-03 | PRODUCT LOCK: sản phẩm là ảnh thật ghép bằng code, đối chiếu điểm ảnh sau dựng (lệch ≤ 2,5/255, che ≤ 0,5%) | Không để AI vẽ lại kết cấu/màu lõi cáp | Đề xuất |
| D43-04 | Quyết định duyệt do code từ điểm GPT (≥ 90 / 80–89 / < 80, hard fail), không để GPT tự quyết; duyệt gắn SHA-256 | Tái lập được, chống sửa ảnh sau khi duyệt | Đề xuất |
| D43-05 | Tối đa 2 vòng sửa tự động (trần cứng trong code) | Không vòng lặp AI vô hạn | Theo yêu cầu |
| D43-06 | Dùng lại `media_assets` (thêm cột) thay vì bảng thư viện mới | Không trùng module; video + ảnh chung một thư viện | Đề xuất |
| D43-07 | Không thêm quyền RBAC: content.edit (tạo/sửa), knowledge.approve (duyệt ảnh tham chiếu SP), budget.set (cờ trả phí, nhà cung cấp, brand), agent.config (cờ thường) | Không đổi RBAC | Theo yêu cầu |
| D43-08 | Lưu ảnh: Supabase Storage nếu có service key, không thì trong DB (trần 150 MB) | Chạy được ngay, không phát sinh hạ tầng | Chờ CEO cấp `SUPABASE_SERVICE_ROLE_KEY` trên Vercel |
| D43-09 | sharp thay ImageMagick (đã có qua Next.js, không thêm phụ thuộc) | Đơn giản, chạy trên Vercel | Đề xuất |
| D43-10 | Mọi cờ mặc định TẮT; thiếu giá/ngân sách/khóa → fail closed | Quy tắc CLAUDE.md | Theo quy tắc |
| D43-11 | RAL 6037 chỉ là tham chiếu; không tự đổi sang HEX; màu thương hiệu tạm lấy từ tệp logo đến khi CEO duyệt bảng màu | Không bịa dữ liệu thương hiệu | Chờ CEO duyệt bảng màu |
| D43-12 | Chữ trên ảnh phải đọc được trên điện thoại (≥ 9 px, tiêu đề ≥ 14 px khi rộng 360 px) — lỗi CHẶN, không chỉ cảnh báo | Benchmark phát hiện chữ nhỏ lọt qua GPT dễ dãi | Đã áp dụng |
| D43-13 | Designer không được chép số/tiêu chuẩn từ yêu cầu lên ảnh nếu không có trong dữ kiện duyệt (vd. "IEC 60331 là gì") | Benchmark phát hiện | Đã áp dụng |
| D43-14 | `next.config.ts` `outputFileTracingIncludes` "/**" thêm `assets/creative/**` + `public/creative/fonts/**`; trùng khóa với PR #35 (`assets/social/**`) | Cần gộp tay khi merge: giữ cả hai mảng | Ghi chú cho người merge |
| D43-15 | Gemini (gemini-nano-banana-2.1, 1.400 đ/ảnh 1K theo trang giá Google 16/12) tối đa **3 lượt/ngày** (giờ VN), cưỡng chế ở máy chủ (khóa advisory + đếm audit `creative.image_slot` trong cùng giao dịch giữ ngân sách); lỗi chắc chắn không tính phí trả lại lượt, timeout vẫn tính. Thứ tự nhà cung cấp: GPT (OpenAI) trước, Gemini sau; còn lại dùng nền thật/nền phẳng + thiết kế Claude | CEO 16/12 23:12: "ngày tối đa 3 lượt Gemini, còn lại ưu tiên Claude, GPT" | Đã áp dụng (P10) |
| D43-16 | Ảnh nền thật phải qua kiểm của A13 (Claude bậc rẻ, ≤ 6 ảnh/lượt, 1 lần/tư liệu, cache theo sha256 + `bg-1`): có chữ in sẵn / là tài liệu / không phải cảnh thoáng → không làm nền. Chưa kiểm hoặc kiểm lỗi → không dùng (an toàn) | Thử thật 16/12: nền chọn trúng trang catalog có chữ, chữ đè chữ | Đã áp dụng (P10) |
| D43-17 | Bài Facebook dùng ảnh Creative Studio khi: cờ `creative_studio.social_posts` bật, bài gắn đúng 1 SKU có ảnh gốc đã duyệt, A13 dựng (mode from_article) và A14 chấm APPROVED. Không đạt → giữ ảnh thật của bài kavix.vn (luồng PR #35). Lúc đăng, outbox đọc đúng tệp đã duyệt (sha256 + vẫn approved), đổi JPEG | CEO 16/12 23:38 "nối Creative Studio vào luồng đăng bài" | P11, cờ mặc định tắt |
| D43-18 | Website/Zalo/TikTok chưa nối tự động: WordPress đang ở chế độ chỉ-nháp với tài khoản Contributor (không có quyền tải ảnh lên Thư viện Media); Zalo OA, TikTok, YouTube chưa kết nối (integrations = not_configured), chỉ có bản nháp chữ | Không tự dựng kênh mới | Chờ CEO quyết |
| D43-19 | Bài website (kavix.vn) có ảnh đại diện từ Creative Studio: sau khi outbox tạo/cập nhật bài, lấy ảnh Studio người đã gắn cho bài (kênh website), chưa có → A13 dựng 1200×628 (bài nhiều mã/không mã → ảnh chung, không vẽ sản phẩm), A14 APPROVED mới dùng. Tải lên Media (tên `kmc-<sha256 16>.jpg`, tìm trước để không tải trùng), chỉ đặt khi bài **chưa có** ảnh đại diện; chế độ chỉ-nháp chỉ đụng bài nháp/chờ duyệt. Lỗi ảnh chỉ ghi `wordpress.featured_image`, không chặn bài. Tắt cờ `social_posts` = tắt | CEO 16/12 23:47 "đồng ý nâng cấp lên Author"; tài khoản kmc-ai đã là Author (kiểm WP-CLI), không cần đổi quyền. Thay D43-18 phần website | P12 |
