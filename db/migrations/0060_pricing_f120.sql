-- 0060 — Bảng giá Kavix + So sánh giá thị trường F120 (yêu cầu CEO 14/12/2026).
-- 1) Giá Kavix dùng lại kmc.price_policies (kind = list_price) — cùng nguồn Sales/Sales AI đang đọc. Thêm trạng thái 'pending'
--    (chờ duyệt), người duyệt = CEO hoặc tài khoản được cấp quyền BoD theo ID (kmc.pricing_access), mỗi SKU + kênh chỉ một giá
--    đang áp dụng (duyệt bản mới tự đóng bản cũ), tác vụ hệ thống (system:*) không được ghi giá niêm yết.
-- 2) Dữ liệu đối thủ (chứng từ, dòng hàng, chỉ số thị trường, hệ số, kết quả so sánh): RLS chỉ cho tài khoản có quyền 'intel'
--    gắn theo ID người dùng (mặc định KHÔNG ai), và tác vụ tuần system:pricing-f120 (role kmc_worker). Không cấp theo vai trò.
--    Sales AI/agent chạy actor agent:* → RLS trả 0 dòng. Không đưa vào tìm kiếm chung.
-- Rollback: db/rollback/0060_down.sql

-- ---------------------------------------------------------------- quyền theo ID tài khoản
create table kmc.pricing_access (
  org_id uuid not null references kmc.organizations(id),
  user_id uuid not null references kmc.users(id),
  scope text not null check (scope in ('intel','bod')),   -- intel: xem/nhập/xuất dữ liệu đối thủ; bod: ban hành giá Kavix
  note text,
  granted_by text not null default kmc.current_actor(),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (org_id, user_id, scope)
);
alter table kmc.pricing_access enable row level security;
alter table kmc.pricing_access force row level security;
-- Người dùng chỉ thấy dòng của chính mình; cấp/thu hồi chỉ bằng SQL quản trị (không grant insert/update cho kmc_web/kmc_worker).
create policy self_read on kmc.pricing_access for select
  using (current_user = 'kmc_definer' or (org_id = kmc.current_org() and kmc.current_actor() = 'user:' || user_id::text));
grant select on kmc.pricing_access to kmc_web, kmc_worker;
grant select, insert, update on kmc.pricing_access to kmc_definer;

create or replace function kmc.pricing_has(p_scope text) returns boolean
language sql stable security definer set search_path = kmc, pg_temp as $$
  select exists (
    select 1 from kmc.pricing_access a join kmc.users u on u.id = a.user_id and u.org_id = a.org_id
     where a.org_id = kmc.current_org() and a.scope = p_scope and a.revoked_at is null and u.status = 'active'
       and kmc.current_actor() = 'user:' || a.user_id::text)
$$;
alter function kmc.pricing_has(text) owner to kmc_definer;
grant execute on function kmc.pricing_has(text) to kmc_web, kmc_worker;

-- Điều kiện đọc/ghi dữ liệu đối thủ (không SECURITY DEFINER: current_user là role thật của phiên).
create or replace function kmc.pricing_intel_ok() returns boolean
language sql stable set search_path = kmc, pg_temp as $$
  select current_user = 'kmc_definer'
      or kmc.pricing_has('intel')
      or (current_user = 'kmc_worker' and kmc.current_actor() = 'system:pricing-f120')
$$;
grant execute on function kmc.pricing_intel_ok() to kmc_web, kmc_worker;

-- ---------------------------------------------------------------- giá Kavix: price_policies
alter table kmc.price_policies drop constraint if exists price_policies_status_check;
alter table kmc.price_policies add constraint price_policies_status_check check (status in ('draft','pending','approved','retired','rejected'));
alter table kmc.price_policies add column if not exists submitted_by text;
alter table kmc.price_policies add column if not exists submitted_at timestamptz;
alter table kmc.price_policies add column if not exists decided_note text;

create or replace function kmc.price_policy_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare a text := kmc.current_actor(); r text; bod boolean; ch text; o record;
begin
  if tg_op = 'DELETE' then raise exception 'PRICE_POLICY_NO_DELETE' using errcode = '42501'; end if;
  -- Tác vụ hệ thống (cập nhật thị trường, đồng bộ...) không bao giờ ghi giá niêm yết Kavix.
  if a like 'system:%' and new.kind = 'list_price' then
    raise exception 'PRICE_POLICY_SYSTEM: tác vụ hệ thống không được sửa giá Kavix' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and new.status not in ('draft') then
    raise exception 'PRICE_POLICY_INSERT_DRAFT_ONLY' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if old.status in ('approved','retired','rejected') and (new.rules is distinct from old.rules or new.sku is distinct from old.sku
        or new.segment is distinct from old.segment or new.kind is distinct from old.kind or new.effective_from is distinct from old.effective_from
        or new.customer_ref is distinct from old.customer_ref) then
      raise exception 'PRICE_POLICY_IMMUTABLE: tạo phiên bản mới thay vì sửa' using errcode = '42501';
    end if;
    if old.status = 'pending' and new.status = 'pending' and (new.rules is distinct from old.rules or new.sku is distinct from old.sku
        or new.effective_from is distinct from old.effective_from) then
      raise exception 'PRICE_POLICY_PENDING_LOCKED: rút về nháp trước khi sửa' using errcode = '42501';
    end if;
    if new.status is distinct from old.status then
      if not ((old.status = 'draft' and new.status in ('pending','approved','rejected'))
           or (old.status = 'pending' and new.status in ('draft','approved','rejected'))
           or (old.status = 'approved' and new.status = 'retired')) then
        raise exception 'PRICE_POLICY_BAD_TRANSITION' using errcode = '42501';
      end if;
    end if;
    if new.status = 'approved' and old.status <> 'approved' then
      -- Chỉ người thật có thẩm quyền: CEO, hoặc tài khoản được cấp quyền BoD theo ID. AI/hệ thống không bao giờ duyệt.
      select u.role into r from kmc.users u where u.id = new.approved_by and u.status = 'active';
      select exists (select 1 from kmc.pricing_access p where p.org_id = new.org_id and p.user_id = new.approved_by and p.scope = 'bod' and p.revoked_at is null) into bod;
      if a not like 'user:%' or a <> 'user:' || new.approved_by::text or not (r = 'ceo' or bod) then
        raise exception 'PRICE_POLICY_APPROVER: chỉ CEO/BoD duyệt chính sách giá' using errcode = '42501';
      end if;
      if new.approved_at is null then new.approved_at := now(); end if;
      -- Mỗi SKU + kênh bán chỉ một giá niêm yết đang áp dụng: bản mới tự đóng bản đang hiệu lực trước đó.
      if new.kind = 'list_price' then
        ch := coalesce(new.rules->>'channel', 'truc_tiep');
        perform pg_advisory_xact_lock(hashtext('kmc.list_price:' || new.org_id::text || ':' || coalesce(new.sku, '') || ':' || ch));
        for o in select id, effective_from, effective_to from kmc.price_policies
                  where org_id = new.org_id and kind = 'list_price' and status = 'approved' and id <> new.id
                    and sku is not distinct from new.sku and coalesce(rules->>'channel', 'truc_tiep') = ch
                    and (effective_to is null or effective_to >= new.effective_from)
                    and (new.effective_to is null or effective_from <= new.effective_to) loop
          if o.effective_from >= new.effective_from then
            raise exception 'PRICE_POLICY_OVERLAP: đã có giá duyệt hiệu lực từ % trùng khoảng thời gian', o.effective_from using errcode = '23P01';
          end if;
          update kmc.price_policies set effective_to = new.effective_from - 1 where id = o.id;
        end loop;
      end if;
    end if;
    if a like 'agent:%' and new.status is distinct from old.status then raise exception 'PRICE_POLICY_AGENT' using errcode = '42501'; end if;
  end if;
  insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
    values (new.org_id, a, 'price_policy.' || lower(tg_op), 'price_policy', new.id,
            jsonb_build_object('code', new.code, 'version', new.version, 'kind', new.kind, 'status', new.status,
                               'price_vnd', new.rules->'price_vnd', 'effective_from', new.effective_from, 'effective_to', new.effective_to));
  return new;
end $$;

-- ---------------------------------------------------------------- chứng từ gốc của đối thủ
create table kmc.competitor_docs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  competitor text not null check (competitor in ('viet_han','spl','hotion')),
  title text not null,
  doc_no text,
  issued_on date not null,                 -- ngày phát hành báo giá
  valid_until date,                        -- ngày hết hiệu lực (khác ngày phát hành)
  currency text not null default 'VND' check (currency in ('VND','USD','CNY')),
  vat_included boolean,                    -- null = chưa xác định (không mặc định)
  vat_rate numeric check (vat_rate is null or (vat_rate >= 0 and vat_rate <= 0.2)),
  vat_note text,                           -- căn cứ xác nhận VAT (vd: CEO xác nhận 8% ngày ...)
  delivery_terms text,
  payment_terms text,
  adjustment_clause text,                  -- điều khoản điều chỉnh giá: lưu nguyên văn, không tự diễn giải
  copper_series text check (copper_series is null or copper_series ~ '^[a-z0-9_]+$'),
  copper_mode text check (copper_mode is null or copper_mode in ('prev_month_avg','spot','stated')),
  copper_base_value numeric check (copper_base_value is null or copper_base_value > 0),  -- khi chứng từ ghi giá đồng tham chiếu
  copper_base_unit text,
  copper_note text,
  source_kind text not null default 'manual' check (source_kind in ('pdf','image','excel','manual','other')),
  status text not null default 'draft' check (status in ('draft','confirmed','void')),
  confirmed_by uuid references kmc.users(id),
  confirmed_at timestamptz,
  note text,
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (valid_until is null or valid_until >= issued_on),
  check (status <> 'confirmed' or (confirmed_by is not null and confirmed_at is not null)),
  check (vat_included is not true or vat_rate is not null)
);
create index competitor_docs_idx on kmc.competitor_docs (org_id, competitor, issued_on desc);

create table kmc.competitor_doc_files (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  doc_id uuid not null references kmc.competitor_docs(id),
  file_name text not null,
  mime_type text,
  size_bytes int not null check (size_bytes > 0 and size_bytes <= 4194304),
  sha256 text not null,
  bytes bytea not null,
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  unique (doc_id, sha256)
);

create table kmc.competitor_quote_lines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  doc_id uuid not null references kmc.competitor_docs(id),
  line_no int not null,
  spec_text text not null,                 -- quy cách nguyên văn trên chứng từ
  kavix_sku text,                          -- SKU Kavix ghép đúng quy cách (người xác nhận)
  cores int check (cores is null or cores > 0),
  section_mm2 numeric check (section_mm2 is null or section_mm2 > 0),
  shielded boolean,
  fire_rating text,                        -- nguyên văn: F120 / 120PH / 30PH / 180PH ...
  fire_confirmed boolean not null default false,   -- có căn cứ chịu lửa 120 phút cho dòng này
  fire_note text,
  price_kind text not null check (price_kind in ('oem','sale','exw','list','other')),
  raw_price numeric not null check (raw_price > 0),     -- giá ghi nguyên văn (đầu thấp nếu là khoảng)
  raw_price_max numeric check (raw_price_max is null or raw_price_max >= raw_price),
  raw_price_text text,
  currency text check (currency is null or currency in ('VND','USD','CNY')),   -- null = theo chứng từ
  price_unit text not null default 'm' check (price_unit in ('m','roll','km')),
  m_per_roll numeric check (m_per_roll is null or m_per_roll > 0),
  qty numeric,
  qty_unit text,
  vat_included boolean,                    -- null = theo chứng từ
  vat_rate numeric check (vat_rate is null or (vat_rate >= 0 and vat_rate <= 0.2)),
  fx_rate numeric check (fx_rate is null or fx_rate > 0),   -- chỉ khi chứng từ chốt tỷ giá; không có thì dùng chỉ số tỷ giá
  fx_note text,
  materials jsonb not null default '[]' check (jsonb_typeof(materials) = 'array'),   -- định mức: [{material, kg_per_m, series?, source?}]
  fuel_cost_per_m numeric check (fuel_cost_per_m is null or fuel_cost_per_m >= 0),  -- cước nhiên liệu gốc phân bổ VNĐ/m (có căn cứ)
  fuel_note text,
  note text,
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (doc_id, line_no),
  check (price_unit <> 'roll' or m_per_roll is not null),
  check (vat_included is not true or vat_rate is not null)
);
create index competitor_lines_sku_idx on kmc.competitor_quote_lines (org_id, kavix_sku);

-- ---------------------------------------------------------------- chỉ số thị trường (đồng, nhựa, dầu, tỷ giá) có nguồn
create table kmc.market_indices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  series text not null check (series ~ '^[a-z0-9_]+$'),     -- copper_lme, copper_smm, resin_xlpo, resin_silicone, resin_lszh, diesel, fx_usd_vnd ...
  period_kind text not null check (period_kind in ('day','month_avg','week_avg')),
  as_of date not null,                     -- ngày dữ liệu thực (month_avg: ngày 1 của tháng)
  value numeric not null check (value > 0),
  unit text not null,                      -- USD/t, CNY/t, VND/kg, VND/l, VND/USD ...
  source text not null check (length(source) >= 3),
  source_url text,
  note text,
  status text not null default 'active' check (status in ('active','void')),
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  check (period_kind <> 'month_avg' or extract(day from as_of) = 1)
);
create unique index market_indices_one_uq on kmc.market_indices (org_id, series, period_kind, as_of) where status = 'active';

-- ---------------------------------------------------------------- quy tắc giá bán ra từng hãng (có ngày hiệu lực)
create table kmc.competitor_rules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  competitor text not null check (competitor in ('viet_han','spl','hotion')),
  effective_from date not null,
  effective_to date,
  price_kind text not null check (price_kind in ('oem','sale','exw')),   -- loại giá gốc được dùng
  factors jsonb not null,                  -- [{label, k}] nhân đúng một lần sau nội suy
  pass_through jsonb not null,             -- {copper, plastic, fuel}: tỷ lệ chuyển biến động vào giá
  pass_through_confirmed boolean not null default false,
  copper_series text,
  copper_mode text check (copper_mode is null or copper_mode in ('prev_month_avg','spot','stated')),
  note text,
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  check (effective_to is null or effective_to >= effective_from)
);

-- ---------------------------------------------------------------- kết quả so sánh theo tuần (tái hiện được, không trùng)
create table kmc.price_comparison_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  week_start date not null check (extract(isodow from week_start) = 1),
  calc_date date not null,
  trigger text not null check (trigger in ('schedule','manual','data_change')),
  started_by text not null default kmc.current_actor(),
  status text not null default 'running' check (status in ('running','ok','partial','failed')),
  formula_version text not null,
  counts jsonb not null default '{}',
  errors jsonb not null default '[]',
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index price_cmp_runs_idx on kmc.price_comparison_runs (org_id, week_start, started_at desc);

create table kmc.price_comparisons (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  run_id uuid not null references kmc.price_comparison_runs(id),
  week_start date not null,
  calc_date date not null,
  kavix_sku text not null,
  competitor text not null check (competitor in ('viet_han','spl','hotion')),
  line_id uuid not null references kmc.competitor_quote_lines(id),
  doc_id uuid not null references kmc.competitor_docs(id),
  revision int not null default 1,
  is_current boolean not null default true,
  status text not null check (status in ('ok','pending_f120','partial','no_base')),
  kavix_price numeric,
  kavix_policy_id uuid,
  base_low numeric, base_high numeric,     -- giá cơ sở đã chuẩn hóa VNĐ/m chưa VAT (chưa nội suy)
  d_copper numeric, d_plastic numeric, d_fuel numeric,
  interp_low numeric, interp_high numeric,
  factor numeric,
  market_low numeric, market_high numeric, -- giá bán thị trường nội suy VNĐ/m chưa VAT (không làm tròn)
  diff_vnd_low numeric, diff_vnd_high numeric, diff_pct_low numeric, diff_pct_high numeric,
  missing text[] not null default '{}',
  assumptions text[] not null default '{}',
  inputs jsonb not null,
  steps jsonb not null default '[]',
  formula_version text not null,
  inputs_hash text not null,
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  check (market_low is null or market_low > 0)
);
create unique index price_cmp_current_uq on kmc.price_comparisons (org_id, week_start, kavix_sku, competitor, line_id) where is_current;
create index price_cmp_week_idx on kmc.price_comparisons (org_id, week_start desc) where is_current;

-- Kết quả chỉ thêm, không sửa; chỉ được hạ is_current khi có bản tính lại.
create or replace function kmc.price_cmp_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'PRICE_CMP_NO_DELETE' using errcode = '42501'; end if;
  if (to_jsonb(new) - 'is_current') is distinct from (to_jsonb(old) - 'is_current') or (old.is_current = false and new.is_current = true) then
    raise exception 'PRICE_CMP_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger price_cmp_guard before update or delete on kmc.price_comparisons for each row execute function kmc.price_cmp_guard();

-- Chứng từ đã xác nhận: không xóa; mọi sửa dòng hàng ghi nhật ký (cũ → mới) để tính lại có lịch sử.
create or replace function kmc.competitor_edit_log() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'COMPETITOR_NO_DELETE' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
      values (new.org_id, kmc.current_actor(), tg_table_name || '.update', tg_table_name, new.id,
              jsonb_build_object('before', to_jsonb(old) - 'bytes', 'after', to_jsonb(new) - 'bytes'));
  end if;
  return new;
end $$;
create trigger competitor_docs_log before update or delete on kmc.competitor_docs for each row execute function kmc.competitor_edit_log();
create trigger competitor_lines_log before update or delete on kmc.competitor_quote_lines for each row execute function kmc.competitor_edit_log();
create trigger competitor_rules_log before update or delete on kmc.competitor_rules for each row execute function kmc.competitor_edit_log();
create trigger market_indices_log before update or delete on kmc.market_indices for each row execute function kmc.competitor_edit_log();
create trigger competitor_files_nodel before update or delete on kmc.competitor_doc_files for each row execute function kmc.block_mutation();

-- ---------------------------------------------------------------- RLS dữ liệu đối thủ: chỉ tài khoản có quyền intel (theo ID)
do $$ declare t text; begin
  foreach t in array array['competitor_docs','competitor_doc_files','competitor_quote_lines','market_indices','competitor_rules',
                           'price_comparison_runs','price_comparisons'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('create policy intel_only on kmc.%I using ((org_id = kmc.current_org() and kmc.pricing_intel_ok()) or current_user = ''kmc_definer'') with check ((org_id = kmc.current_org() and kmc.pricing_intel_ok()) or current_user = ''kmc_definer'')', t);
    execute format('grant select, insert, update on kmc.%I to kmc_web, kmc_worker, kmc_definer', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- quy tắc mặc định theo chỉ đạo CEO 14/12/2026
-- Việt Hàn: OEM nội suy chưa VAT × 1,05; đồng = bình quân tháng trước (LME).
-- SPL: cột "Giá bán" xuất kho nội suy chưa VAT, không cộng hệ số; nguồn đồng ghi theo từng chứng từ.
-- Hotion: EXW nội suy × 1,03 (nhập khẩu) × 1,05 (phân phối) = 1,0815; đồng tham chiếu SMM. Không có quy tắc 6% cũ trong KMC.
-- Tỷ lệ chuyển biến động = 1 là GIẢ ĐỊNH (pass_through_confirmed = false) cho đến khi CEO xác nhận.
create or replace function kmc.pricing_default_rules(p_org uuid) returns int language plpgsql set search_path = kmc, pg_temp as $$
declare n int := 0;
begin
  if exists (select 1 from kmc.competitor_rules where org_id = p_org) then return 0; end if;
  insert into kmc.competitor_rules (org_id, competitor, effective_from, price_kind, factors, pass_through, copper_series, copper_mode, note, created_by) values
    (p_org, 'viet_han', date '2026-12-14', 'oem', '[{"label":"Phân phối 5% trên giá OEM","k":1.05}]',
     '{"copper":1,"plastic":1,"fuel":1}', 'copper_lme', 'prev_month_avg', 'CEO 14/12/2026: giá bán = OEM nội suy chưa VAT × 1,05', 'system:migration-0060'),
    (p_org, 'spl', date '2026-12-14', 'sale', '[]',
     '{"copper":1,"plastic":1,"fuel":1}', null, null, 'CEO 14/12/2026: dùng cột Giá bán, không cộng hệ số phân phối', 'system:migration-0060'),
    (p_org, 'hotion', date '2026-12-14', 'exw', '[{"label":"Nhập khẩu 3%","k":1.03},{"label":"Phân phối 5% trên giá sau nhập khẩu","k":1.05}]',
     '{"copper":1,"plastic":1,"fuel":1}', 'copper_smm', 'spot', 'CEO 14/12/2026: EXW × 1,03 × 1,05 = 1,0815 (thay quy tắc 6% cũ nếu có)', 'system:migration-0060');
  get diagnostics n = row_count;
  return n;
end $$;
select kmc.pricing_default_rules(id) from kmc.organizations;

-- ---------------------------------------------------------------- lịch tuần (dùng scheduler hiện có: bước pricing trong /api/cron/tick)
-- Lưu ở org_settings để CEO xem/đổi; mặc định 08:00 thứ Hai Asia/Ho_Chi_Minh.
insert into kmc.org_settings (org_id, key, value, updated_by)
select id, 'pricing_f120', '{"weekly":{"isodow":1,"hour":8,"timezone":"Asia/Ho_Chi_Minh"}}'::jsonb, 'system:migration-0060' from kmc.organizations
on conflict (org_id, key) do nothing;
