# Landing page và đo chuyển đổi — V3.1 (10/12/2026)

Trạng thái: **DỰ THẢO, chưa sửa kavix.vn.** Khi CEO duyệt nội dung, KMC tạo bản nháp WordPress. Mỗi trang chỉ đăng sau khi CEO duyệt bản nháp đó.

## 5 trang (không tạo trang trùng: mỗi trang một mục đích, một từ khóa chính)
| Trang | Đường dẫn | Mục đích | Form |
|---|---|---|---|
| Cáp tín hiệu PCCC KAVIX | /cap-tin-hieu-pccc/ | Trang sản phẩm chính, đích của G1, G2 | Báo giá |
| Báo giá cáp tín hiệu PCCC | /bao-gia-cap-tin-hieu-pccc/ | Đích của G3; form dài hơn (dự án, cỡ, khối lượng, thời điểm) | Báo giá |
| Cho nhà thầu | /cap-tin-hieu-pccc/#nha-thau (mục trong trang chính, không tách trang để tránh trùng nội dung) | Hồ sơ trình duyệt, hướng dẫn chọn cỡ | Hồ sơ kỹ thuật |
| Đại lý và nhà phân phối | /dai-ly-kavix/ | Đích G4, B4–B9 | Đăng ký đại lý |
| Nhận mẫu và hồ sơ kỹ thuật | /nhan-mau-ho-so-ky-thuat/ | Đích B3 | Xin mẫu |

## Bố cục trang chính (ưu tiên điện thoại)
1. **Màn đầu:** tên sản phẩm, 3 ý chính (chống cháy theo IEC 60331-21 750 °C / 120 phút; chống nhiễu AL/PET + dây thoát nhiễu; vỏ LSZH), ảnh cáp thật, nút **Nhận báo giá**, nút gọi hotline, nút Zalo.
2. **Bảng chọn cỡ:** 4 mã, chép đúng số liệu catalogue. Riêng 2 × 2,5 mm² chỉ ghi tiết diện, chưa ghi mã cho tới khi CEO chốt mã đúng (catalogue ghi KV20S2LZ, MES ghi KV25S2LZ).
3. **Thử nghiệm:** phiếu QUATEST 1 cỡ 2 × 1,5 mm². Ghi rõ "kết quả chỉ có giá trị với mẫu thử ghi trong phiếu".
4. **Ứng dụng:** báo cháy, tín hiệu thoát nạn.
5. **Nhà máy BMT:** ảnh và video thật.
6. **Form ngắn:** họ tên, số điện thoại, công ty, bạn là (nhà thầu/đại lý/NPP), tỉnh, nhu cầu, ô đồng ý.
7. **Câu hỏi thường gặp:** chỉ trả lời từ catalogue.

## Theo dõi nguồn và chuyển đổi
- Form web gửi kèm `utm_*`, `gclid`, `gbraid`, `wbraid`, `fbclid` (plugin `kavix-kmc-webhook` 0.4.0 lưu các mã này vào cookie và gửi kèm lead, 10/12/2026). KMC đã tự đọc các mã này và gắn lead vào chiến dịch (V3.1).
- **GTM:** sự kiện `generate_lead` khi form gửi thành công. Gửi kèm `event_id` = mã sự kiện form, dùng cho chống đếm trùng.
- **Google Ads (CEO duyệt 10/12/2026 22:47):** chuyển đổi "KMC — Gửi form (lead CRM)" loại *tải lên theo lượt bấm* (UPLOAD_CLICKS). KMC tự tạo hành động chuyển đổi, tự bật auto-tagging, rồi 30 phút/lần gửi mỗi lead thật có gclid/gbraid/wbraid (orderId = mã lead, lead thử không gửi). **Không** gắn thêm thẻ chuyển đổi Google Ads hay nhập từ GA4 cho cùng sự kiện, để không đếm hai lần. Lý do chọn cách này: chỉ đếm lead thật đã vào CRM, không phụ thuộc LiteSpeed Cache/chặn quảng cáo trên trình duyệt. Mã: `src/v31/ads/conversions.ts`.
- **Meta:** Pixel đếm `Lead` trên trình duyệt; Conversions API gửi cùng `event_id` từ máy chủ, Meta tự gộp trùng. Lead Ads vào thẳng CRM qua webhook (V3.1, đã viết).
- **Kiểm tra chống trùng:** gửi 1 form thử → GA4 1 sự kiện, Google Ads 1 chuyển đổi, Meta 1 Lead (đã gộp), KMC 1 lead (đánh dấu lead thử).
- **Bước sau, khi đủ dữ liệu:** thêm chuyển đổi lead đủ điều kiện, cơ hội và đơn hàng từ CRM về Google Ads (cùng đường gửi theo gclid) và Meta (CAPI theo sự kiện CRM), để nền tảng tối ưu theo khách thật.
