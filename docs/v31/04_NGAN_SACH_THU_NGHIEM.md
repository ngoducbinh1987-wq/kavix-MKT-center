# 3 phương án ngân sách quảng cáo thử nghiệm — cáp tín hiệu PCCC (V3.1, 10/12/2026)

Trạng thái: **CHỜ CEO CHỌN.** KMC không chi đồng nào khi chưa duyệt. Ngân sách AI (2.000.000 đ/tháng) và hạ tầng không nằm trong các số dưới đây.

## Căn cứ, và chỗ còn là giả định
- Hiện có 0 dữ liệu quảng cáo thật: Google Ads 0 đ, Meta 0 đ trong 30 ngày.
- Chưa tra được lượng tìm kiếm và CPC tiếng Việt của các từ khóa. Cần Keyword Planner, tức là cần Google Ads API hoặc anh mở Keyword Planner rồi gửi số.
- Vì vậy CPC, tỷ lệ chuyển đổi và CPL Meta dưới đây là **giả định để lập khung**, chưa phải dự báo. **Hết tuần 2, KMC thay bằng số đo thật và tính lại.**
- Giả định theo 3 kịch bản:

| Kịch bản | CPC Google | Tỷ lệ chuyển đổi Google | CPL Meta | Lead đủ điều kiện / lead |
|---|---:|---:|---:|---:|
| Thấp | 15.000 đ | 2% | 250.000 đ | 30% |
| Cơ sở | 10.000 đ | 3,5% | 150.000 đ | 45% |
| Cao | 6.000 đ | 5% | 90.000 đ | 60% |

## Kết quả ước tính mỗi tháng (tính bằng code, làm tròn)
| Phương án | Chia Google / Meta | Lead (thấp / cơ sở / cao) | Lead đủ điều kiện | Chi trên mỗi lead đủ điều kiện (cơ sở) |
|---|---|---|---|---:|
| 10 triệu | 6 / 4 triệu | 24 / 48 / 94 | 7 / 21 / 57 | ≈ 466.000 đ |
| 20 triệu | 11 / 9 triệu | 51 / 98 / 192 | 15 / 44 / 115 | ≈ 451.000 đ |
| 30 triệu | 15 / 15 triệu | 80 / 152 / 292 | 24 / 69 / 175 | ≈ 437.000 đ |

**Phân bổ trong mỗi phương án:**
- Google Search: G1–G3 chiếm 80%, G4 đại lý 20%.
- Meta: chiến dịch B (tạo khách) 70%, chiến dịch A (phổ cập) 30%.
- Chiến dịch C (tiếp cận lại) chỉ bật khi Pixel đã có đủ người; tiền lấy từ phần của chiến dịch A.

## Thời gian và điều kiện dừng / mở rộng (áp dụng cho cả 3 phương án)
- **Tuần 1–2:**
  - Chạy Google G1–G3 và Meta B1–B3 (nhà thầu).
  - Đo CPC, tỷ lệ chuyển đổi, lead đủ điều kiện thật.
  - KMC tự thêm từ khóa phủ định và tạm dừng quảng cáo lãng phí theo luật waste-v1.
- **Hết tuần 2:**
  - Tính lại bảng trên bằng số thật.
  - Nếu chi trên mỗi lead đủ điều kiện > 1.000.000 đ, hoặc tổng lead đủ điều kiện < 5, thì dừng nhóm kém, sửa trang đích hoặc thông điệp.
- **Hết tuần 4:**
  - Chỉ mở rộng nhóm có cơ hội bán hàng được Sales xác nhận.
  - Mở rộng tối đa +50% ngân sách mỗi lần, CEO duyệt.
- **Dừng ngay** khi:
  - chạm trần tháng (hệ thống tự tạm dừng);
  - hoặc 7 ngày chi > 30% ngân sách tháng mà 0 lead đủ điều kiện.

## Trần cứng KMC sẽ đặt khi CEO chọn
| Phương án | Google trần ngày | Google trần tháng | Meta trần ngày | Meta trần tháng |
|---|---:|---:|---:|---:|
| 10 triệu | 200.000 đ | 6.000.000 đ | 135.000 đ | 4.000.000 đ |
| 20 triệu | 370.000 đ | 11.000.000 đ | 300.000 đ | 9.000.000 đ |
| 30 triệu | 500.000 đ | 15.000.000 đ | 500.000 đ | 15.000.000 đ |

Trần ngày là tổng ngân sách ngày của các chiến dịch đang chạy. Chạm trần tháng thì KMC tự tạm dừng.

**Khuyến nghị:** chọn phương án **10 triệu** cho 4 tuần đầu. Lý do:
- chưa có số thật;
- trang đích chưa đăng;
- chưa có người Sales trong KMC để gọi lead trong 15 phút.

Có số thật và có Sales rồi mới tăng.
