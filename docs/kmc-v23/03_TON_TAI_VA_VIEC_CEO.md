# KMC V2.3 — Tồn tại, hạn chế và việc cần CEO (07/12/2026)

Không che giấu tồn tại. Việc nào A01 tự xử lý được đã ghi ở phần "A01 đang làm".

## 1. Chỉ CEO có quyền xử lý

| # | Việc | Vì sao cần CEO | Ảnh hưởng nếu chưa làm |
|---|---|---|---|
| 1 | Chốt 36 điểm mâu thuẫn Catalogue 2026 v3 ↔ MES (cùng Kỹ thuật BMT) tại trang **Điều hành A01 → Mâu thuẫn thông số** | Hệ thống không được tự chọn thông số | Bài viết HOMESAFE/CTRL không được nêu chiều dày, đường kính, điện trở; QA chặn |
| 2 | Duyệt liên hệ doanh nghiệp hạng A đã xác minh (CRM) | Liên hệ khách cần CEO duyệt | Không có cơ hội chuyển Sales, không có lead chủ động |
| 3 | Cấp quyền Facebook / Zalo OA / TikTok / YouTube cho KMC (chỉ nháp, đăng khi CEO duyệt) | Tài khoản của công ty | Nhiệm vụ 5 (đa kênh) chỉ dừng ở nháp |
| 4 | Ngân sách quảng cáo thử nghiệm (đề xuất: chưa chi đến khi có trang đích + đo chuyển đổi + dữ liệu tháng 1) | Chi tiền | Không có chiến dịch trả phí |
| 5 | Chính sách đại lý/giá/chiết khấu | Giá do CEO | A07/A09 không được nêu chiết khấu khi tiếp cận NPP |
| 6 | Bảo mật: đổi mật khẩu `admin` kavix.vn; bỏ file mật khẩu dạng chữ trên NAS; `SMTP_PASS` → kiểu Secret trên Vercel; rà chủ sở hữu lạ trong Search Console / GA4 | Chỉ chủ tài khoản làm được | Rủi ro truy cập trái phép |
| 7 | Merge PR #4 (MES chỉ đọc) ở repo IHN | MES thay đổi chỉ qua PR CEO merge | A11 đọc MES qua bản chụp |
| 8 | Sửa "Bảng mã sản phẩm": F120-KV20S2LZ ghi 2 × 2 mm, catalogue ghi 2 × 2,5 mm² (điện trở 7,98 Ω/km đúng cỡ 2,5) | Tài liệu gốc của công ty | Nhầm lẫn khi báo giá |
| 9 | Quyết định thử nghiệm HOMESAFE (đơn vị thử độc lập, chi phí) nếu muốn công bố duy trì mạch 120 phút | Chi phí, công bố kỹ thuật | HOMESAFE chỉ được nói là "yêu cầu thiết kế" |
| 10 | Có tăng hạn mức AI ngày (hiện 70.000 đ) không | Hạn mức CEO đã duyệt — A01 không tự đổi | Ngày có benchmark/đề thi sẽ tự chặn việc AI sau khi chạm trần (an toàn, nhưng chậm) |

## 2. Hạn chế kỹ thuật hiện tại

1. **Benchmark chưa chứng minh tiết kiệm 30%.** Cặp đã đo (#3) KMC 1.912 đ so với Claude trực tiếp 642 đ, giám khảo chọn Claude trực tiếp. Kết quả 20 nhiệm vụ có sau đêm 09/12. Nếu không đạt, việc tiếp theo là giảm số bước/ngữ cảnh của W03, không đổi cách đo.
2. **Tỉ lệ lỗi gọi AI tháng cao**: W03 30/103 lần gọi lỗi (chủ yếu quá tải nhà cung cấp, schema, hạn mức). Mục tiêu < 5% chưa đạt; cần đo lại sau các sửa đổi 07/12.
3. **Xác minh doanh nghiệp dựa vào trang tra cứu công khai** (masothue.com, hosocongty.vn…), là trang tổng hợp lại dữ liệu đăng ký quốc gia, không phải cổng chính thức (cổng chính thức dangkykinhdoanh.gov.vn có captcha). Code chỉ xác minh khi trang có thật trong kết quả tìm kiếm, MST nằm trong tiêu đề trang và tên khớp; vẫn có khả năng sai nếu trang tổng hợp sai.
4. **Độ tin cậy tín hiệu thị trường là điểm theo quy tắc** (loại nguồn + độ mới), không phải kiểm chứng nội dung.
5. **Đề thi thực chiến do người dựng hệ thống viết** (độc lập với prompt làm việc, nhưng cùng tác giả). Giám khảo là model Claude khác cấu hình, không biết chức danh — chưa phải giám khảo con người. Toàn bộ câu trả lời được lưu để ChatGPT/CEO chấm lại.
6. Lần chạy đầu W22, W21, W23 ngày 07/12 lỗi (schema, hạn mức) — đã sửa, chạy lại 08/12; hai bản ghi điểm không hợp lệ của A01/A02 vẫn nằm trong nhật ký (không xóa được, bảng chỉ ghi thêm).
7. Bảng `kmc.products` (từ MES spec v1) chưa đồng bộ 10 mã của catalogue 2026 v3; nguồn thông số cho bài viết là claim + catalogue, không dùng bảng này.

## 3. A01 đang làm (không cần CEO)

- 08/12 07:40 viết lại chiến lược 90 ngày (W22); 10:13 và 15:13 xác minh doanh nghiệp (W21, 5 hồ sơ/lượt); 08:47 và 13:47 tìm doanh nghiệp (W15); 09:23 quét thị trường (W19).
- 08–10/12 20:30 đề thi thực chiến; đêm 08–09/12 benchmark.
- Sau 10/12: trả trần chi ngày A10 về 20.000 đ (phiên bản cấu hình mới); cập nhật hồ sơ này với điểm thi và benchmark.
