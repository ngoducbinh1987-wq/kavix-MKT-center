# KMC V3.1 — Performance Marketing & Sales Generation

Nhánh `v3.1` (từ `dev` 6c6974a). Production vẫn chạy V3 (`dev`), không bị gián đoạn.
Trọng tâm 90 ngày: **cáp tín hiệu PCCC KAVIX (dòng F120)**.

## Một bộ data khách hàng chung — 11/12/2026 (CEO: "cả hệ thống chỉ dùng một bộ data")

- Migration `0035_customer_master_shared_data.sql` (đã áp production): `kmc.customer_master` (mỗi số di động một dòng, Mã KH), `kmc.customer_exclusions` (đã mua Heizka), `kmc.customer_master_log`.
- Nguồn vào data chung: Google Sheet "Data kavix _Marketing" (Apps Script đồng bộ 2 chiều 10 phút/lần, token riêng chỉ lưu mã băm), trigger trên `kmc.leads` (lead Facebook/Google/form), trigger trên `kmc.companies` (A07 tìm được). Chỉ số di động; không ghi đè thông tin đã có; mỗi lần ghi có ngày, nguồn, người cập nhật.
- Dùng data chung: quảng cáo Meta tin nhắn lấy tệp từ `kmc.ad_audience_hashes()` (thay bảng nạp tay `ad_audience_members`; số lượng đổi thì gửi lại tệp); A07 ghi "Đã có trong data chung / đã mua Heizka" vào việc tiếp theo; CRM lead và hồ sơ doanh nghiệp hiện khối "Data khách hàng chung"; trang mới `/crm/customers`.
- Kiểm thử: `tests/shared_customers.test.ts` (9); toàn bộ 326 test đạt.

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
- [x] P0 Ads engine (mã + kiểm thử với máy chủ giả; **chưa gọi API thật** vì thiếu khóa): Google Ads API v26 (GAQL đọc chiến dịch/từ khóa/cụm tìm kiếm, tạo chiến dịch Search nguyên khối ở trạng thái tạm dừng, tạm dừng/bật, ngân sách, phủ định); Meta Marketing API v25 (đọc mức quảng cáo, gộp nhóm/chiến dịch, tạo chiến dịch tạm dừng, tạm dừng/bật, ngân sách). Cổng an toàn: duyệt CEO + khớp nội dung + trần ngày/tháng riêng Google/Meta + kill switch; giảm chi làm ngay; chạm trần tháng tự dừng. Luật lãng phí waste-v1 theo lead CRM.
- [x] P0 Lead-to-Deal: phân nhóm, ưu tiên, SLA 15 phút/2 giờ/24 giờ, nhắc 3 lần (Sales → Sales + CEO → CEO), mốc chuyển Sales và liên hệ lần đầu, mã nhấp quảng cáo gắn chiến dịch, Facebook Lead Ads → CRM (webhook có ký).
- [x] P0 Thư viện quảng cáo + bố cục trang đích (dự thảo, chờ duyệt): docs/v31/02, 03
- [x] P1 3 phương án ngân sách (giả định có ghi rõ): docs/v31/04; danh sách CEO: docs/v31/05
- [ ] P1 Dashboard CEO theo kinh doanh (ngân sách, lead, báo giá, deal, doanh thu, chi/cơ hội)
- [ ] P1 Single-pass Expert Engine + benchmark 50 nhiệm vụ (mục 12)
- [ ] Lên production (chờ CEO duyệt mục 1 danh sách CEO)

## Kiểm thử
297/297 (thêm 10 bài V3.1: tests/v31.test.ts). Staging: migration 0031 lên/xuống/lên đạt. Build đạt.

## Điểm nghiệm thu có bằng chứng (thang V3.1): ~28/100
Chưa có chiến dịch, lead, deal thật → các mục kinh doanh gần 0. Không tự nâng điểm.
