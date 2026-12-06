# Kho tài liệu & hình ảnh KAVIX (cập nhật 06/12/2026)

## Lưu ở đâu
| Tầng | Nơi lưu | Chứa gì | Ai dùng |
|---|---|---|---|
| 1. Bản gốc | NAS Synology – thư mục `D:\Cty IHN\kavix` | Toàn bộ file gốc: PDF in ấn chất lượng cao, ảnh gốc, video, file nội bộ | Nhân viên |
| 2. Bản dùng cho hệ thống | Supabase Storage, kho **`kavix-tai-lieu`** (riêng tư, tối đa 50 MB/file) | 67 file đã chọn lọc: ảnh WebP ≤1600px, PDF bản nén xem web, Excel thông số, logo | App (service role, signed URL) |
| 3. Danh mục + chữ | CSDL `kmc.brand_assets` (67 dòng), `kmc.knowledge_docs` (9 tài liệu chữ) | Đường dẫn, mô tả, quyền sử dụng, hash; nội dung chữ để Agent tìm/đọc | Agent, màn Kho kiến thức |

Vercel chỉ chạy code, **không** lưu tài liệu.

Dung lượng sau đợt nhập: kho file **11,96 MB** (gói Free cho 1 GB), CSDL **15 MB** (gói Free cho 500 MB).

## Quy tắc
- **Không** đưa lên hệ thống: thông tin quản trị website/tài khoản/mật khẩu, bảng chấm công, đề nghị thanh toán, báo giá – hợp đồng nhà cung cấp, ĐKKD, mô tả công việc, KPI nội bộ, video (đăng YouTube/Facebook rồi lưu link).
- Ảnh: chuyển WebP, cạnh dài tối đa 1600px, chất lượng 82.
- PDF in ấn > 3 MB: nén ảnh bên trong (giữ hệ màu CMYK, giữ nguyên chữ) bằng `scripts/tai-lieu/nen_pdf.py`. Bản in gốc giữ trên NAS.
- Tên file: chữ thường không dấu, gạch nối, đặt theo thư mục chủ đề.
- Tài liệu chữ vào `knowledge_docs` ở trạng thái **pending**. Agent chỉ dùng sau khi Kỹ thuật/CEO bấm **Duyệt** ở màn Kho kiến thức.
- Ảnh `anh/minh-hoa-ai/*` do AI tạo: chỉ minh họa, không trình bày như ảnh thật nhà máy/sản phẩm/chứng nhận.
- Phiếu Quatest 1: chỉ được dùng nguyên văn toàn bộ phiếu (ghi chú trên phiếu). Kết quả chỉ cho mẫu 2x1,5mm² KV15S2LZ và KV15U2LZ.

## Thêm tài liệu mới
1. Đặt file gốc vào NAS.
2. Chạy `scripts/tai-lieu/chuan_bi_file.py <thư mục kavix> <thư mục ra>` (sửa danh sách file trong script) → ra file đã nén + `_manifest.json` có sha256.
3. Tải lên kho `kavix-tai-lieu` đúng thư mục (Supabase Dashboard → Storage).
4. Ghi dòng `brand_assets` (đường dẫn, hash, quyền sử dụng) và nếu có chữ thì thêm `knowledge_docs` (pending) – hoặc dùng màn Kho kiến thức → "+ Tải tài liệu".
5. Kiểm tra: số file trong kho = số dòng `brand_assets`, hash khớp.

## Cần làm tiếp
- CEO/Kỹ thuật duyệt 9 tài liệu chữ ở màn Kho kiến thức.
- ĐÃ TẠO (06/12, chờ CEO/Kỹ thuật duyệt ở màn Duyệt): SKU `F120-KV15S2LZ`, `F120-KV15U2LZ` (nháp) và 2 claim kết quả thử nghiệm `CLM-F120-KV15S2LZ-IEC60331-21` (phiếu 26/TN2/3390-01), `CLM-F120-KV15U2LZ-IEC60331-21` (phiếu 26/TN2/3390-02). Claim gắn đúng SKU: bài viết cho dòng F120 chung hoặc cỡ khác vẫn bị QA chặn cho tới khi có phiếu riêng.
- Rủi ro cần xử lý: (1) nội dung in trên vỏ (file mã SP 27/11) ghi IEC 60331-21 750°C 120 MIN cho mọi mã F120 và HOMESAFE, mới có phiếu cho 2 mã 2×1,5 mm²; (2) ảnh quảng cáo ghi "Chứng nhận quốc tế IEC 60331-21" – thực tế là phiếu kết quả thử nghiệm của Quatest 1; (3) catalog ghi "thử nghiệm tại QUATEST 1 và các tổ chức kiểm định độc lập" – hiện chỉ có phiếu Quatest 1; (4) luật QA so khớp kiểu chuỗi con: "IEC 60331-2" (không kèm năm) sẽ lọt qua nhờ claim IEC 60331-21.
- Các câu trên tờ gấp chưa có chứng cứ (vận hành 25 năm; >75%/70% vụ cháy do điện; >3000 vụ cháy/năm; "đáp ứng quy chuẩn Việt Nam") – cần nguồn trước khi dùng lại.

## Danh mục 67 file trong kho `kavix-tai-lieu`
| Đường dẫn | Mô tả | Dung lượng | Trạng thái dùng |
|---|---|---|---|
| `anh/banner/kavix-banner-cap-chong-chay.webp` | Banner KAVIX – Cáp chống cháy | 62 KB | Đã duyệt |
| `anh/banner/kavix-logo-nen-ky-thuat.webp` | Ảnh đại diện KAVIX (logo trên nền) | 20 KB | Đã duyệt |
| `anh/cau-truc/ba-loi-cap-cat-lop-kavix-chan-thuc.webp` | Ảnh cấu trúc cáp – Ba lõi cáp cắt lớp KAVIX chân thực | 43 KB | Chờ duyệt |
| `anh/cau-truc/cau-truc-cap-01.webp` | Ảnh cấu trúc cáp – Cấu trúc cáp-01 | 44 KB | Chờ duyệt |
| `anh/cau-truc/cau-truc-cap-02.webp` | Ảnh cấu trúc cáp – Cấu trúc cáp-02 | 64 KB | Chờ duyệt |
| `anh/cau-truc/cau-truc-cap-03.webp` | Ảnh cấu trúc cáp – Cấu trúc cáp-03 | 63 KB | Chờ duyệt |
| `anh/chung-nhan/quatest1.webp` | Ảnh logo/chứng nhận Quatest 1 | 61 KB | Chờ duyệt |
| `anh/minh-hoa-ai/6dd5a43f-c0bd-4e79-aee0-bfaef16ffc43.webp` | Ảnh minh họa (AI tạo) – không dùng như ảnh thật | 204 KB | Chờ duyệt |
| `anh/minh-hoa-ai/f22bf926-34c7-49fe-90c4-08da0ce099a0.webp` | Ảnh minh họa (AI tạo) – không dùng như ảnh thật | 249 KB | Chờ duyệt |
| `anh/nha-xuong/nha-xuong-bmt-01.webp` | Ảnh nhà xưởng BMT 01 (giai đoạn lắp đặt) | 253 KB | Chờ duyệt |
| `anh/nha-xuong/nha-xuong-bmt-02.webp` | Ảnh nhà xưởng BMT 02 (giai đoạn lắp đặt) | 72 KB | Chờ duyệt |
| `anh/nha-xuong/nha-xuong-bmt-03.webp` | Ảnh nhà xưởng BMT 03 (giai đoạn lắp đặt) | 285 KB | Chờ duyệt |
| `anh/nha-xuong/nha-xuong-bmt-04.webp` | Ảnh nhà xưởng BMT 04 (giai đoạn lắp đặt) | 178 KB | Chờ duyệt |
| `anh/nha-xuong/nha-xuong-bmt-05.webp` | Ảnh nhà xưởng BMT 05 (giai đoạn lắp đặt) | 314 KB | Chờ duyệt |
| `anh/quang-cao/0c0078d6-602b-49c9-99ba-5f6d03630226.webp` | Ảnh quảng cáo – 0c0078d6-602b-49c9-99ba-5f6d03630226 | 156 KB | Đã duyệt |
| `anh/quang-cao/cap-tin-hieu-chong-chay-1.webp` | Ảnh quảng cáo – cap-tin-hieu-chong-chay-1 | 86 KB | Đã duyệt |
| `anh/quang-cao/cap-tin-hieu-chong-chay-2.webp` | Ảnh quảng cáo – cap-tin-hieu-chong-chay-2 | 121 KB | Đã duyệt |
| `anh/quang-cao/cap-tin-hieu-chong-chay-3.webp` | Ảnh quảng cáo – cap-tin-hieu-chong-chay-3 | 126 KB | Đã duyệt |
| `anh/quang-cao/cap-tin-hieu-chong-chay-4.webp` | Ảnh quảng cáo – cap-tin-hieu-chong-chay-4 | 105 KB | Đã duyệt |
| `anh/quang-cao/content-ads-san-pham-1.webp` | Ảnh quảng cáo – Content Ads - sản phẩm-1 | 174 KB | Chờ duyệt |
| `anh/quang-cao/content-ads-san-pham.webp` | Ảnh quảng cáo – Content Ads - sản phẩm | 75 KB | Chờ duyệt |
| `anh/quang-cao/day-dien-chong-chay-1.webp` | Ảnh quảng cáo – day-dien-chong-chay-1 | 113 KB | Đã duyệt |
| `anh/quang-cao/day-dien-chong-chay-2.webp` | Ảnh quảng cáo – day-dien-chong-chay-2 | 168 KB | Đã duyệt |
| `anh/quang-cao/day-dien-chong-chay-3.webp` | Ảnh quảng cáo – day-dien-chong-chay-3 | 181 KB | Đã duyệt |
| `anh/quang-cao/day-dien-chong-chay-4.webp` | Ảnh quảng cáo – day-dien-chong-chay-4 | 248 KB | Đã duyệt |
| `anh/quang-cao/day-dien-chong-chay-5.webp` | Ảnh quảng cáo – day-dien-chong-chay-5 | 199 KB | Đã duyệt |
| `anh/quang-cao/day-dien-chong-chay-6.webp` | Ảnh quảng cáo – day-dien-chong-chay-6 | 182 KB | Đã duyệt |
| `anh/san-pham/anh-sp-01.webp` | Ảnh sản phẩm – ảnh sp-01 | 51 KB | Chờ duyệt |
| `anh/san-pham/anh-sp-02.webp` | Ảnh sản phẩm – ảnh sp-02 | 43 KB | Chờ duyệt |
| `anh/san-pham/cap-chong-chay-homesafe-cam.webp` | Ảnh sản phẩm – cáp chống cháy KAVIX HomeSafe màu cam | 26 KB | Chờ duyệt |
| `anh/san-pham/cap-dieu-khien-1.webp` | Ảnh sản phẩm – cap-dieu-khien-1 | 9 KB | Chờ duyệt |
| `anh/san-pham/cap-dieu-khien-2.webp` | Ảnh sản phẩm – cap-dieu-khien-2 | 13 KB | Chờ duyệt |
| `anh/san-pham/cap-dieu-khien-5.webp` | Ảnh sản phẩm – cap-dieu-khien-5 | 160 KB | Chờ duyệt |
| `anh/san-pham/cap-dieu-khien.webp` | Ảnh sản phẩm – cap-dieu-khien | 29 KB | Chờ duyệt |
| `anh/san-pham/cap-tin-hieu-1.webp` | Ảnh sản phẩm – cap-tin-hieu-1 | 12 KB | Chờ duyệt |
| `anh/san-pham/cap-tin-hieu-2.webp` | Ảnh sản phẩm – cap-tin-hieu-2 | 18 KB | Chờ duyệt |
| `anh/san-pham/cap-tin-hieu-3.webp` | Ảnh sản phẩm – cap-tin-hieu-3 | 109 KB | Chờ duyệt |
| `anh/san-pham/cap-tin-hieu-4.webp` | Ảnh sản phẩm – cap-tin-hieu-4 | 25 KB | Chờ duyệt |
| `anh/san-pham/cap-tin-hieu-5.webp` | Ảnh sản phẩm – cap-tin-hieu-5 | 150 KB | Chờ duyệt |
| `anh/san-pham/cap-tin-hieu.webp` | Ảnh sản phẩm – cap-tin-hieu | 49 KB | Chờ duyệt |
| `anh/san-pham/cap-xoan-loi-trang-den-lo-dong.webp` | Ảnh sản phẩm – Cáp xoắn lõi trắng đen lộ đồng | 39 KB | Chờ duyệt |
| `anh/san-pham/day-cap-mau-cam-final-1.webp` | Ảnh sản phẩm – Dây cáp màu cam Final (1) | 50 KB | Chờ duyệt |
| `anh/san-pham/day-cap-mau-cam-final.webp` | Ảnh sản phẩm – Dây cáp màu cam Final | 38 KB | Chờ duyệt |
| `anh/san-pham/day-dien-chong-chay-1.webp` | Ảnh sản phẩm – day-dien-chong-chay-1 | 9 KB | Chờ duyệt |
| `anh/san-pham/day-dien-chong-chay-2.webp` | Ảnh sản phẩm – day-dien-chong-chay-2 | 13 KB | Chờ duyệt |
| `anh/san-pham/day-dien-chong-chay-3.webp` | Ảnh sản phẩm – day-dien-chong-chay-3 | 98 KB | Chờ duyệt |
| `anh/san-pham/day-dien-chong-chay-5.webp` | Ảnh sản phẩm – day-dien-chong-chay-5 | 160 KB | Chờ duyệt |
| `anh/san-pham/day-dien-chong-chay.webp` | Ảnh sản phẩm – day-dien-chong-chay | 37 KB | Chờ duyệt |
| `anh/ung-dung/he-thong-am-thanh-cong-cong.webp` | Ảnh ứng dụng – he-thong-am-thanh-cong-cong | 23 KB | Chờ duyệt |
| `anh/ung-dung/he-thong-bao-chay-1.webp` | Ảnh ứng dụng – he-thong-bao-chay-1 | 17 KB | Chờ duyệt |
| `anh/ung-dung/he-thong-kiem-soat-ra-vao.webp` | Ảnh ứng dụng – he-thong-kiem-soat-ra-vao | 45 KB | Chờ duyệt |
| `anh/ung-dung/he-thong-quan-ly-nang-luong.webp` | Ảnh ứng dụng – he-thong-quan-ly-nang-luong | 59 KB | Chờ duyệt |
| `anh/ung-dung/he-thong-quan-ly-toa-nha.webp` | Ảnh ứng dụng – he-thong-quan-ly-toa-nha | 52 KB | Chờ duyệt |
| `anh/ung-dung/he-thong-truyen-thong-cong-nghiep.webp` | Ảnh ứng dụng – he-thong-truyen-thong-cong-nghiep | 34 KB | Chờ duyệt |
| `chung-nhan/kv15-iec60331-21-quatest1-pkq-26-3390.pdf` | Kết quả thử nghiệm IEC 60331-21 – Quatest 1 – PKQ 26.3390 (KV15) | 899 KB | Đã duyệt |
| `du-lieu-sp/catalog-cap-dieu-khien-awg.xlsx` | Catalog cáp điều khiển AWG (hoàn thiện) | 18 KB | Đã duyệt |
| `du-lieu-sp/catalog-cap-tin-hieu-chong-chay-chong-nhieu.xlsx` | Catalog cáp tín hiệu chống cháy chống nhiễu | 19 KB | Đã duyệt |
| `du-lieu-sp/catalog-day-dien-dan-dung-chong-chay-master.xlsx` | Catalog dây điện dân dụng chống cháy (MASTER) | 22 KB | Đã duyệt |
| `du-lieu-sp/kavix-ma-sp-noi-dung-in-27112026.xlsx` | Mã SP và nội dung in trên vỏ cáp (27/11/2026) | 12 KB | Đã duyệt |
| `du-lieu-sp/kavix-ma-sp.xlsx` | Bảng mã sản phẩm KAVIX | 11 KB | Đã duyệt |
| `logo/kavix-logo-2.png` | Logo KAVIX (phiên bản 2) | 14 KB | Đã duyệt |
| `logo/kavix-logo.png` | Logo KAVIX | 22 KB | Đã duyệt |
| `tai-lieu-in/brochure-kavix-final.pdf` | Brochure KAVIX (bản Final) | 1381 KB | Đã duyệt |
| `tai-lieu-in/catalog-san-pham-kavix-2026-v3.pdf` | Catalog sản phẩm KAVIX 2026 v3 | 1505 KB | Đã duyệt |
| `tai-lieu-in/kep-file-kavix-final.pdf` | Kẹp file KAVIX (bản Final) | 675 KB | Đã duyệt |
| `tai-lieu-in/tieu-de-thu-kavix.pdf` | Tiêu đề thư KAVIX | 79 KB | Đã duyệt |
| `tai-lieu-in/to-gap-3-kavix-final.pdf` | Tờ gấp 3 KAVIX (bản Final) | 1809 KB | Đã duyệt |
