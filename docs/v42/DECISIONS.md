# KMC V4.2 — Quyết định

| Mã | Ngày | Quyết định | Lý do | Trạng thái |
|---|---|---|---|---|
| V42-01 | 16/12 | Dùng lại `kmc.lessons`/`exec_memory`/`knowledge_docs`; không thêm vector DB, framework, agent | Hạ tầng hiện có đủ cho P0; pgvector chưa cần (truy xuất full-text + lọc mảng đủ cho 99 tài liệu) | Đề xuất |
| V42-02 | 16/12 | Mọi tính năng V4.2 sau cờ `v42.*`, mặc định tắt | Không ảnh hưởng vận hành; CEO bật từng cờ | Đề xuất |
| V42-03 | 16/12 | Bài học rủi ro cao chỉ `proposal`, chỉ CEO duyệt; DB chặn `active` thiếu approver. LUÔN bật | Master Prompt §2.2; hiện 0 bài học bị ảnh hưởng | Đề xuất |
| V42-04 | 16/12 | Lead `is_test` không sinh bài học; bài học cũ chỉ từ lead thử nghiệm → `rejected` (giữ lịch sử, khi bật cờ pipeline) | Bài học rác 10/12 | Đề xuất |
| V42-05 | 16/12 | Tri thức /knowledge cho Sales AI chỉ để hiểu/hỏi đúng; thông số nói với khách vẫn chỉ từ claim (rule engine không coi tri thức là dữ liệu được phép) | Không mở rộng phạm vi claim; không dữ liệu đối thủ | Đề xuất |
| V42-06 | 16/12 | Kiểm tra A01 bằng code + tối đa 1 lượt sửa, không gọi model thứ hai | Rẻ (1 lượt chữ khi có lỗi), không vòng vô hạn | Đề xuất |
| V42-07 | 16/12 | Không tự viết đề holdout; chỉ có kết quả regression cho tới khi có người giữ đề độc lập | Holdout do người viết code tạo ra thì không còn mù | Đề xuất |
| V42-08 | 16/12 | Đề "53 tình huống" không tồn tại trong repo/DB → dùng đề 19 tình huống hiện có làm rubric cũ cố định | Không tạo giả lịch sử | Ghi nhận |
| V42-09 | 16/12 | Guard v2: kiểm claim ở chữ A01 giao ra ngoài (giao_viec, chay_lai_viec, giao_nguoi, ghi_nho) TRƯỚC khi công cụ chạy; trả `tu_choi` để A01 sửa rồi gọi lại | Lời đã giao cho Sales/Agent không rút lại được; lỗi B04 thi lại 16/12 | Đề xuất |
| V42-10 | 16/12 | Bài học từ bài thi A01: phân loại bằng mẫu (code), gom bằng chứng theo đợt, rủi ro trung bình, CEO/admin duyệt rồi mới nạp vào ngữ cảnh A01 (≤ 6 dòng) | 0 đ, không gọi AI; người duyệt giữ chất lượng; không tự sửa prompt | CEO duyệt bật cờ 16/12 |
| V42-11 | 16/12 | Cụm lỗi gọi AI (`failure`) tự đóng khi ≥ 7 ngày không tái diễn và nghiệp vụ đã chạy ≥ 10 lượt OK sau lỗi cuối; lỗi mới cùng loại tự mở lại. Chuẩn hóa schema thêm 3 trường hợp không bịa nội dung (chữ↔danh sách chữ, null ở danh sách bắt buộc cho phép rỗng → []); mã lỗi ghi kiểu nhận được | Lượt học đầu: 8/9 cụm là lỗi trước 13/12 đã sửa; không lưu nội dung trả lời nên cần dấu vết kiểu để sửa contract | Đề xuất |
| V42-12 | 16/12 | Đề holdout do CEO/anh Giang viết, KHÔNG vào repo; chạy batch `holdout-…`, không sinh bài học (giữ đề sạch cho lần đo sau) | Giữ đề mù với người viết code và với vòng học | Đề xuất |
