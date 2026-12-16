-- 0071 (15/12/2026): CEO đang kiêm mọi vai trò chưa có tài khoản (Sales đã kiêm từ 06/12).
-- Sửa cảnh báo báo cáo ngày "A01 giao việc cho vai trò chưa có tài khoản: admin, marketing, technical".
-- Khi tạo tài khoản thật cho vai trò nào thì xóa vai trò đó khỏi acting_roles (nếu không, việc vẫn chuyển cho CEO).
-- Chỉ thêm vai trò còn thiếu, không ghi đè cấu hình đã có. (Production đã đặt tay cùng giá trị lúc 07:0x 15/12/2026.)
-- Ghi chú: sổ kmc.llm_calls là append-only nên các dòng 'tokens_not_reported' cũ KHÔNG sửa; chỉ số lỗi AI loại mã này bằng code.
update kmc.org_settings
   set value = '{"sales":"ceo","admin":"ceo","marketing":"ceo","technical":"ceo"}'::jsonb || value
 where key = 'acting_roles';
