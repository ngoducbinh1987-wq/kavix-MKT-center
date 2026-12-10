# KMC V3.1 — Performance Marketing & Sales Generation

Nhánh `v3.1` (từ `dev` 6c6974a). Production vẫn chạy V3 (`dev`), không bị gián đoạn.
Trọng tâm 90 ngày: **cáp tín hiệu PCCC KAVIX (dòng F120)**.

## P0 — Rà soát 10/12/2026 (số liệu thật, Supabase production)

| Hạng mục | Hiện trạng | Thiếu cho V3.1 |
|---|---|---|
| Lead thật | 0 (1 lead thử, đã đóng) | Nguồn lead: quảng cáo, Lead Ads |
| Người Sales trong KMC | 0 (chỉ tài khoản CEO, kiêm trưởng Sales) | CEO tạo tài khoản Sales |
| SLA liên hệ lần đầu | 24 giờ, ghi "giả định — chờ Sales chốt" | SLA theo mức ưu tiên |
| CRM | Có: tiếp nhận form web, chống trùng, chấm điểm (lead-v1), chia Sales theo tỉnh, phễu chiến dịch, chẩn đoán chiến dịch (chi mà không có lead, CPL cao, chốt thấp) | Phân nhóm nhà thầu/đại lý/NPP, mức ưu tiên, mã nhấp quảng cáo (gclid/fbclid), nhắc SLA |
| Google Ads | Tài khoản 787-483-0498, chỉ đọc chi phí qua GA4; 0 đ trong 30 ngày | API chính thức: developer token, OAuth, đọc/sửa chiến dịch |
| Meta Ads | Tài khoản act_1439239198376791 (BMT), đồng bộ chi phí mức tài khoản; system user `kmc-reader` có quyền Quản lý chiến dịch; app đã ở chế độ chính thức | Đọc mức chiến dịch/quảng cáo, tạo/tạm dừng, Lead Ads, Pixel/CAPI |
| Meta Graph API | `src/core/adapters/meta.ts` dùng v21.0 — Meta gỡ v21.0 ngày 21/01/2027 | Lên v25.0 |
| Landing page | Form 483/640/641 → CRM; trang công cụ ước tính và báo giá | Trang riêng cáp tín hiệu PCCC, đại lý, nhận mẫu |
| Thông số sản phẩm | CATALOG_V3 14 mã; 36 mâu thuẫn Catalogue↔MES (28 mức cao) chưa CEO chốt | Chỉ dùng thông số không mâu thuẫn trong quảng cáo |
| Ngân sách quảng cáo | Chưa có. Kill switch `ads` có sẵn | Trần cứng riêng Google/Meta, theo ngày/tháng |

## Kế hoạch và tiến độ
- [x] P0 Rà soát
- [ ] P0 Ads engine (Google Ads API v26, Meta Marketing API v25): đọc, phát hiện lãng phí, thay đổi qua duyệt, trần cứng
- [ ] P0 Lead-to-Deal: phân nhóm, ưu tiên, mã nhấp, chuyển Sales, nhắc SLA, Lead Ads → CRM
- [ ] P0 Landing page + thư viện quảng cáo (chỉ thông tin đã duyệt)
- [ ] P1 Phương án ngân sách 10/20/30 triệu, dashboard CEO, danh sách CEO cần xử lý
