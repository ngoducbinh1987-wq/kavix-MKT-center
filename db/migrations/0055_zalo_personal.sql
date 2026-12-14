-- 0055 — Zalo cá nhân công việc cho Sales (CEO giao 13/12/2026; CEO chọn thử nhà cung cấp ZaChat 13/12 23:32).
-- Thêm MỘT KÊNH cho Sales Inbox 4.1 (kmc.sales_conversations/sales_messages, channel = 'zalo'), không tạo CRM/agent mới.
-- Giai đoạn 1: CHỈ ĐỒNG BỘ + PHÂN TÍCH. KMC không gửi tin Zalo (DB chặn). Sales trả lời trên điện thoại.
-- Chỉ THÊM bảng/cột/hàm. Rollback: db/rollback/0055_down.sql

-- ---------------------------------------------------------------- tài khoản Zalo công việc của Sales
-- Mỗi lần "Kết nối Zalo" = một dòng. Chỉ dòng 'linked' (đã xác minh đúng số được cấp) mới nhận dữ liệu.
create table kmc.zalo_accounts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  user_id uuid not null references kmc.users(id),            -- Sales được giao nick
  phone text not null,                                         -- số công ty cấp (chuẩn hóa 0xxxxxxxxx)
  provider text not null check (provider in ('zachat','test_mock')),
  provider_account_id text,                                    -- mã nick bên nhà cung cấp
  zalo_uid text,                                               -- uid Zalo thực tế của nick vừa liên kết
  display_name text,
  status text not null default 'pending' check (status in ('pending','linked','mismatch','expired','disconnected','revoked')),
  verify_method text check (verify_method in ('provider_phone_lookup','manual_admin')),
  verified_by text,
  link_expires_at timestamptz,
  linked_at timestamptz,
  disconnected_at timestamptz,
  disconnect_reason text,
  revoked_at timestamptz,
  revoked_by text,
  revoke_note text,
  sync_cursor text,
  last_event_at timestamptz,
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status not in ('linked','disconnected') or (zalo_uid is not null and provider_account_id is not null and verify_method is not null and linked_at is not null)),
  check (status <> 'revoked' or revoked_at is not null)
);
-- Một nick nhà cung cấp chỉ gắn một Sales đang hoạt động; một Sales / một số chỉ có một kết nối đang mở.
create unique index zalo_acc_provider_open on kmc.zalo_accounts (org_id, provider, provider_account_id) where status in ('linked','disconnected');
create unique index zalo_acc_user_open on kmc.zalo_accounts (org_id, user_id) where status in ('pending','linked','disconnected');
create unique index zalo_acc_phone_open on kmc.zalo_accounts (org_id, phone) where status in ('pending','linked','disconnected');

create or replace function kmc.zalo_account_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare a text := kmc.current_actor();
begin
  if tg_op = 'DELETE' then raise exception 'ZALO_ACCOUNT_NO_DELETE' using errcode = '42501'; end if;
  if tg_op = 'INSERT' and new.status <> 'pending' then raise exception 'ZALO_ACCOUNT_INSERT_PENDING_ONLY' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' then
    if old.status = 'revoked' and (new.status <> 'revoked' or new.provider_account_id is distinct from old.provider_account_id) then
      raise exception 'ZALO_ACCOUNT_REVOKED_FINAL: kết nối đã thu hồi, tạo kết nối mới' using errcode = '42501';
    end if;
    if new.phone is distinct from old.phone then raise exception 'ZALO_ACCOUNT_PHONE_IMMUTABLE' using errcode = '42501'; end if;
    if old.status in ('linked','disconnected') and new.zalo_uid is distinct from old.zalo_uid then
      raise exception 'ZALO_ACCOUNT_UID_IMMUTABLE: nick khác = kết nối mới' using errcode = '42501';
    end if;
    -- Gán nick cho Sales: chỉ khi xác minh tự động (nhà cung cấp tra số → đúng uid) hoặc quản trị viên (người thật) xác nhận.
    if new.status = 'linked' and old.status not in ('linked','disconnected') then
      if old.status <> 'pending' then raise exception 'ZALO_ACCOUNT_BAD_TRANSITION' using errcode = '42501'; end if;
      if new.verify_method = 'manual_admin' and (a not like 'user:%' or not exists (
           select 1 from kmc.users u where 'user:' || u.id::text = a and u.status = 'active' and u.role in ('ceo','admin'))) then
        raise exception 'ZALO_VERIFY_ADMIN_ONLY' using errcode = '42501';
      end if;
      new.verified_by := a;
    end if;
    if new.user_id is distinct from old.user_id and (a not like 'user:%' or not exists (
         select 1 from kmc.users u where 'user:' || u.id::text = a and u.status = 'active' and u.role in ('ceo','admin'))) then
      raise exception 'ZALO_HANDOVER_ADMIN_ONLY' using errcode = '42501';
    end if;
  end if;
  new.updated_at := now();
  if tg_op = 'INSERT' or new.status is distinct from old.status or new.user_id is distinct from old.user_id then
    insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
      values (new.org_id, a, 'zalo_account.' || case when tg_op = 'INSERT' then 'link_start' when new.user_id is distinct from old.user_id then 'handover' else new.status end,
              'zalo_account', new.id,
              jsonb_build_object('user_id', new.user_id, 'from_user', case when tg_op = 'UPDATE' then old.user_id end, 'status', new.status,
                                 'provider', new.provider, 'reason', coalesce(new.disconnect_reason, new.revoke_note)));
  end if;
  return new;
end $$;
create trigger zalo_accounts_guard before insert or update or delete on kmc.zalo_accounts for each row execute function kmc.zalo_account_guard();

-- ---------------------------------------------------------------- khoảng gián đoạn kênh (để không kết luận sai "Sales chậm")
create table kmc.zalo_gaps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  account_id uuid not null references kmc.zalo_accounts(id),
  started_at timestamptz not null,
  ended_at timestamptz,
  reason text,
  status text not null default 'open' check (status in ('open','pending_reconcile','reconciled','failed')),
  reconciled_at timestamptz,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now(),
  check (status <> 'reconciled' or (ended_at is not null and reconciled_at is not null)),
  check (ended_at is null or ended_at >= started_at)
);
create unique index zalo_gaps_one_open on kmc.zalo_gaps (account_id) where status = 'open';
create or replace function kmc.zalo_gap_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'ZALO_GAP_NO_DELETE' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' and old.status = 'reconciled' then raise exception 'ZALO_GAP_FINAL' using errcode = '42501'; end if;
  return new;
end $$;
create trigger zalo_gaps_guard before update or delete on kmc.zalo_gaps for each row execute function kmc.zalo_gap_guard();

-- ---------------------------------------------------------------- hội thoại/tin: thêm truy vết Zalo
alter table kmc.sales_conversations
  add column zalo_account_id uuid references kmc.zalo_accounts(id),
  add column work_scope text not null default 'work' check (work_scope in ('work','excluded')),
  add column insights jsonb not null default '{}',     -- vướng mắc… mỗi mục kèm mã tin gốc
  add column insights_upto timestamptz;                 -- phân tích tới tin nào (chỉ phân tích phần mới)
create index sales_conv_zalo_idx on kmc.sales_conversations (zalo_account_id) where zalo_account_id is not null;

alter table kmc.sales_messages
  add column zalo_account_id uuid references kmc.zalo_accounts(id),   -- nick nhận/gửi
  add column lead_id uuid references kmc.leads(id),                   -- cơ hội tại thời điểm tin (khách nhiều công trình)
  add column msg_type text;                                           -- text|photo|file|video|voice|sticker…

alter table kmc.quotes add column customer_responded_at timestamptz;   -- "Khách đã phản hồi"

-- Giai đoạn 1: KMC không gửi tin Zalo. Tin Zalo chỉ vào bằng đồng bộ: khách → received, Sales (điện thoại) → sent.
create or replace function kmc.zalo_msg_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare ch text;
begin
  select channel into ch from kmc.sales_conversations where id = new.conversation_id;
  if ch = 'zalo' and new.direction = 'out' and (new.status <> 'sent' or new.author_kind <> 'human') then
    raise exception 'ZALO_SYNC_ONLY: giai đoạn 1 KMC chỉ đồng bộ Zalo, Sales trả lời trên điện thoại' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger sales_messages_zalo_guard before insert or update on kmc.sales_messages for each row execute function kmc.zalo_msg_guard();

-- ---------------------------------------------------------------- tệp đính kèm (dùng chung mọi kênh) + bản PDF báo giá đã duyệt
-- Lưu nội dung tệp trong DB (≤10 MB/tệp) vì link media Zalo hết hạn và dự án chưa dùng kho tệp riêng. Trùng nội dung → 1 bản.
create table kmc.sales_file_blobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  sha256 text not null,
  size_bytes int not null check (size_bytes between 1 and 10485760),
  bytes bytea not null,
  created_at timestamptz not null default now(),
  unique (org_id, sha256)
);

create table kmc.sales_message_files (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  message_id uuid not null references kmc.sales_messages(id),
  kind text not null check (kind in ('image','pdf','file','video','voice')),
  file_name text,
  mime_type text,
  size_bytes int,
  sha256 text,
  blob_id uuid references kmc.sales_file_blobs(id),
  fetch_status text not null default 'pending' check (fetch_status in ('pending','stored','too_large','failed','no_source')),
  source_url text,                     -- link tạm của nhà cung cấp (có hạn); xóa sau khi tải xong
  fetch_attempts int not null default 0,
  quote_id uuid references kmc.quotes(id),
  quote_file_id uuid,
  -- verified: trùng dấu vân tay với PDF đã duyệt · name_only: chỉ trùng tên/mã báo giá ("Chưa xác minh phiên bản")
  -- mismatch: có mã báo giá nhưng nội dung khác mọi bản đã duyệt · none: không liên quan báo giá
  version_check text not null default 'none' check (version_check in ('verified','name_only','mismatch','none')),
  created_at timestamptz not null default now()
);
create index sales_msg_files_msg_idx on kmc.sales_message_files (message_id);
create index sales_msg_files_sha_idx on kmc.sales_message_files (org_id, sha256);

create table kmc.quote_files (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  quote_id uuid not null references kmc.quotes(id),
  file_name text not null,
  sha256 text not null,
  size_bytes int not null,
  blob_id uuid references kmc.sales_file_blobs(id),
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  unique (quote_id, sha256)
);
create index quote_files_sha_idx on kmc.quote_files (org_id, sha256);
alter table kmc.sales_message_files add constraint sales_msg_files_qf_fk foreign key (quote_file_id) references kmc.quote_files(id);

-- PDF chỉ được đăng ký cho báo giá ĐÃ DUYỆT (đúng phiên bản đã duyệt), không sửa/xóa.
create or replace function kmc.quote_file_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare st text;
begin
  if tg_op <> 'INSERT' then raise exception 'QUOTE_FILE_IMMUTABLE' using errcode = '42501'; end if;
  select status into st from kmc.quotes where id = new.quote_id;
  if st is null or st not in ('approved','sent','accepted') then raise exception 'QUOTE_FILE_NEEDS_APPROVED_QUOTE' using errcode = '42501'; end if;
  if kmc.current_actor() not like 'user:%' then raise exception 'QUOTE_FILE_HUMAN_ONLY' using errcode = '42501'; end if;
  insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
    values (new.org_id, kmc.current_actor(), 'quote_file.add', 'quote', new.quote_id, jsonb_build_object('sha256', new.sha256, 'file_name', new.file_name));
  return new;
end $$;
create trigger quote_files_guard before insert or update or delete on kmc.quote_files for each row execute function kmc.quote_file_guard();

create or replace function kmc.no_delete_guard() returns trigger language plpgsql as $$
begin raise exception '%.% NO_DELETE', tg_table_schema, tg_table_name using errcode = '42501'; end $$;
create trigger sales_message_files_no_delete before delete on kmc.sales_message_files for each row execute function kmc.no_delete_guard();
create trigger sales_file_blobs_no_delete before delete on kmc.sales_file_blobs for each row execute function kmc.no_delete_guard();

-- ---------------------------------------------------------------- khách chờ trả lời (Zalo) — không kết luận khi kênh gián đoạn
create or replace view kmc.v_zalo_waiting with (security_invoker = true) as
select c.id conversation_id, c.org_id, c.display_name, c.owner_user_id, c.lead_id, c.zalo_account_id, c.last_inbound_at, c.last_outbound_at,
  -- Có khoảng gián đoạn chưa đối soát xong chồng lên thời gian chờ → chưa đủ dữ liệu để nói Sales chậm.
  exists (select 1 from kmc.zalo_gaps g where g.account_id = c.zalo_account_id and g.status <> 'reconciled'
           and (g.ended_at is null or g.ended_at >= c.last_inbound_at)) data_gap
from kmc.sales_conversations c
where c.channel = 'zalo' and c.work_scope = 'work' and c.stage not in ('won','lost') and not c.opted_out
  and c.last_inbound_at is not null and (c.last_outbound_at is null or c.last_outbound_at < c.last_inbound_at);

-- ---------------------------------------------------------------- quyền, RLS
do $$ declare t text; begin
  foreach t in array array['zalo_accounts','zalo_gaps','sales_file_blobs','sales_message_files','quote_files'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = ''kmc_definer'') with check (org_id = kmc.current_org() or current_user = ''kmc_definer'')', t);
  end loop;
end $$;
grant select, insert, update on kmc.zalo_accounts, kmc.zalo_gaps, kmc.sales_file_blobs, kmc.sales_message_files, kmc.quote_files to kmc_web, kmc_worker, kmc_definer;
grant select on kmc.v_zalo_waiting to kmc_web, kmc_worker;

insert into kmc.audit_logs (org_id, actor, action, target_type, detail)
  select id, 'system:migration', 'v41.migration', 'schema', '{"migration":"0055_zalo_personal"}'::jsonb from kmc.organizations;
