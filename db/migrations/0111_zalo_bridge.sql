-- Zalo cá nhân qua cầu nối tự host (bản fork ZaloCRM "kavix-zalo-bridge", CEO duyệt 16/12/2026). Chỉ THÊM, tương thích ngược.
-- 1) Cho phép nhà cung cấp 'zalocrm'. 2) Lượt kết nối có mã phiên QR bên cầu nối (để KMC hiện QR và theo dõi kết quả quét).
-- KMC không lưu ảnh QR, cookie hay phiên Zalo: ảnh QR lấy trực tiếp từ cầu nối khi quản trị viên đang xem.

alter table kmc.zalo_accounts drop constraint if exists zalo_accounts_provider_check;
alter table kmc.zalo_accounts add constraint zalo_accounts_provider_check check (provider in ('zachat','zalocrm','test_mock'));

alter table kmc.zalo_accounts add column if not exists link_session_id text;    -- mã lượt quét bên cầu nối (chỉ khi pending/mismatch)
alter table kmc.zalo_accounts add column if not exists link_state text
  check (link_state is null or link_state in ('starting','waiting_scan','scanned','connected','expired','declined','mismatch','unverifiable','failed'));
create unique index if not exists zalo_acc_link_session on kmc.zalo_accounts (org_id, provider, link_session_id) where link_session_id is not null;
