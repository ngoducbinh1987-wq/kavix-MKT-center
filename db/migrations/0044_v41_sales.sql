-- 0044 — KMC 4.1 Sales AI (Marketing & Sales Automation). CEO giao 13/12/2026.
-- Chỉ THÊM: hội thoại + tin nhắn Sales (mở rộng CRM, gắn kmc.leads), chính sách giá có phiên bản, Sales Playbook có duyệt,
-- cổng gửi tin/báo giá cưỡng chế bằng DB (không chỉ bằng prompt), đối chiếu Heizka chỉ trả phân loại.
-- Mặc định: KHÔNG gửi gì ra ngoài (sales_channels.*.send_enabled = false, auto_reply = false).
-- Rollback: db/rollback/0044_down.sql

-- ---------------------------------------------------------------- hội thoại
create table kmc.sales_conversations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  channel text not null check (channel in ('messenger','website','email','zalo')),
  external_thread_id text not null,
  customer_ext_id text,                 -- Messenger: PSID (mã khách theo trang)
  lead_id uuid references kmc.leads(id),
  display_name text,
  -- supervised: AI soạn, người duyệt từng tin (giai đoạn 1) · auto: AI tự gửi tin không thương mại (chỉ khi CEO bật kênh)
  -- human: Sales tiếp quản, AI không soạn/gửi · paused: dừng mọi tự động hóa
  mode text not null default 'supervised' check (mode in ('supervised','auto','human','paused')),
  pilot_send boolean not null default false,   -- CEO cho gửi thật riêng hội thoại này (thí điểm 1 trường hợp)
  owner_user_id uuid references kmc.users(id),
  handover_reason text,
  handover_at timestamptz,
  opted_out boolean not null default false,
  -- Kết quả đối chiếu nội bộ, KHÔNG nêu lý do: policy = được tính giá theo chính sách · sales_decides = Sales phụ trách quyết giá
  -- verify_first = cần người xác minh trước khi báo giá · unchecked = chưa đối chiếu
  pricing_route text not null default 'unchecked' check (pricing_route in ('unchecked','policy','sales_decides','verify_first')),
  pricing_checked_at timestamptz,
  profile jsonb not null default '{}',  -- trường → {"v": giá trị, "s": confirmed|inferred|unknown, "at": thời điểm, "src": mã tin}
  summary text,
  summary_upto timestamptz,
  stage text not null default 'new' check (stage in ('new','consulting','need_defined','quote_requested','quoted','negotiating','won','lost','dormant')),
  potential text check (potential in ('cao','trung_binh','thap')),
  next_action text,
  next_action_at timestamptz,
  lost_reason text,
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, channel, external_thread_id)
);
create index sales_conv_next_idx on kmc.sales_conversations (org_id, next_action_at) where stage not in ('won','lost');
create index sales_conv_lead_idx on kmc.sales_conversations (lead_id);

create table kmc.sales_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  conversation_id uuid not null references kmc.sales_conversations(id),
  direction text not null check (direction in ('in','out')),
  author_kind text not null check (author_kind in ('customer','sales_ai','human','system')),
  author_ref text,
  body text not null check (length(body) between 1 and 4000),
  external_msg_id text,
  platform_at timestamptz not null default now(),   -- giờ trên nền tảng: dùng để xếp thứ tự (tin đến sai thứ tự)
  status text not null check (status in ('received','draft','pending_approval','approved','queued','sent','failed','rejected','superseded','blocked')),
  based_on_msg_id uuid references kmc.sales_messages(id),   -- tin của khách mà bản nháp trả lời
  approval_id uuid references kmc.approvals(id),
  quote_id uuid references kmc.quotes(id),
  outbox_id uuid references kmc.outbox(id),
  commercial boolean not null default false,
  ai_meta jsonb not null default '{}',
  original_body text,                   -- bản AI soạn trước khi người sửa (dữ liệu học)
  block_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((direction = 'in') = (author_kind = 'customer')),
  check (direction = 'out' or status = 'received')
);
create unique index sales_msg_ext_uq on kmc.sales_messages (conversation_id, external_msg_id) where external_msg_id is not null;
create index sales_msg_conv_idx on kmc.sales_messages (conversation_id, platform_at);
create index sales_msg_status_idx on kmc.sales_messages (org_id, status) where direction = 'out';

-- ---------------------------------------------------------------- chính sách giá (Commercial Policy Engine)
create table kmc.price_policies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  code text not null,
  version int not null default 1,
  kind text not null check (kind in ('list_price','segment_price','volume_tier','discount','min_price','dealer','special_customer',
                                     'payment_terms','shipping','promotion','authority_matrix')),
  sku text,
  segment text check (segment in ('nha_thau','dai_ly','npp','chu_dau_tu','tu_van','khac')),
  customer_ref text,                    -- special_customer: mã lead/khách
  rules jsonb not null,
  effective_from date not null,
  effective_to date,
  status text not null default 'draft' check (status in ('draft','approved','retired','rejected')),
  created_by text not null default kmc.current_actor(),
  approved_by uuid references kmc.users(id),
  approved_at timestamptz,
  change_note text,
  created_at timestamptz not null default now(),
  unique (org_id, code, version),
  check (effective_to is null or effective_to >= effective_from),
  check (status <> 'approved' or (approved_by is not null and approved_at is not null))
);
create index price_policies_active_idx on kmc.price_policies (org_id, kind, sku) where status = 'approved';

create or replace function kmc.price_policy_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare a text := kmc.current_actor(); r text;
begin
  if tg_op = 'DELETE' then raise exception 'PRICE_POLICY_NO_DELETE' using errcode = '42501'; end if;
  if tg_op = 'INSERT' and new.status not in ('draft') then
    raise exception 'PRICE_POLICY_INSERT_DRAFT_ONLY' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if old.status in ('approved','retired','rejected') and (new.rules is distinct from old.rules or new.sku is distinct from old.sku
        or new.segment is distinct from old.segment or new.kind is distinct from old.kind or new.effective_from is distinct from old.effective_from
        or new.customer_ref is distinct from old.customer_ref) then
      raise exception 'PRICE_POLICY_IMMUTABLE: tạo phiên bản mới thay vì sửa' using errcode = '42501';
    end if;
    if new.status = 'approved' and old.status <> 'approved' then
      if old.status <> 'draft' then raise exception 'PRICE_POLICY_BAD_TRANSITION' using errcode = '42501'; end if;
      -- Chỉ người có thẩm quyền (CEO) duyệt, AI không bao giờ duyệt.
      select u.role into r from kmc.users u where u.id = new.approved_by and u.status = 'active';
      if a not like 'user:%' or r is distinct from 'ceo' or a <> 'user:' || new.approved_by::text then
        raise exception 'PRICE_POLICY_APPROVER: chỉ CEO duyệt chính sách giá' using errcode = '42501';
      end if;
    end if;
    if old.status = 'approved' and new.status not in ('approved','retired') then raise exception 'PRICE_POLICY_BAD_TRANSITION' using errcode = '42501'; end if;
    if a like 'agent:%' and new.status is distinct from old.status then raise exception 'PRICE_POLICY_AGENT' using errcode = '42501'; end if;
  end if;
  insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
    values (new.org_id, a, 'price_policy.' || lower(tg_op), 'price_policy', new.id,
            jsonb_build_object('code', new.code, 'version', new.version, 'kind', new.kind, 'status', new.status));
  return new;
end $$;
create trigger price_policies_guard before insert or update or delete on kmc.price_policies for each row execute function kmc.price_policy_guard();

-- ---------------------------------------------------------------- Sales Playbook có phiên bản
create table kmc.sales_playbooks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  version text not null,
  body jsonb not null,
  status text not null default 'draft' check (status in ('draft','approved','retired','rejected')),
  proposed_by text not null default kmc.current_actor(),
  approved_by uuid references kmc.users(id),
  approved_at timestamptz,
  change_note text,
  created_at timestamptz not null default now(),
  unique (org_id, version),
  check (status <> 'approved' or approved_by is not null)
);
create unique index sales_playbooks_one_active on kmc.sales_playbooks (org_id) where status = 'approved';
create or replace function kmc.sales_playbook_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare a text := kmc.current_actor(); r text;
begin
  if tg_op = 'DELETE' then raise exception 'PLAYBOOK_NO_DELETE' using errcode = '42501'; end if;
  if tg_op = 'INSERT' and new.status <> 'draft' then raise exception 'PLAYBOOK_INSERT_DRAFT_ONLY' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' then
    if old.status <> 'draft' and new.body is distinct from old.body then raise exception 'PLAYBOOK_IMMUTABLE' using errcode = '42501'; end if;
    if new.status = 'approved' and old.status <> 'approved' then
      select u.role into r from kmc.users u where u.id = new.approved_by and u.status = 'active';
      if a <> 'user:' || coalesce(new.approved_by::text, '') or r is distinct from 'ceo' then
        raise exception 'PLAYBOOK_APPROVER: chỉ CEO duyệt Playbook' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger sales_playbooks_guard before insert or update or delete on kmc.sales_playbooks for each row execute function kmc.sales_playbook_guard();

-- ---------------------------------------------------------------- báo giá: mở rộng bảng hiện có
alter table kmc.quotes
  add column conversation_id uuid references kmc.sales_conversations(id),
  add column computed_by text check (computed_by in ('policy_engine','sales_manual')),
  add column pricing_snapshot jsonb not null default '{}',
  add column approval_id uuid references kmc.approvals(id),
  add column required_role text,
  add column price_route text;
alter table kmc.quotes drop constraint if exists quotes_status_check;
alter table kmc.quotes add constraint quotes_status_check check (status in ('draft','pending_approval','approved','sent','accepted','rejected','expired','superseded'));

-- Mã băm nội dung thương mại của báo giá: khách + dòng hàng + tổng + hạn. Đổi bất kỳ thứ gì → mã khác → phải duyệt lại.
create or replace function kmc.quote_hash(p_lead uuid, p_items jsonb, p_amount numeric, p_valid date) returns text
language sql immutable as $$
  select encode(sha256(convert_to(jsonb_build_object('lead', p_lead, 'items', p_items, 'amount', p_amount, 'valid_until', p_valid)::text, 'UTF8')), 'hex')
$$;

create or replace function kmc.quote_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare ap kmc.approvals; cv kmc.sales_conversations; bad int;
begin
  if tg_op = 'UPDATE' and old.status in ('pending_approval','approved')
     and (new.items is distinct from old.items or new.amount_vnd is distinct from old.amount_vnd
          or new.valid_until is distinct from old.valid_until or new.lead_id is distinct from old.lead_id) then
    -- Đổi nội dung thương mại sau khi gửi duyệt → phiếu cũ hết hiệu lực, phải duyệt lại.
    update kmc.approvals set status = 'superseded' where id = old.approval_id and status in ('pending','approved');
    new.status := 'draft'; new.approval_id := null;
  end if;
  -- Báo giá do KMC 4.1 quản lý (tính bằng chính sách / Sales lập trong KMC / gắn hội thoại) mới qua cổng gửi.
  -- Bản ghi cũ (V2: Sales tự gửi ngoài KMC rồi ghi lại) giữ nguyên hành vi; chúng KHÔNG gắn được vào tin gửi khách
  -- vì kmc.sales_assert_sendable đòi phiếu duyệt price_commit của chính báo giá.
  if new.status = 'sent' and (tg_op = 'INSERT' or old.status <> 'sent') and (new.computed_by is not null or new.conversation_id is not null) then
    if new.approval_id is null then raise exception 'QUOTE_NOT_APPROVED' using errcode = '42501'; end if;
    select * into ap from kmc.approvals where id = new.approval_id;
    if ap.status not in ('approved','used') or ap.approver_id is null or ap.action_type <> 'price_commit' then
      raise exception 'QUOTE_NOT_APPROVED' using errcode = '42501';
    end if;
    if ap.artifact_hash <> kmc.quote_hash(new.lead_id, new.items, new.amount_vnd, new.valid_until) then
      raise exception 'QUOTE_CHANGED_AFTER_APPROVAL' using errcode = '42501';
    end if;
    if new.valid_until is null or new.valid_until < (now() at time zone 'Asia/Ho_Chi_Minh')::date then
      raise exception 'QUOTE_EXPIRED' using errcode = '42501';
    end if;
    if new.computed_by = 'policy_engine' then
      select count(*) into bad from jsonb_array_elements_text(coalesce(new.pricing_snapshot->'policy_ids', '[]')) pid
        left join kmc.price_policies p on p.id = pid::uuid
       where p.id is null or p.status <> 'approved' or p.effective_from > (now() at time zone 'Asia/Ho_Chi_Minh')::date
          or (p.effective_to is not null and p.effective_to < (now() at time zone 'Asia/Ho_Chi_Minh')::date);
      if bad > 0 or jsonb_array_length(coalesce(new.pricing_snapshot->'policy_ids', '[]')) = 0 then
        raise exception 'QUOTE_POLICY_CHANGED: chính sách giá đã đổi/hết hiệu lực — tính và duyệt lại' using errcode = '42501';
      end if;
    end if;
    if new.conversation_id is not null then
      select * into cv from kmc.sales_conversations where id = new.conversation_id;
      if cv.pricing_route = 'policy' and new.computed_by is distinct from 'policy_engine' and new.computed_by is distinct from 'sales_manual' then
        raise exception 'QUOTE_SOURCE_UNKNOWN' using errcode = '42501';
      end if;
      if cv.pricing_route <> 'policy' and new.computed_by = 'policy_engine' then
        raise exception 'QUOTE_PRICE_ROUTE_LOCKED: giá do Sales phụ trách quyết định' using errcode = '42501';
      end if;
      if cv.pricing_route in ('unchecked','verify_first') then
        raise exception 'QUOTE_VERIFY_FIRST: cần xác minh nội bộ trước khi báo giá' using errcode = '42501';
      end if;
    end if;
    new.sent_at := coalesce(new.sent_at, now());
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger quotes_guard before insert or update on kmc.quotes for each row execute function kmc.quote_guard();

-- ---------------------------------------------------------------- đối chiếu Heizka: chỉ trả phân loại, không lộ danh sách
create or replace function kmc.norm_company(p text) returns text language sql immutable as $$
  select nullif(regexp_replace(regexp_replace(lower(coalesce(p, '')),
    '(công ty|cong ty|cty|tnhh|cổ phần|co phan|cp|jsc|co\.?,? ?ltd|mtv|một thành viên|thương mại|tm|dịch vụ|dv|xây dựng|xd|kỹ thuật|kt|và|&)', ' ', 'g'),
    '[^[:alnum:]]+', '', 'g'), '')
$$;

-- Trả về: policy | sales_decides | verify_first. Ghi vào hội thoại (đường duy nhất được đổi pricing_route).
-- Chỉ người/A01 gọi qua code KMC; kết quả không kèm lý do, nhật ký chỉ ghi kết quả.
create or replace function kmc.sales_check_pricing_route(p_conv uuid, p_phone text, p_tax text, p_company text) returns text
language plpgsql security definer set search_path = kmc, pg_temp as $$
declare v_phone text := kmc.norm_phone(p_phone); v_tax text := nullif(regexp_replace(coalesce(p_tax, ''), '\s', '', 'g'), '');
        v_co text := kmc.norm_company(p_company); v_route text; v_org uuid;
begin
  select org_id into v_org from kmc.sales_conversations where id = p_conv and org_id = kmc.current_org();
  if v_org is null then raise exception 'CONVERSATION_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_phone is null and v_tax is null and v_co is null then
    v_route := 'verify_first';
  elsif exists (select 1 from kmc.customer_exclusions e where ((v_phone is not null and e.phone = v_phone) or (v_tax is not null and e.tax_code = v_tax)))
     or exists (select 1 from kmc.customer_master m where m.org_id = v_org and (m.heizka_status is not null or m.heizka_sale is not null)
                 and ((v_phone is not null and m.phone = v_phone) or (v_tax is not null and m.tax_code = v_tax))) then
    v_route := 'sales_decides';
  elsif v_co is not null and length(v_co) >= 4 and (
        exists (select 1 from kmc.customer_exclusions e where kmc.norm_company(e.company) = v_co)
     or exists (select 1 from kmc.customer_master m where m.org_id = v_org and (m.heizka_status is not null or m.heizka_sale is not null) and kmc.norm_company(m.company) = v_co)) then
    v_route := 'verify_first';   -- trùng tên công ty nhưng khác số/MST: nghi trùng → người xác minh
  elsif v_phone is null and v_tax is null then
    v_route := 'verify_first';   -- chỉ có tên công ty: chưa đủ để đối chiếu chắc chắn
  else
    v_route := 'policy';
  end if;
  perform set_config('kmc.pricing_route_fn', '1', true);
  update kmc.sales_conversations set pricing_route = v_route, pricing_checked_at = now(), updated_at = now() where id = p_conv;
  perform set_config('kmc.pricing_route_fn', '', true);
  insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
    values (v_org, kmc.current_actor(), 'sales.pricing_route', 'sales_conversation', p_conv, jsonb_build_object('route', v_route));
  return v_route;
end $$;
revoke all on function kmc.sales_check_pricing_route(uuid, text, text, text) from public;
grant execute on function kmc.sales_check_pricing_route(uuid, text, text, text) to kmc_web, kmc_worker;

-- ---------------------------------------------------------------- bảo vệ hội thoại
create or replace function kmc.sales_conv_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare a text := kmc.current_actor(); s jsonb;
begin
  if tg_op = 'DELETE' then raise exception 'SALES_CONV_NO_DELETE' using errcode = '42501'; end if;
  if tg_op = 'INSERT' then
    if new.pricing_route <> 'unchecked' then raise exception 'PRICING_ROUTE_FN_ONLY' using errcode = '42501'; end if;
    if new.mode = 'auto' or new.pilot_send then raise exception 'SALES_MODE_CEO_ONLY' using errcode = '42501'; end if;
    return new;
  end if;
  if new.pricing_route is distinct from old.pricing_route and coalesce(current_setting('kmc.pricing_route_fn', true), '') <> '1' then
    raise exception 'PRICING_ROUTE_FN_ONLY' using errcode = '42501';
  end if;
  -- Bật gửi thật / tự trả lời / bỏ chặn liên hệ: chỉ CEO (người thật). AI chỉ được chuyển sang người (human) hoặc tạm dừng.
  if (new.pilot_send and not old.pilot_send) or (new.mode = 'auto' and old.mode <> 'auto') or (old.opted_out and not new.opted_out) then
    if a not like 'user:%' or not exists (select 1 from kmc.users u where 'user:' || u.id::text = a and u.role = 'ceo' and u.status = 'active') then
      raise exception 'SALES_MODE_CEO_ONLY' using errcode = '42501';
    end if;
  end if;
  if new.mode = 'auto' and old.mode <> 'auto' then
    select value into s from kmc.org_settings where org_id = new.org_id and key = 'sales_channels';
    if coalesce((s->new.channel->>'auto_reply')::boolean, false) is not true then
      raise exception 'SALES_AUTO_DISABLED: kênh chưa được CEO cho phép tự trả lời' using errcode = '42501';
    end if;
  end if;
  -- AI không được giành lại hội thoại Sales đã tiếp quản.
  if old.mode in ('human','paused') and new.mode is distinct from old.mode and a not like 'user:%' then
    raise exception 'SALES_HUMAN_OWNS' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger sales_conversations_guard before insert or update or delete on kmc.sales_conversations for each row execute function kmc.sales_conv_guard();

-- Cài đặt kênh Sales: chỉ người thật (CEO) sửa.
create or replace function kmc.sales_settings_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare a text := kmc.current_actor();
begin
  if new.key in ('sales_channels','sales_ai') and (tg_op = 'INSERT' or new.value is distinct from old.value) then
    if a like 'user:%' and exists (select 1 from kmc.users u where 'user:' || u.id::text = a and u.role = 'ceo' and u.status = 'active') then return new; end if;
    if a in ('system:seed','system:migration') and tg_op = 'INSERT' then return new; end if;
    raise exception 'SALES_SETTINGS_CEO_ONLY' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger org_settings_sales_guard before insert or update on kmc.org_settings for each row execute function kmc.sales_settings_guard();

-- ---------------------------------------------------------------- cổng gửi tin (một nơi kiểm, gọi từ trigger và từ bộ gửi)
-- Mẫu nhận diện nội dung thương mại: số tiền, đơn giá, chiết khấu, giảm giá có số. Có → bắt buộc gắn báo giá đã duyệt.
create or replace function kmc.sales_text_is_commercial(p text) returns boolean language sql immutable as $$
  select coalesce(p, '') ~* '([0-9][0-9., ]*[[:space:]]*(đ\M|đồng|vnđ|vnd|k/m|nghìn|ngàn|triệu|tr\M|củ\M))|(chiết khấu|giảm giá|ưu đãi)[^.?!]{0,30}[0-9]+[[:space:]]*%|[0-9]+[[:space:]]*%[^.?!]{0,20}(chiết khấu|giảm|ck)|(đơn giá|giá bán|giá niêm yết|bảng giá)[^.?!]{0,25}[0-9]'
$$;

create or replace function kmc.sales_assert_sendable(p_msg uuid) returns void
language plpgsql set search_path = kmc, pg_temp as $$
declare m kmc.sales_messages; cv kmc.sales_conversations; ap kmc.approvals; q kmc.quotes; s jsonb; s2 jsonb; newer int; ks boolean;
begin
  select * into m from kmc.sales_messages where id = p_msg;
  if m.id is null or m.direction <> 'out' then raise exception 'SALES_MSG_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into cv from kmc.sales_conversations where id = m.conversation_id;
  if cv.opted_out then raise exception 'SALES_OPTED_OUT: khách đã yêu cầu ngừng liên hệ' using errcode = '42501'; end if;
  if cv.mode = 'paused' then raise exception 'SALES_PAUSED' using errcode = '42501'; end if;
  if cv.mode = 'human' and m.author_kind = 'sales_ai' then raise exception 'SALES_HUMAN_OWNS: Sales đã tiếp quản' using errcode = '42501'; end if;
  if m.body ~* 'he[i1]z[ck]a' then raise exception 'SALES_FORBIDDEN_TOPIC' using errcode = '42501'; end if;
  select exists (select 1 from kmc.control_flags f where f.org_id = cv.org_id and f.active and f.scope in ('all','outreach','channel:' || cv.channel)) into ks;
  if ks then raise exception 'SALES_KILL_SWITCH' using errcode = '42501'; end if;
  select value into s from kmc.org_settings where org_id = cv.org_id and key = 'sales_channels';
  if not (coalesce((s->cv.channel->>'send_enabled')::boolean, false) or cv.pilot_send) then
    raise exception 'SALES_CHANNEL_SEND_DISABLED: CEO chưa bật gửi thật cho kênh/hội thoại này' using errcode = '42501';
  end if;
  if cv.channel = 'messenger' and (cv.last_inbound_at is null or cv.last_inbound_at < now() - interval '24 hours') then
    raise exception 'SALES_MESSENGER_WINDOW: quá 24 giờ từ tin cuối của khách — Sales liên hệ kênh khác' using errcode = '42501';
  end if;
  -- Bản nháp AI trả lời một tin cũ trong khi khách đã nhắn thêm → soạn lại (chống trả lời lạc nhịp).
  if m.author_kind = 'sales_ai' and m.based_on_msg_id is not null then
    select count(*) into newer from kmc.sales_messages x, kmc.sales_messages b
     where b.id = m.based_on_msg_id and x.conversation_id = m.conversation_id and x.direction = 'in' and x.platform_at > b.platform_at;
    if newer > 0 then raise exception 'SALES_DRAFT_STALE: khách đã nhắn thêm, cần soạn lại' using errcode = '42501'; end if;
  end if;
  if m.commercial or kmc.sales_text_is_commercial(m.body) then
    if m.quote_id is null then raise exception 'SALES_COMMERCIAL_NEEDS_QUOTE: nội dung có giá/chiết khấu phải gắn báo giá đã duyệt' using errcode = '42501'; end if;
    select * into q from kmc.quotes where id = m.quote_id;
    if q.status not in ('approved','sent') or q.lead_id is distinct from cv.lead_id or q.approval_id is null
       or not exists (select 1 from kmc.approvals a where a.id = q.approval_id and a.action_type = 'price_commit' and a.status in ('approved','used')
                      and a.approver_id is not null and a.artifact_hash = kmc.quote_hash(q.lead_id, q.items, q.amount_vnd, q.valid_until)) then
      raise exception 'SALES_QUOTE_NOT_APPROVED' using errcode = '42501';
    end if;
  end if;
  -- Mọi tin phải có phê duyệt của người thật, đúng nội dung (mã băm). Ngoại lệ duy nhất: hội thoại auto, tin không thương mại.
  if not (cv.mode = 'auto' and m.author_kind = 'sales_ai' and not m.commercial and not kmc.sales_text_is_commercial(m.body)
          and coalesce((s->cv.channel->>'auto_reply')::boolean, false)) then
    if m.approval_id is null then raise exception 'SALES_NOT_APPROVED' using errcode = '42501'; end if;
    select * into ap from kmc.approvals where id = m.approval_id;
    if ap.status not in ('approved','used') or ap.approver_id is null or ap.action_type <> 'send_external'
       or ap.artifact_hash <> encode(sha256(convert_to(m.body, 'UTF8')), 'hex') then
      raise exception 'SALES_NOT_APPROVED: phê duyệt không khớp nội dung' using errcode = '42501';
    end if;
    -- Giai đoạn giám sát: chỉ vai trò CEO cho phép mới được duyệt tin gửi khách (mặc định chỉ CEO).
    select value into s2 from kmc.org_settings where org_id = cv.org_id and key = 'sales_ai';
    if not exists (select 1 from kmc.users u where u.id = ap.approver_id and u.status = 'active'
                   and u.role = any(coalesce(array(select jsonb_array_elements_text(s2->'approver_roles')), '{}'::text[]) || array['ceo'])) then
      raise exception 'SALES_APPROVER_NOT_ALLOWED' using errcode = '42501';
    end if;
  end if;
end $$;
grant execute on function kmc.sales_assert_sendable(uuid) to kmc_web, kmc_worker;

create or replace function kmc.sales_msg_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'SALES_MSG_NO_DELETE' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' then
    if old.direction = 'in' and (new.body is distinct from old.body or new.platform_at is distinct from old.platform_at) then
      raise exception 'SALES_INBOUND_IMMUTABLE' using errcode = '42501';
    end if;
    if old.status in ('approved','queued','sent') and new.body is distinct from old.body then
      raise exception 'SALES_APPROVED_IMMUTABLE: nội dung đã duyệt không được sửa' using errcode = '42501';
    end if;
    if old.status = 'sent' and new.status <> 'sent' then raise exception 'SALES_SENT_FINAL' using errcode = '42501'; end if;
  end if;
  if new.direction = 'out' then
    new.commercial := new.commercial or kmc.sales_text_is_commercial(new.body);
    if new.status in ('queued','sent') and (tg_op = 'INSERT' or old.status not in ('queued','sent')) then
      new.updated_at := now();
      -- kiểm trên bản ghi mới: ghi tạm rồi kiểm ở AFTER trigger (cần đọc lại bằng id)
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger sales_messages_guard before insert or update or delete on kmc.sales_messages for each row execute function kmc.sales_msg_guard();

create or replace function kmc.sales_msg_send_check() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if new.direction = 'out' and new.status = 'queued' and (tg_op = 'INSERT' or old.status <> 'queued') then
    perform kmc.sales_assert_sendable(new.id);
  end if;
  return null;
end $$;
create constraint trigger sales_messages_send_check after insert or update on kmc.sales_messages
  for each row execute function kmc.sales_msg_send_check();

-- ---------------------------------------------------------------- quyền, RLS
do $$ declare t text; begin
  foreach t in array array['sales_conversations','sales_messages','price_policies','sales_playbooks'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = ''kmc_definer'') with check (org_id = kmc.current_org() or current_user = ''kmc_definer'')', t);
  end loop;
end $$;
grant select, insert, update on kmc.sales_conversations, kmc.sales_messages, kmc.price_policies, kmc.sales_playbooks to kmc_web, kmc_worker, kmc_definer;

-- ---------------------------------------------------------------- bảng điều khiển + chăm sóc (code/SQL, 0 đ AI)
create or replace view kmc.v41_sales_followups with (security_invoker = true) as
select c.id conversation_id, c.org_id, c.channel, c.display_name, c.stage, c.mode, c.lead_id, c.owner_user_id,
  case
    when c.mode = 'human' and c.owner_user_id is null then 'can_sales_nhan'
    when c.pricing_route in ('sales_decides','verify_first') and c.stage in ('quote_requested','negotiating') then 'gia_do_sales'
    when exists (select 1 from kmc.quotes q where q.conversation_id = c.id and q.status = 'sent' and q.sent_at < now() - interval '3 days')
         and c.last_inbound_at < now() - interval '3 days' then 'theo_doi_bao_gia'
    when (c.profile->'thoi_diem_lay_hang'->>'v') ~ '^\d{4}-\d{2}-\d{2}$'
         and (c.profile->'thoi_diem_lay_hang'->>'v')::date between current_date and current_date + 14 then 'sap_lay_hang'
    when c.stage in ('consulting','need_defined') and c.last_inbound_at < now() - interval '5 days' then 'nguy_co_mat'
    when c.stage in ('new','consulting') and (c.profile->'so_dien_thoai' is null or c.profile->'loai_khach' is null
         or c.profile->'quy_cach' is null) then 'thieu_thong_tin'
    when c.next_action_at is not null and c.next_action_at <= now() then 'den_han'
  end ly_do,
  c.next_action, c.next_action_at, c.last_inbound_at,
  (c.channel = 'messenger' and c.last_inbound_at > now() - interval '24 hours') trong_cua_so_24h
from kmc.sales_conversations c
where c.stage not in ('won','lost') and not c.opted_out;
grant select on kmc.v41_sales_followups to kmc_web, kmc_worker;

insert into kmc.audit_logs (org_id, actor, action, target_type, detail)
  select id, 'system:migration', 'v41.migration', 'schema', '{"migration":"0044_v41_sales"}'::jsonb from kmc.organizations;
