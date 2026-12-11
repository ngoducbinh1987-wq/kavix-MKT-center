-- 0035 (11/12/2026) — MỘT BỘ DATA KHÁCH HÀNG DÙNG CHUNG cho KMC, CRM, quảng cáo và Google Sheet "Data kavix _Marketing".
-- CEO yêu cầu 11/12/2026 12:32 + 12:52 ("cả hệ thống chỉ dùng một bộ data"). Chỉ THÊM, chạy lại an toàn (idempotent).
--  - kmc.customer_master: mỗi số di động một dòng (Mã KH). Nguồn: 4 file Heizka (qua Sheet), lead CRM, doanh nghiệp KMC tìm.
--  - kmc.customer_exclusions: khách đã mua Heizka (loại trừ quảng cáo). kmc.customer_master_log: nhật ký.
--  - Trigger trên kmc.leads và kmc.companies tự cập nhật data chung (lỗi trigger không chặn việc ghi lead/doanh nghiệp).
--  - RPC public.kmc_sheet_* cho Apps Script của Sheet (kiểm token riêng, bảng không mở cho anon).
--  - kmc.ad_audience_hashes(): tệp quảng cáo Meta lấy thẳng từ data chung (thay cho nạp tay vào kmc.ad_audience_members).
-- Đã áp lên production 11/12/2026 (Claude, qua Supabase) theo thứ tự các khối dưới đây.

create sequence if not exists kmc.customer_ma_kh_seq start 8101;  -- Sheet đang dùng tới KH008038

create table if not exists kmc.customer_master (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  ma_kh text not null unique,
  phone text not null unique,
  phone_intl text generated always as ('+84' || substr(phone, 2)) stored,
  phone_type text,
  full_name text, position text, company text, tax_code text, birth_date text, email text,
  address text, province text, region text, customer_group text, industry_note text,
  potential text, kavix_status text, fb_use text, fb_exclude_reason text, note text,
  origin_sources text, origin_date text, heizka_sale text, heizka_status text, old_class text,
  last_campaign text,
  lead_id uuid references kmc.leads(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  update_source text, updated_by text
);
create index if not exists customer_master_updated_idx on kmc.customer_master (updated_at);
create index if not exists customer_master_tax_idx on kmc.customer_master (tax_code);

create table if not exists kmc.customer_exclusions (
  phone text primary key,
  phone_intl text generated always as ('+84' || substr(phone, 2)) stored,
  full_name text, company text, tax_code text, reason text, heizka_status text, heizka_sale text,
  origin_sources text, created_at timestamptz not null default now()
);

create table if not exists kmc.customer_master_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  ma_kh text, phone text, action text, changes jsonb, source text, actor text
);
create index if not exists customer_master_log_at_idx on kmc.customer_master_log (at);

create table if not exists kmc.sheet_sync_tokens (
  token_sha text primary key, label text, created_at timestamptz not null default now()
);

alter table kmc.customer_master enable row level security;
alter table kmc.customer_exclusions enable row level security;
alter table kmc.customer_master_log enable row level security;
alter table kmc.sheet_sync_tokens enable row level security;
do $$ begin  -- vai trò anon/authenticated chỉ có trên Supabase
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on kmc.customer_master, kmc.customer_exclusions, kmc.customer_master_log, kmc.sheet_sync_tokens from anon, authenticated;
  end if;
end $$;

-- KMC (web, worker) đọc được data chung theo org
drop policy if exists org_isolation on kmc.customer_master;
create policy org_isolation on kmc.customer_master for all
  using ((org_id = kmc.current_org()) or (current_user = 'kmc_definer'))
  with check ((org_id = kmc.current_org()) or (current_user = 'kmc_definer'));
drop policy if exists read_all on kmc.customer_exclusions;
create policy read_all on kmc.customer_exclusions for select using (true);
grant select on kmc.customer_master, kmc.customer_exclusions to kmc_web, kmc_worker, kmc_definer;

-- Token của Google Sheet được nạp riêng trên production (chỉ lưu mã băm), không để trong mã nguồn.

-- ---------- hàm phụ ----------
create or replace function kmc.norm_phone(p text) returns text language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g'); m text;
begin
  if d like '0084%' then d := substr(d, 5); end if;
  if d like '840%' and length(d) in (12, 13) then d := substr(d, 3); end if;
  if d like '84%' and length(d) in (11, 12) then d := '0' || substr(d, 3); end if;
  if length(d) = 9 and substr(d, 1, 1) in ('3','5','7','8','9') then d := '0' || d; end if;
  if length(d) = 10 and substr(d, 1, 2) in ('12','16','18','19') then d := '0' || d; end if;
  if length(d) = 11 then
    m := case substr(d, 1, 4)
      when '0120' then '070' when '0121' then '079' when '0122' then '077' when '0126' then '076' when '0128' then '078'
      when '0123' then '083' when '0124' then '084' when '0125' then '085' when '0127' then '081' when '0129' then '082'
      when '0162' then '032' when '0163' then '033' when '0164' then '034' when '0165' then '035' when '0166' then '036'
      when '0167' then '037' when '0168' then '038' when '0169' then '039' when '0186' then '056' when '0188' then '058'
      when '0199' then '059' end;
    if m is not null then d := m || substr(d, 5); end if;
  end if;
  if length(d) = 10 and substr(d, 1, 1) = '2' then d := '0' || d; end if;
  if d ~ '^0(3[2-9]|5[25689]|7[06-9]|8[1-9]|9[0-9])[0-9]{7}$' then return d; end if;
  if d ~ '^02[0-9]{9}$' then return d; end if;
  return null;
end $$;

create or replace function kmc.phone_type(p text) returns text language sql immutable as $$
  select case when p ~ '^02' then 'Cố định' when p is null then null else 'Di động' end $$;

create or replace function kmc.next_ma_kh() returns text language sql as $$
  select 'KH' || lpad(nextval('kmc.customer_ma_kh_seq')::text, 6, '0') $$;

create or replace function kmc.kavix_stage_label(s text) returns text language sql immutable as $$
  select case s
    when 'new' then 'Mới (lead)' when 'qualifying' then 'Đang xác minh' when 'qualified' then 'Đã chuyển Sales'
    when 'assigned' then 'Đã chuyển Sales' when 'rfq' then 'Yêu cầu báo giá' when 'quoted' then 'Đã báo giá'
    when 'sample' then 'Gửi mẫu' when 'negotiating' then 'Đàm phán' when 'won' then 'Đã mua (Kavix)'
    when 'lost' then 'Không thành' when 'opted_out' then 'Từ chối liên hệ' else null end $$;

create or replace function kmc.segment_label(s text) returns text language sql immutable as $$
  select case s
    when 'nha_thau' then 'Nhà thầu / thương mại PCCC' when 'dai_ly' then 'Đại lý / thương mại vật tư'
    when 'npp' then 'Đại lý / thương mại vật tư' when 'chu_dau_tu' then 'Chủ đầu tư'
    when 'tu_van' then 'Tư vấn thiết kế' when 'khac' then 'Khác' else null end $$;

create or replace function kmc.region_of(p text) returns text language sql immutable as $$
  select case
    when p is null or p = '' then null
    when lower(p) ~ '(hà nội|hải phòng|quảng ninh|bắc ninh|bắc giang|hải dương|hưng yên|thái bình|nam định|hà nam|ninh bình|vĩnh phúc|phú thọ|thái nguyên|bắc kạn|cao bằng|lạng sơn|tuyên quang|hà giang|yên bái|lào cai|điện biên|lai châu|sơn la|hòa bình)' then 'Bắc'
    when lower(p) ~ '(thanh hóa|nghệ an|hà tĩnh|quảng bình|quảng trị|huế|đà nẵng|quảng nam|quảng ngãi|bình định|phú yên|khánh hòa|ninh thuận|bình thuận|kon tum|gia lai|đắk lắk|đắk nông|lâm đồng)' then 'Trung'
    when lower(p) ~ '(hồ chí minh|hcm|sài gòn|bình dương|đồng nai|vũng tàu|tây ninh|bình phước|long an|tiền giang|bến tre|trà vinh|vĩnh long|đồng tháp|an giang|kiên giang|cần thơ|hậu giang|sóc trăng|bạc liêu|cà mau)' then 'Nam'
    else null end $$;

-- ---------- lead CRM -> data chung ----------
create or replace function kmc.customer_master_from_lead() returns trigger
language plpgsql security definer set search_path = kmc, public as $$
declare
  v_phone text; r kmc.customer_master%rowtype; v_company text; v_status text; v_src text; v_camp text;
  j jsonb := to_jsonb(new); v_title text; v_dob text; v_excl boolean; v_type text; v_fb text; v_reason text;
begin
  if coalesce(new.is_test, false) then return new; end if;
  v_phone := kmc.norm_phone(new.contact_phone);
  if v_phone is null or v_phone ~ '^02' then return new; end if;  -- data chung chỉ giữ số di động
  if tg_op = 'UPDATE'
     and old.stage is not distinct from new.stage and old.contact_name is not distinct from new.contact_name
     and old.contact_email is not distinct from new.contact_email and old.company_id is not distinct from new.company_id
     and old.province is not distinct from new.province and old.contact_phone is not distinct from new.contact_phone
     and old.segment is not distinct from new.segment and old.is_test is not distinct from new.is_test then
    return new;
  end if;
  select legal_name into v_company from kmc.companies where id = new.company_id;
  v_status := kmc.kavix_stage_label(new.stage);
  v_src := 'KMC - ' || case
    when new.ad_platform = 'meta' or new.source = 'meta_lead_ads' then 'Facebook Lead Ads'
    when new.ad_platform = 'google' then 'Google Ads'
    when new.source like 'website_form%' then 'Form kavix.vn'
    else coalesce(nullif(split_part(new.source, ':', 1), ''), 'CRM') end;
  v_camp := nullif(concat_ws(' / ', new.utm->>'utm_source', new.utm->>'utm_campaign', new.ad_campaign_external_id), '');
  v_title := nullif(coalesce(j->>'contact_title', j->>'contact_position', new.utm->>'job_title'), '');
  v_dob := nullif(coalesce(j->>'contact_birthdate', new.utm->>'date_of_birth'), '');
  v_type := kmc.phone_type(v_phone);
  select exists(select 1 from kmc.customer_exclusions e where e.phone = v_phone) into v_excl;
  v_fb := case when v_excl or new.stage in ('won', 'opted_out') or v_type <> 'Di động' then 'Không' else 'Có' end;
  v_reason := case when v_excl then 'Đã mua Heizka' when new.stage = 'won' then 'Đã mua Kavix'
                   when new.stage = 'opted_out' then 'Khách từ chối liên hệ'
                   when v_type <> 'Di động' then 'Số cố định, Facebook không khớp được' end;

  select * into r from kmc.customer_master where phone = v_phone for update;
  if not found then
    insert into kmc.customer_master (org_id, ma_kh, phone, phone_type, full_name, position, company, birth_date, email,
      province, region, customer_group, origin_sources, origin_date, note, potential, kavix_status, fb_use,
      fb_exclude_reason, last_campaign, lead_id, update_source, updated_by)
    values (new.org_id, kmc.next_ma_kh(), v_phone, v_type, nullif(new.contact_name, ''), v_title, v_company, v_dob,
      nullif(new.contact_email, ''), nullif(new.province, ''), kmc.region_of(new.province), kmc.segment_label(new.segment),
      v_src, to_char(new.created_at at time zone 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY'),
      case when v_excl then 'Khách cũ đã mua Heizka' end, 'Chưa đánh giá', v_status, v_fb, v_reason, v_camp, new.id,
      v_src, 'KMC')
    returning * into r;
    insert into kmc.customer_master_log (ma_kh, phone, action, changes, source, actor)
    values (r.ma_kh, v_phone, 'Thêm mới', jsonb_build_object('lead_id', new.id, 'stage', new.stage), v_src, 'KMC');
  else
    update kmc.customer_master set
      full_name = coalesce(nullif(full_name, ''), nullif(new.contact_name, '')),
      position = coalesce(nullif(position, ''), v_title),
      company = coalesce(nullif(company, ''), v_company),
      birth_date = coalesce(nullif(birth_date, ''), v_dob),
      email = coalesce(nullif(email, ''), nullif(new.contact_email, '')),
      province = coalesce(nullif(province, ''), nullif(new.province, '')),
      region = coalesce(nullif(region, ''), kmc.region_of(coalesce(nullif(province, ''), new.province))),
      customer_group = case when coalesce(customer_group, '') in ('', 'Chưa rõ', 'Khác')
                            then coalesce(kmc.segment_label(new.segment), customer_group) else customer_group end,
      kavix_status = coalesce(v_status, kavix_status),
      fb_use = case when new.stage in ('won', 'opted_out') then 'Không' else fb_use end,
      fb_exclude_reason = case when new.stage in ('won', 'opted_out') then v_reason else fb_exclude_reason end,
      last_campaign = coalesce(v_camp, last_campaign),
      lead_id = new.id, updated_at = now(), update_source = v_src, updated_by = 'KMC'
    where id = r.id;
    insert into kmc.customer_master_log (ma_kh, phone, action, changes, source, actor)
    values (r.ma_kh, v_phone, 'Cập nhật', jsonb_build_object('lead_id', new.id, 'stage', new.stage,
            'trang_thai_cu', r.kavix_status, 'trang_thai_moi', v_status), v_src, 'KMC');
  end if;
  return new;
exception when others then
  raise warning 'customer_master_from_lead: %', sqlerrm;
  return new;
end $$;

drop trigger if exists leads_to_customer_master on kmc.leads;
create trigger leads_to_customer_master after insert or update on kmc.leads
  for each row execute function kmc.customer_master_from_lead();

-- ---------- RPC cho Google Sheet ----------
create or replace function kmc.sheet_token_ok(p_token text) returns boolean
language sql stable security definer set search_path = kmc, public as $$
  select exists (select 1 from kmc.sheet_sync_tokens where token_sha = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex'))
$$;

-- Sheet -> data chung. p_mode = 'initial' (nạp lần đầu, giữ Mã KH có sẵn) hoặc 'edit' (sửa trên Sheet).
create or replace function public.kmc_sheet_push(p_token text, p_rows jsonb, p_mode text default 'edit')
returns jsonb language plpgsql security definer set search_path = kmc, public as $$
declare
  e jsonb; v_phone text; r kmc.customer_master%rowtype; n kmc.customer_master%rowtype;
  v_org uuid; ins int := 0; upd int := 0; same int := 0; bad jsonb := '[]'; out jsonb := '[]';
  k text; ch jsonb; editable text[] := array['full_name','position','company','tax_code','birth_date','email','address',
    'province','region','customer_group','industry_note','potential','kavix_status','fb_use','fb_exclude_reason','note','last_campaign'];
  v_src text; v_by text;
begin
  if not kmc.sheet_token_ok(p_token) then raise exception 'token sai'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then raise exception 'p_rows phải là mảng <= 1000 dòng'; end if;
  v_org := kmc.org_id_by_slug('kavix');
  for e in select * from jsonb_array_elements(p_rows) loop
    v_phone := kmc.norm_phone(e->>'phone');
    if v_phone is null or v_phone ~ '^02' then bad := bad || jsonb_build_object('phone', e->>'phone', 'ma_kh', e->>'ma_kh'); continue; end if;
    v_src := coalesce(nullif(e->>'update_source', ''), 'Google Sheet');
    v_by := coalesce(nullif(e->>'updated_by', ''), 'Google Sheet');
    select * into r from kmc.customer_master where phone = v_phone for update;
    if not found then
      insert into kmc.customer_master (org_id, ma_kh, phone, phone_type, full_name, position, company, tax_code, birth_date,
        email, address, province, region, customer_group, industry_note, potential, kavix_status, fb_use, fb_exclude_reason,
        note, origin_sources, origin_date, heizka_sale, heizka_status, old_class, last_campaign, created_at, updated_at,
        update_source, updated_by)
      values (v_org,
        case when p_mode = 'initial' and coalesce(e->>'ma_kh', '') ~ '^KH[0-9]{6}$' then e->>'ma_kh' else kmc.next_ma_kh() end,
        v_phone, kmc.phone_type(v_phone), nullif(e->>'full_name', ''), nullif(e->>'position', ''), nullif(e->>'company', ''),
        nullif(e->>'tax_code', ''), nullif(e->>'birth_date', ''), nullif(e->>'email', ''), nullif(e->>'address', ''),
        nullif(e->>'province', ''), coalesce(nullif(e->>'region', ''), kmc.region_of(e->>'province')),
        coalesce(nullif(e->>'customer_group', ''), 'Chưa rõ'), nullif(e->>'industry_note', ''),
        coalesce(nullif(e->>'potential', ''), 'Chưa đánh giá'), coalesce(nullif(e->>'kavix_status', ''), 'Chưa liên hệ'),
        coalesce(nullif(e->>'fb_use', ''), case when kmc.phone_type(v_phone) = 'Di động' then 'Có' else 'Không' end),
        nullif(e->>'fb_exclude_reason', ''), nullif(e->>'note', ''),
        coalesce(nullif(e->>'origin_sources', ''), v_src), nullif(e->>'origin_date', ''), nullif(e->>'heizka_sale', ''),
        nullif(e->>'heizka_status', ''), nullif(e->>'old_class', ''), nullif(e->>'last_campaign', ''),
        coalesce((nullif(e->>'created_at', ''))::timestamptz, now()), now(), v_src, v_by)
      returning * into n;
      ins := ins + 1;
      if p_mode <> 'initial' then
        insert into kmc.customer_master_log (ma_kh, phone, action, changes, source, actor)
        values (n.ma_kh, v_phone, 'Thêm mới', null, v_src, v_by);
      end if;
    elsif p_mode = 'initial' then
      same := same + 1; n := r;
    else
      ch := '{}';
      foreach k in array editable loop
        if e ? k and coalesce(nullif(e->>k, ''), '') is distinct from coalesce(to_jsonb(r)->>k, '') then
          ch := ch || jsonb_build_object(k, jsonb_build_object('cu', to_jsonb(r)->>k, 'moi', nullif(e->>k, '')));
        end if;
      end loop;
      if ch = '{}' then
        same := same + 1; n := r;
      else
        n := jsonb_populate_record(r, to_jsonb(r) || (select jsonb_object_agg(key, value->'moi') from jsonb_each(ch)));
        update kmc.customer_master set
          full_name = n.full_name, position = n.position, company = n.company, tax_code = n.tax_code,
          birth_date = n.birth_date, email = n.email, address = n.address, province = n.province,
          region = coalesce(n.region, kmc.region_of(n.province)), customer_group = n.customer_group,
          industry_note = n.industry_note, potential = n.potential, kavix_status = n.kavix_status, fb_use = n.fb_use,
          fb_exclude_reason = n.fb_exclude_reason, note = n.note, last_campaign = n.last_campaign,
          updated_at = now(), update_source = v_src, updated_by = v_by
        where id = r.id returning * into n;
        insert into kmc.customer_master_log (ma_kh, phone, action, changes, source, actor)
        values (r.ma_kh, v_phone, 'Cập nhật', ch, v_src, v_by);
        upd := upd + 1;
      end if;
    end if;
    out := out || jsonb_build_object('phone', v_phone, 'ma_kh', n.ma_kh, 'sheet_phone', e->>'phone');
  end loop;
  if p_mode = 'initial' then
    perform setval('kmc.customer_ma_kh_seq',
      greatest((select coalesce(max(substr(ma_kh, 3)::int), 0) from kmc.customer_master where ma_kh ~ '^KH[0-9]{6}$'),
               (select last_value from kmc.customer_ma_kh_seq)));
  end if;
  return jsonb_build_object('inserted', ins, 'updated', upd, 'unchanged', same, 'invalid', bad, 'rows', out);
end $$;

-- Data chung -> Sheet: các dòng thay đổi sau p_since
create or replace function public.kmc_sheet_pull(p_token text, p_since timestamptz, p_limit int default 1000, p_only_kmc boolean default false)
returns jsonb language plpgsql stable security definer set search_path = kmc, public as $$
declare v jsonb;
begin
  if not kmc.sheet_token_ok(p_token) then raise exception 'token sai'; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.updated_at, x.ma_kh), '[]') into v from (
    select ma_kh, phone, phone_intl, phone_type, full_name, position, company, tax_code, birth_date, email, address,
           province, region, customer_group, industry_note, potential, kavix_status, fb_use, fb_exclude_reason, note,
           origin_sources, origin_date, heizka_sale, heizka_status, old_class, last_campaign, lead_id::text lead_id,
           created_at, updated_at, update_source, updated_by
    from kmc.customer_master where updated_at > coalesce(p_since, '-infinity')
      and (not p_only_kmc or coalesce(update_source, '') like 'KMC%')
    order by updated_at, ma_kh limit least(greatest(p_limit, 1), 2000)) x;
  return v;
end $$;

-- Danh sách đã mua Heizka (loại trừ)
create or replace function public.kmc_sheet_push_exclusions(p_token text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = kmc, public as $$
declare e jsonb; v_phone text; n int := 0;
begin
  if not kmc.sheet_token_ok(p_token) then raise exception 'token sai'; end if;
  for e in select * from jsonb_array_elements(p_rows) loop
    v_phone := kmc.norm_phone(e->>'phone');
    continue when v_phone is null or v_phone ~ '^02';
    insert into kmc.customer_exclusions (phone, full_name, company, tax_code, reason, heizka_status, heizka_sale, origin_sources)
    values (v_phone, nullif(e->>'full_name', ''), nullif(e->>'company', ''), nullif(e->>'tax_code', ''),
            nullif(e->>'reason', ''), nullif(e->>'heizka_status', ''), nullif(e->>'heizka_sale', ''), nullif(e->>'origin_sources', ''))
    on conflict (phone) do update set company = excluded.company, tax_code = excluded.tax_code, reason = excluded.reason;
    update kmc.customer_master set fb_use = 'Không', fb_exclude_reason = 'Đã mua Heizka', updated_at = now(),
      update_source = 'Google Sheet - danh sách đã mua', updated_by = 'Google Sheet'
    where phone = v_phone and coalesce(fb_exclude_reason, '') <> 'Đã mua Heizka';
    n := n + 1;
  end loop;
  return jsonb_build_object('saved', n);
end $$;

revoke all on function public.kmc_sheet_push(text, jsonb, text), public.kmc_sheet_pull(text, timestamptz, int, boolean),
  public.kmc_sheet_push_exclusions(text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant execute on function public.kmc_sheet_push(text, jsonb, text), public.kmc_sheet_pull(text, timestamptz, int, boolean),
      public.kmc_sheet_push_exclusions(text, jsonb) to anon;
  end if;
end $$;
revoke all on function kmc.customer_master_from_lead(), kmc.sheet_token_ok(text) from public;


-- ---------- Doanh nghiệp KMC tìm được -> data chung ----------
create or replace function kmc.company_category_label(c text) returns text language sql immutable as $$
  select case c
    when 'dai_ly_pccc' then 'Nhà thầu / thương mại PCCC' when 'nha_thau_pccc' then 'Nhà thầu / thương mại PCCC'
    when 'dai_ly_vat_tu_dien' then 'Đại lý / thương mại vật tư' when 'npp_tinh' then 'Đại lý / thương mại vật tư'
    when 'nha_thau_bms' then 'Nhà thầu ELV / IT' when 'nha_thau_me' then 'Nhà thầu M&E / Cơ điện'
    when 'tu_van_thiet_ke' then 'Tư vấn thiết kế' when 'khac' then 'Khác' else 'Chưa rõ' end $$;

create or replace function kmc.master_upsert_company(c kmc.companies) returns void
language plpgsql security definer set search_path = kmc, public as $$
declare
  v_phone text := kmc.norm_phone(c.business_phone); r kmc.customer_master%rowtype; n kmc.customer_master%rowtype;
  v_src text := 'KMC - Tìm khách doanh nghiệp'; v_by text := coalesce(nullif(c.created_by, ''), 'KMC');
  v_note text := 'KMC: hạng ' || coalesce(c.tier, '?') || ', trạng thái ' || coalesce(c.status, '?');
  v_excl boolean;
begin
  if v_phone is null or v_phone ~ '^02' or c.merged_into is not null then return; end if;
  select exists(select 1 from kmc.customer_exclusions e where e.phone = v_phone) into v_excl;
  select * into r from kmc.customer_master where phone = v_phone for update;
  if not found then
    insert into kmc.customer_master (org_id, ma_kh, phone, phone_type, company, tax_code, address, province, region,
      customer_group, origin_sources, origin_date, note, potential, kavix_status, fb_use, fb_exclude_reason,
      update_source, updated_by)
    values (c.org_id, kmc.next_ma_kh(), v_phone, 'Di động', c.legal_name, c.tax_code, c.address, c.province,
      kmc.region_of(c.province), kmc.company_category_label(c.category), v_src,
      to_char(c.created_at at time zone 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY'),
      v_note || case when v_excl then '; Khách cũ đã mua Heizka' else '' end,
      case c.tier when 'A' then 'A - Cao' when 'B' then 'B - Khá' when 'C' then 'C - Thấp' else 'Chưa đánh giá' end,
      case when c.status = 'rejected' then 'Không phù hợp' else 'Chưa liên hệ' end,
      case when v_excl or c.status = 'rejected' then 'Không' else 'Có' end,
      case when v_excl then 'Đã mua Heizka' when c.status = 'rejected' then 'KMC đánh giá không phù hợp' end,
      v_src, v_by)
    returning * into n;
    insert into kmc.customer_master_log (ma_kh, phone, action, changes, source, actor)
    values (n.ma_kh, v_phone, 'Thêm mới', jsonb_build_object('company_id', c.id, 'tier', c.tier, 'status', c.status), v_src, v_by);
  else
    n := r;
    n.company := coalesce(nullif(r.company, ''), c.legal_name);
    n.tax_code := coalesce(nullif(r.tax_code, ''), c.tax_code);
    n.address := coalesce(nullif(r.address, ''), c.address);
    n.province := coalesce(nullif(r.province, ''), c.province);
    n.region := coalesce(nullif(r.region, ''), kmc.region_of(coalesce(nullif(r.province, ''), c.province)));
    n.customer_group := case when coalesce(r.customer_group, '') in ('', 'Chưa rõ', 'Khác')
                             then kmc.company_category_label(c.category) else r.customer_group end;
    n.origin_sources := case when coalesce(r.origin_sources, '') like '%' || v_src || '%' then r.origin_sources
                             else concat_ws('; ', nullif(r.origin_sources, ''), v_src) end;
    n.note := case when coalesce(r.note, '') like '%KMC: hạng%'
                   then regexp_replace(r.note, 'KMC: hạng [^;]*, trạng thái [^;]*', v_note)
                   else concat_ws('; ', nullif(r.note, ''), v_note) end;
    if (n.company, n.tax_code, n.address, n.province, n.region, n.customer_group, n.origin_sources, n.note)
       is distinct from (r.company, r.tax_code, r.address, r.province, r.region, r.customer_group, r.origin_sources, r.note) then
      update kmc.customer_master set company = n.company, tax_code = n.tax_code, address = n.address,
        province = n.province, region = n.region, customer_group = n.customer_group,
        origin_sources = n.origin_sources, note = n.note, updated_at = now(), update_source = v_src, updated_by = v_by
      where id = r.id;
      insert into kmc.customer_master_log (ma_kh, phone, action, changes, source, actor)
      values (r.ma_kh, v_phone, 'Cập nhật', jsonb_build_object('company_id', c.id, 'tier', c.tier, 'status', c.status), v_src, v_by);
    end if;
  end if;
end $$;

create or replace function kmc.customer_master_from_company() returns trigger
language plpgsql security definer set search_path = kmc, public as $$
begin
  perform kmc.master_upsert_company(new);
  return new;
exception when others then
  raise warning 'customer_master_from_company: %', sqlerrm;
  return new;
end $$;

drop trigger if exists companies_to_customer_master on kmc.companies;
create trigger companies_to_customer_master after insert or update of business_phone, legal_name, tax_code, address,
  province, category, tier, status, merged_into on kmc.companies
  for each row execute function kmc.customer_master_from_company();

-- Danh sách doanh nghiệp KMC cho tab KMC_DOANH_NGHIEP (chỉ hiện số di động)
create or replace function public.kmc_sheet_companies(p_token text)
returns jsonb language plpgsql stable security definer set search_path = kmc, public as $$
declare v jsonb;
begin
  if not kmc.sheet_token_ok(p_token) then raise exception 'token sai'; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.legal_name), '[]') into v from (
    select c.legal_name, c.tax_code,
           case when kmc.norm_phone(c.business_phone) !~ '^02' then kmc.norm_phone(c.business_phone) end as mobile,
           m.ma_kh, c.province, kmc.company_category_label(c.category) as nhom, c.tier, c.status,
           c.verified_at, c.created_by, c.created_at, c.updated_at, c.next_action,
           (kmc.norm_phone(c.business_phone) ~ '^02') as has_landline
    from kmc.companies c
    left join kmc.customer_master m on m.phone = kmc.norm_phone(c.business_phone)
    where c.merged_into is null) x;
  return v;
end $$;
revoke all on function public.kmc_sheet_companies(text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then grant execute on function public.kmc_sheet_companies(text) to anon; end if;
end $$;
revoke all on function kmc.master_upsert_company(kmc.companies), kmc.customer_master_from_company() from public;

-- Đưa doanh nghiệp KMC hiện có (có số di động) vào data chung
select kmc.master_upsert_company(c) from kmc.companies c;


-- ---------- Gộp doanh nghiệp KMC vào khách thêm từ Sheet khi trùng số ----------
create or replace function kmc.customer_master_merge_company() returns trigger
language plpgsql security definer set search_path = kmc, public as $$
begin
  perform kmc.master_upsert_company(c) from kmc.companies c
  where c.merged_into is null and kmc.norm_phone(c.business_phone) = new.phone;
  return null;
exception when others then
  raise warning 'customer_master_merge_company: %', sqlerrm;
  return null;
end $$;
revoke all on function kmc.customer_master_merge_company() from public;

drop trigger if exists customer_master_merge_company on kmc.customer_master;
create trigger customer_master_merge_company after insert on kmc.customer_master
  for each row when (coalesce(new.update_source, '') not like 'KMC%')
  execute function kmc.customer_master_merge_company();

-- (Production 11/12/2026: một số trùng giữa data Heizka và doanh nghiệp KMC đã gộp tay, giữ Mã KH bên Heizka; có dòng 'Gộp' trong customer_master_log.)

-- ---------- Tệp quảng cáo Meta lấy từ data chung ----------
-- seed: nhà thầu/thương mại PCCC, M&E, ELV/IT, đại lý vật tư; chạy được Facebook; bỏ mức D; bỏ khách đã mua Heizka.
-- exclude: khách đã mua Heizka. Mã băm SHA-256 của số 84xxxxxxxxx (chuẩn Meta). Chỉ số di động.
create or replace function kmc.ad_audience_hashes(p_key text) returns setof text
language sql stable set search_path = kmc, public as $$
  select encode(sha256(convert_to('84' || substr(m.phone, 2), 'UTF8')), 'hex')
  from kmc.customer_master m
  where p_key = 'seed' and m.fb_use = 'Có' and m.phone ~ '^0[35789][0-9]{8}$' and coalesce(m.potential, '') <> 'D - Loại'
    and m.customer_group in ('Nhà thầu / thương mại PCCC', 'Nhà thầu M&E / Cơ điện', 'Nhà thầu ELV / IT', 'Đại lý / thương mại vật tư')
    and not exists (select 1 from kmc.customer_exclusions e where e.phone = m.phone)
  union
  select encode(sha256(convert_to('84' || substr(e.phone, 2), 'UTF8')), 'hex')
  from kmc.customer_exclusions e
  where p_key = 'exclude' and e.phone ~ '^0[35789][0-9]{8}$'
  order by 1
$$;
revoke all on function kmc.ad_audience_hashes(text) from public;
grant execute on function kmc.ad_audience_hashes(text) to kmc_worker, kmc_definer, kmc_web;
grant execute on function kmc.norm_phone(text) to kmc_worker, kmc_definer, kmc_web;
comment on table kmc.ad_audience_members is 'Bản nạp tay 11/12/2026 (lưu lại). Từ 0035 tệp quảng cáo lấy từ kmc.ad_audience_hashes() trên data chung kmc.customer_master.';
