# Đề xuất: cho AI Kỹ thuật KAVIX (A11) đọc MES BMT — chỉ đọc

**Trạng thái 07/12/2026: anh Bình đã duyệt. Đã mở PR MES #4 (https://github.com/ngoducbinh1987-wq/IHN/pull/4), migration `20261026010700_kavix_marketing_readonly`. Chờ gộp + áp lên MES** (lệnh áp thẳng từ Claude bị chặn tự động, đúng quy ước MES).

## Hiện tại
- A11 đang dùng **bản chép một lần** dữ liệu sản phẩm KAVIX từ MES (06/12/2026), lưu ở `kmc.mes_products`, `kmc.mes_materials` của hệ thống marketing. Trường `source_ref` ghi rõ "MES snapshot 06/12/2026".
- Muốn A11 luôn có dữ liệu mới, MES cần 2 view chỉ-đọc + 1 tài khoản chỉ-đọc. Hệ thống marketing tự đồng bộ 1 lần/ngày khi có biến `MES_DATABASE_URL`.

## Phạm vi dữ liệu chia sẻ
- Có: mã sản phẩm, nhóm, tên bán hàng, mô tả, spec hiện hành (cấu tạo, vật liệu, chiều dày danh định, màu, đóng gói), kết quả tính toán (tiết diện, OD, Rdc, khối lượng), trạng thái/phiên bản/ngày phát hành; danh mục vật liệu (mã, tên, nhóm, spec mua, khối lượng riêng).
- Không có: giá, giá vốn, nhà cung cấp, khách hàng, đơn hàng, tồn kho, người dùng.
- Chỉ sản phẩm thương hiệu KAVIX.

## Migration đề xuất (bmt-mes/supabase/migrations/YYYYMMDDHHMMSS_kavix_mes_readonly.sql)
```sql
-- View tích hợp cho KAVIX Marketing (chỉ đọc). security_invoker = false có chủ đích: role đọc không phải người dùng MES;
-- chỉ cấp cho kavix_reader, thu hồi khỏi anon/authenticated.
create or replace view integ.v_kavix_mes_export with (security_invoker = false) as
select p.code, p.group_code, g.name as group_name, p.sales_name, p.description,
       coalesce(s.brand, p.default_brand) as brand, s.version as spec_version, s.status as spec_status, s.released_at,
       jsonb_build_object('cores', s.cores, 'pairs', s.pairs, 'core_code', s.core_code, 'insulation', s.insulation, 'sheath', s.sheath,
         'ins_thickness_mm', s.ins_thickness_mm, 'sheath_thickness_mm', s.sheath_thickness_mm, 'shield', s.shield, 'pet_tape', s.pet_tape,
         'alpet_width_mm', s.alpet_width_mm, 'conductor_mat', s.conductor_mat, 'wire_dia_mm', s.wire_dia_mm, 'wire_count', s.wire_count,
         'wire_mix', s.wire_mix, 'drain_mat', s.drain_mat, 'drain_dia_mm', s.drain_dia_mm, 'drain_wires', s.drain_wires,
         'sheath_color', s.sheath_color, 'insulation_colors', s.insulation_colors, 'core_colors', s.core_colors,
         'pack_type', s.pack_type, 'm_per_pack', s.m_per_pack, 'source_basis', s.source_basis) as spec,
       jsonb_build_object('a_total_mm2', r.a_total_mm2, 'od_mm', r.od_mm, 'od_actual_mm', r.od_actual_mm, 'rdc_calc', r.rdc_calc,
         'rdc_limit', r.rdc_limit, 'total_kgkm', r.total_kgkm, 'tech_check', r.tech_check) as results
  from master.products p
  join master.product_specs s on s.id = p.current_spec_id
  left join master.spec_results r on r.spec_id = s.id
  left join master.product_groups g on g.code = p.group_code
 where p.active and coalesce(s.brand, p.default_brand) = 'KAVIX';

create or replace view integ.v_kavix_mes_materials with (security_invoker = false) as
select code, name, group_code, purchase_spec, uom, density, data_note from master.materials where active;

revoke all on integ.v_kavix_mes_export, integ.v_kavix_mes_materials from public, anon, authenticated;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'kavix_reader') then
    create role kavix_reader login noinherit connection limit 3;   -- mật khẩu đặt riêng, không ghi vào migration
  end if;
end $$;
alter role kavix_reader set default_transaction_read_only = on;
alter role kavix_reader set statement_timeout = '20s';
grant usage on schema integ to kavix_reader;
grant select on integ.v_kavix_mes_export, integ.v_kavix_mes_materials to kavix_reader;
```

## Sau khi duyệt
1. Áp migration lên MES; chạy `get_advisors`.
2. Đặt mật khẩu `kavix_reader` (SQL Editor), gửi chuỗi kết nối pooler cho anh Bình dán vào Vercel: `MES_DATABASE_URL`.
3. Hệ thống marketing tự đồng bộ hằng ngày; A11 trả lời theo dữ liệu mới.

## Các bước sau khi gộp PR #4 (anh Bình hoặc phiên Claude được phép áp)
1. Áp migration `20261026010700_kavix_marketing_readonly` lên Supabase MES `awjbtcvpzjjxdczepwyr`; chạy `bmt-mes/tests/test_kavix_marketing_readonly.sql` (kết quả `KET_QUA_OK dat=9 khong_dat=0`).
2. Đặt mật khẩu và lấy chuỗi kết nối — dán nguyên khối vào SQL Editor của MES, chạy một lần:
```sql
create temp table _p as select encode(gen_random_bytes(18), 'hex') as pw;
do $$ begin execute format('alter role kavix_reader password %L', (select pw from _p)); end $$;
select 'postgresql://kavix_reader.awjbtcvpzjjxdczepwyr:' || pw || '@<HOST_POOLER>:6543/postgres' as mes_database_url from _p;
```
   `<HOST_POOLER>`: lấy ở Supabase MES → Connect → Transaction pooler (dạng `aws-…-ap-southeast-1.pooler.supabase.com`).
3. Dán kết quả vào Vercel dự án kavix-mkt-center, biến `MES_DATABASE_URL` (Production), Redeploy. Hệ thống tự đồng bộ trong lần chạy kế tiếp, sau đó 1 lần/ngày.
