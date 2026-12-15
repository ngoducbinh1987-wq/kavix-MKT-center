-- 0080 — CRM chuyên nghiệp + AI Customer Care (CEO giao 15/12/2026).
-- Mở rộng CRM hiện có (kmc.leads = hồ sơ khách, lịch sử = sales_messages Messenger/Zalo + quotes + orders + lead_events).
-- KHÔNG tạo CRM/agent mới. AI chăm sóc = bước trong vòng Sales (Skill 13 của A01, ngân sách ai:agent:A01S:day).
-- Mọi tin gửi khách vẫn đi: approval → outbox → kmc.sales_assert_sendable (kill switch, 24 giờ Messenger, ngừng liên hệ, chặn Zalo).
-- Mặc định an toàn: chế độ chăm sóc 'remind' (AI nhắc, Sales tự chăm sóc), AI soạn chăm sóc TẮT, tự gửi TẮT (chỉ CEO bật).
-- Chỉ THÊM cột/bảng/hàm. Rollback: db/rollback/0080_down.sql

-- ---------------------------------------------------------------- hồ sơ khách thống nhất (trên kmc.leads)
alter table kmc.leads
  add column contact_title text check (length(contact_title) <= 120),            -- chức vụ (trigger data chung đã đọc khóa này)
  add column potential text check (potential in ('cao','trung_binh','thap')),     -- mức tiềm năng do Sales/quản lý đánh giá
  -- auto: AI tự gửi khi đủ điều kiện · approve: AI soạn, người duyệt · remind: AI nhắc lịch, Sales tự chăm sóc · paused: tạm dừng
  add column care_mode text not null default 'remind' check (care_mode in ('auto','approve','remind','paused')),
  -- nhóm chăm sóc: null = code tự suy ra từ giai đoạn/đơn hàng; có giá trị = Sales/quản lý chỉ định
  add column care_segment text check (care_segment in ('new','quoted','negotiating','no_need','loyal','past')),
  add column care_interval_days int check (care_interval_days between 1 and 120),  -- null = theo chu kỳ mặc định + điều chỉnh
  add column next_care_at timestamptz,
  add column care_note text check (length(care_note) <= 300),                     -- lý do lịch/kênh gần nhất (hiển thị)
  add column care_stop_reason text check (length(care_stop_reason) <= 300),
  add column care_touches int not null default 0,                                 -- số lần chăm sóc liên tiếp chưa thấy khách phản hồi
  add column last_contact_at timestamptz,                                         -- lần bên Kavix liên hệ gần nhất (mọi kênh)
  add column last_contact_channel text,
  add column last_customer_reply_at timestamptz,                                  -- lần khách nhắn gần nhất (mọi kênh)
  add column phone_asked_at timestamptz,                                          -- lần gần nhất đã xin số (không hỏi lặp)
  add column phone_ask_count int not null default 0,
  add column phone_declined_at timestamptz,                                       -- khách không muốn cho số → không xin nữa
  -- Chuyển Zalo: unknown → consented (đã xác minh đúng khách + khách đồng ý) → invite_pending → connected | unreachable | declined
  add column zalo_state text not null default 'unknown' check (zalo_state in ('unknown','consented','invite_pending','connected','unreachable','declined')),
  add column zalo_state_at timestamptz,
  add column zalo_consent_at timestamptz,
  add column phone_verified_at timestamptz,
  add column ai_summary text check (length(ai_summary) <= 1200),
  add column ai_next_action text check (length(ai_next_action) <= 300),
  add column ai_summary_at timestamptz,
  add column merged_into uuid references kmc.leads(id),                           -- gộp trùng: hồ sơ phụ trỏ về hồ sơ chính (không xóa)
  add column merged_at timestamptz,
  add column merged_by text,
  add check (merged_into is null or merged_into <> id),
  -- 'connected' có thể do đồng bộ phát hiện (khách đã chat Zalo với Sales) nên không bắt buộc 2 mốc xác nhận.
  add check (zalo_state not in ('consented','invite_pending') or (zalo_consent_at is not null and phone_verified_at is not null and contact_phone is not null));
create index leads_care_due_idx on kmc.leads (org_id, next_care_at) where merged_into is null and care_mode <> 'paused';
create index leads_owner_idx on kmc.leads (org_id, sales_owner) where merged_into is null;
create index leads_phone_idx on kmc.leads (org_id, contact_phone) where contact_phone is not null;
create index leads_merged_idx on kmc.leads (merged_into) where merged_into is not null;

-- Bảo vệ: AI/hệ thống không tự nâng quyền chăm sóc; bật "tự gửi" chỉ CEO + công tắc CEO; Zalo đã đồng ý chỉ do người thật xác nhận.
create or replace function kmc.lead_care_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare a text := kmc.current_actor(); s jsonb; is_ceo boolean; is_human boolean := a like 'user:%';
begin
  select exists (select 1 from kmc.users u where 'user:' || u.id::text = a and u.role = 'ceo' and u.status = 'active') into is_ceo;
  if new.care_mode is distinct from old.care_mode then
    -- AI/hệ thống chỉ được hạ quyền (remind/paused), không nâng lên approve/auto.
    if not is_human and new.care_mode in ('approve','auto') then raise exception 'CARE_MODE_HUMAN_ONLY' using errcode = '42501'; end if;
    if new.care_mode = 'auto' then
      if not is_ceo then raise exception 'CARE_AUTO_CEO_ONLY: chỉ CEO bật AI tự gửi' using errcode = '42501'; end if;
      select value into s from kmc.org_settings where org_id = new.org_id and key = 'sales_ai';
      if coalesce((s->>'care_auto_send')::boolean, false) is not true then
        raise exception 'CARE_AUTO_DISABLED: CEO chưa bật công tắc AI tự gửi chăm sóc' using errcode = '42501';
      end if;
    end if;
  end if;
  if new.zalo_state is distinct from old.zalo_state and new.zalo_state in ('consented','invite_pending','declined') and not is_human then
    raise exception 'ZALO_STATE_HUMAN_ONLY: xác minh/đồng ý chuyển Zalo do Sales xác nhận' using errcode = '42501';
  end if;
  if (new.zalo_consent_at is distinct from old.zalo_consent_at or new.phone_verified_at is distinct from old.phone_verified_at)
     and (new.zalo_consent_at is not null or new.phone_verified_at is not null) and not is_human then
    raise exception 'ZALO_CONSENT_HUMAN_ONLY' using errcode = '42501';
  end if;
  if new.merged_into is distinct from old.merged_into then
    if not is_human then raise exception 'LEAD_MERGE_HUMAN_ONLY' using errcode = '42501'; end if;
    if new.merged_into is not null and exists (select 1 from kmc.leads p where p.id = new.merged_into and p.merged_into is not null) then
      raise exception 'LEAD_MERGE_CHAIN: hồ sơ chính đã bị gộp vào hồ sơ khác' using errcode = '42501';
    end if;
    if new.merged_into is not null and exists (select 1 from kmc.leads ch where ch.merged_into = new.id) then
      raise exception 'LEAD_MERGE_HAS_CHILDREN: hồ sơ này đang là hồ sơ chính của hồ sơ khác' using errcode = '42501';
    end if;
    insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
      values (new.org_id, a, case when new.merged_into is null then 'lead.unmerge' else 'lead.merge' end, 'lead', new.id,
              jsonb_build_object('into', new.merged_into, 'from', old.merged_into));
  end if;
  if new.care_mode is distinct from old.care_mode or new.zalo_state is distinct from old.zalo_state then
    insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
      values (new.org_id, a, 'lead.care', 'lead', new.id, jsonb_build_object('care_mode', new.care_mode, 'from_mode', old.care_mode,
              'zalo_state', new.zalo_state, 'from_zalo', old.zalo_state));
  end if;
  return new;
end $$;
create trigger leads_care_guard before update on kmc.leads for each row execute function kmc.lead_care_guard();

-- ---------------------------------------------------------------- việc chăm sóc = nhật ký chăm sóc + việc của Sales
create table kmc.care_tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  lead_id uuid not null references kmc.leads(id),
  conversation_id uuid references kmc.sales_conversations(id),
  -- care_message: tin chăm sóc · zalo_invite: lời mời kết bạn Zalo · ask_consent: xin xác nhận chuyển Zalo · call: gọi/kênh khác · review: Sales xem xét
  kind text not null check (kind in ('care_message','zalo_invite','ask_consent','call','review')),
  channel text not null check (channel in ('messenger','zalo','phone','none')),
  care_mode text not null check (care_mode in ('auto','approve','remind','paused')),
  segment text,
  topic text,                                   -- chủ đề chăm sóc (xoay vòng, không lặp)
  status text not null default 'open' check (status in ('open','pending_approval','queued','sent','done','skipped','blocked','cancelled')),
  due_at timestamptz not null,
  due_key text not null,                        -- chống tạo trùng cùng một lần đến hạn
  assignee uuid references kmc.users(id),
  title text not null check (length(title) <= 200),
  body text check (length(body) <= 1500),       -- nội dung soạn sẵn (AI hoặc mẫu code) để Sales gửi/duyệt
  reason text check (length(reason) <= 500),    -- vì sao kênh/hành động này
  ai_meta jsonb not null default '{}',          -- model, cost_vnd, tóm tắt, lý do điều chỉnh chu kỳ
  sales_message_id uuid references kmc.sales_messages(id),
  result text check (length(result) <= 500),
  done_at timestamptz,
  done_by text,
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, lead_id, due_key),
  check (status not in ('done','skipped','cancelled','sent') or done_at is not null)
);
-- Mỗi khách tối đa một việc chăm sóc đang mở (chống nhắn trùng/giao trùng).
create unique index care_tasks_one_open on kmc.care_tasks (lead_id) where status in ('open','pending_approval','queued');
create index care_tasks_assignee_idx on kmc.care_tasks (org_id, assignee, status, due_at);
create index care_tasks_lead_idx on kmc.care_tasks (lead_id, created_at desc);

create or replace function kmc.care_task_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'CARE_TASK_NO_DELETE' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' then
    if old.status in ('sent','done','skipped','cancelled') and (new.status is distinct from old.status or new.body is distinct from old.body) then
      raise exception 'CARE_TASK_FINAL' using errcode = '42501';
    end if;
    if new.lead_id is distinct from old.lead_id then raise exception 'CARE_TASK_LEAD_IMMUTABLE' using errcode = '42501'; end if;
  end if;
  -- "Đã gửi" chỉ khi tin thật sự đã gửi qua bộ gửi (không tự khai).
  if new.status = 'sent' and (new.sales_message_id is null or not exists (
       select 1 from kmc.sales_messages m where m.id = new.sales_message_id and m.status = 'sent')) then
    raise exception 'CARE_TASK_SENT_NEEDS_MESSAGE' using errcode = '42501';
  end if;
  new.updated_at := now();
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
      values (new.org_id, kmc.current_actor(), 'care_task.' || new.status, 'care_task', new.id,
              jsonb_build_object('lead_id', new.lead_id, 'kind', new.kind, 'channel', new.channel, 'mode', new.care_mode,
                                 'reason', left(coalesce(new.reason, ''), 200), 'result', left(coalesce(new.result, ''), 200)));
  end if;
  return new;
end $$;
create trigger care_tasks_guard before insert or update or delete on kmc.care_tasks for each row execute function kmc.care_task_guard();

alter table kmc.care_tasks enable row level security;
alter table kmc.care_tasks force row level security;
create policy org_isolation on kmc.care_tasks using (org_id = kmc.current_org() or current_user = 'kmc_definer')
  with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert, update on kmc.care_tasks to kmc_web, kmc_worker, kmc_definer;

insert into kmc.audit_logs (org_id, actor, action, target_type, detail)
  select id, 'system:migration', 'crm.migration', 'schema', '{"migration":"0080_crm_customer_care"}'::jsonb from kmc.organizations;
