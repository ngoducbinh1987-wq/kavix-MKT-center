-- Rollback 0111 (cầu nối zalocrm). Chỉ chạy khi CEO duyệt và chưa còn kết nối provider 'zalocrm' (nếu còn: thu hồi trước).
drop index if exists kmc.zalo_acc_link_session;
alter table kmc.zalo_accounts drop column if exists link_state;
alter table kmc.zalo_accounts drop column if exists link_session_id;
alter table kmc.zalo_accounts drop constraint if exists zalo_accounts_provider_check;
alter table kmc.zalo_accounts add constraint zalo_accounts_provider_check check (provider in ('zachat','test_mock'));
