# Bảng giá Kavix + So sánh F120 (CEO giao 14/12/2026)

Branch `claude/project-thread-nm5dir`. Migration `db/migrations/0060_pricing_f120.sql` (rollback `db/rollback/0060_down.sql`).
Code: `src/pricing/f120.ts` (phép tính thuần), `src/pricing/store.ts` (dữ liệu, chạy tuần), `src/app/actions/pricing.ts`,
màn hình `src/app/(app)/pricing/*`, API `src/app/api/pricing/*`, lịch trong `src/worker/tick.ts` (bước `pricing_f120`). Test: `tests/pricing_f120.test.ts`.

## Màn hình
| Đường dẫn | Ai vào được |
|---|---|
| `/pricing/kavix` — Giá Kavix (giá đang áp dụng, chờ duyệt, tạo phiên bản, lịch sử) | CEO, Quản trị, Sales xem; CEO/Quản trị tạo nháp; CEO hoặc tài khoản `bod` ban hành |
| `/pricing/f120` — So sánh F120 (lọc SKU/tiết diện/chống nhiễu/hãng/tuần, xuất CSV, Tính lại) | chỉ tài khoản `intel` theo ID |
| `/pricing/f120/r/<id>` — chi tiết phép tính, báo giá gốc, đầu vào, lịch sử | chỉ `intel` |
| `/pricing/f120/import`, `/pricing/f120/doc/<id>` — nhập, xem trước, xác nhận chứng từ | chỉ `intel` |
| `/pricing/f120/data` — chỉ số thị trường có nguồn, quy tắc từng hãng, lịch sử chạy | chỉ `intel` |
| `/api/pricing/files/<id>`, `/api/pricing/f120/export` | chỉ `intel` (403 + nhật ký với người khác) |
Lối vào: menu **Thêm → Bảng giá**.

## Quyết định thiết kế
- Giá Kavix = `kmc.price_policies` kind `list_price` (cùng nguồn Sales AI đang đọc, `rules.price_vnd`, `unit: m`, `vat: excluded`, `channel: truc_tiep`). Thêm trạng thái `pending`; duyệt bản mới tự đặt `effective_to` của bản cũ (một giá hiệu lực / SKU / kênh, khóa advisory). Tác vụ `system:*` không ghi được `list_price` (trigger).
- KMC không có vai trò BoD → quyền gắn theo **ID người dùng** trong `kmc.pricing_access` (`intel` = dữ liệu đối thủ; `bod` = ban hành giá). CEO (role `ceo`) ban hành được như trước. Không cấp theo tên hay vai trò; `kmc_web`/`kmc_worker` không ghi được bảng này → cấp bằng SQL quản trị.
- Dữ liệu đối thủ: 7 bảng có RLS `intel_only` = `kmc.pricing_has('intel')` (actor `user:<id>` đã cấp) hoặc tác vụ tuần `system:pricing-f120` (role `kmc_worker`). Agent/Sales AI (actor `agent:*`) đọc 0 dòng. Tệp gốc lưu `bytea` trong DB (cùng RLS), tối đa 4 MB.
- Không đọc tự động PDF/ảnh bằng AI (tốn phí, fail closed). Người nhập/dán dòng từ Excel, đối chiếu với tệp gốc, rồi **Xác nhận**. Claude trong thread có thể đọc báo giá anh gửi và điền sẵn.
- Kết quả tuần chỉ thêm, có `revision`, `is_current`, `inputs_hash`, `formula_version`, bộ đầu vào; chạy lại cùng dữ liệu không ghi thêm; lỗi một cặp SKU/hãng không hạ kết quả hợp lệ cũ.
- Tỷ lệ chuyển biến động vào giá mặc định = 1 nhưng đánh dấu **giả định** cho đến khi CEO xác nhận (tab Chỉ số & quy tắc).

## Cấu hình hai tài khoản (cần ID đã xác minh)
Chạy bằng tài khoản quản trị DB (SQL Editor Supabase), thay `<USER_ID>`:
```sql
insert into kmc.pricing_access (org_id, user_id, scope, granted_by, note)
select u.org_id, u.id, 'intel', 'ceo-approved', 'Xem dữ liệu đối thủ' from kmc.users u where u.id = '<USER_ID>';
-- thu hồi: update kmc.pricing_access set revoked_at = now() where user_id = '<USER_ID>' and scope = 'intel';
```
Anh Giang chưa có tài khoản KMC → tạo ở Cài đặt → Người dùng, rồi gửi ID.

## Nhập ba báo giá đầu tiên
1. Tab **Chỉ số & quy tắc**: nhập `copper_lme` (BQ tháng 4 và tháng 11/2026, USD/t), `fx_usd_vnd`, `copper_smm` (CNY/t) + `fx_cny_vnd`, giá hạt `resin_silicone`/`resin_lszh`/`resin_xlpo` (VNĐ/kg) ở ngày báo giá và hiện tại, kèm nguồn.
2. Tab **Báo giá đối thủ → Nhập chứng từ mới**: hãng, ngày phát hành, ngày hết hiệu lực, tiền tệ, VAT (Việt Hàn 23/05/2026: ĐÃ gồm VAT, 8%), tải PDF/ảnh/Excel.
3. Trong chứng từ: thêm dòng hoặc dán từ Excel; mỗi dòng ghép SKU Kavix, số lõi, tiết diện, chống nhiễu, cấp chịu lửa (SPL: chỉ dòng 120PH), loại giá (Việt Hàn = OEM, SPL = Giá bán, Hotion = EXW), đơn vị (m/cuộn + số mét/cuộn), định mức kg/m đồng và từng vật liệu.
4. **Xác nhận chứng từ và tính ngay** → kết quả tuần hiện tại xuất hiện ở So sánh F120.

## Chỉ số tự cập nhật (CEO 14/12/2026 22:23) — `src/pricing/indices.ts`
- Tỷ giá: giá **bán** USD Vietcombank theo ngày (`vietcombank.com.vn/api/exchangerates?date=`), chuỗi `fx_usd_vnd`. Giá USD đổi theo tỷ giá ngày tính.
- Đồng LME: bình quân tháng Cash-Settlement (bảng công khai Westmetall), chuỗi `copper_lme`, chỉ tháng đã khép.
- Đồng LME giao ngay (Cash-Settlement theo ngày, Westmetall) kèm tỷ giá VCB cùng ngày — Hotion dùng (CEO 14/12 22:42).
- Đồng SMM: không có nguồn công khai miễn phí → không dùng tự động.
- Chạy: worker phút 07 mỗi giờ đến khi thành công trong ngày; và ngay trước khi bấm Tính lại / Xác nhận chứng từ. Chỉ bổ sung số thiếu, không ghi đè số nhập tay; nguồn lỗi → ghi lỗi, không ghi 0.
- Cấp chịu lửa: trên 120 phút (vd F180) đã xác nhận = đủ nền F120 với Việt Hàn/Hotion; SPL vẫn chỉ dòng 120PH; dưới 120 phút loại.
- 0061 sửa lỗi 0060: hủy/thay chỉ số và đóng quy tắc cũ báo lỗi `updated_at`.

## Kiểm thử
`npx vitest run tests/pricing_f120.test.ts` (19 test: phép tính nghiệm thu mục 9, quyền Sales/BoD/agent qua DB, phiên bản giá, chạy trùng/đồng thời, lỗi không ghi đè, lịch).
