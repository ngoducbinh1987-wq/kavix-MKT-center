-- 0130 — Báo giá Sales theo form chung Kavix, báo giá lập ngoài KMC, hợp đồng, hóa đơn MISA (CEO 18/12/2026).
-- Quy tắc CEO: Sales chọn sản phẩm theo giá niêm yết, được chỉnh giá tăng/giảm; giảm tối đa 3% so với giá niêm yết, quá thì quản lý cấp cao
-- (CEO hoặc ID được cấp quyền BoD) duyệt. CRM ghi mọi báo giá, kể cả báo giá Sales lập ngoài rồi gửi Zalo/Messenger.
-- Doanh thu = hóa đơn xuất trên MISA, tính theo ngày hóa đơn (tiền hàng chưa VAT). Sales báo giá rồi chuyển nhà phân phối ra hàng.
-- Chỉ THÊM, tương thích ngược. Rollback: db/rollback/0130_down.sql

-- 1) Cài đặt báo giá (chỉ CEO sửa): ngưỡng giảm Sales tự chốt, hạn báo giá mặc định, thông tin công ty in trên PDF.
insert into kmc.org_settings (org_id, key, value, status, updated_by)
select id, 'sales_quote', '{"max_sales_discount_pct":3,"valid_days":7,"company":{}}'::jsonb, 'approved', 'migration:0130'
  from kmc.organizations
on conflict (org_id, key) do nothing;

create or replace function kmc.sales_settings_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare a text := kmc.current_actor();
begin
  if new.key in ('sales_channels','sales_ai','sales_quote') and (tg_op = 'INSERT' or new.value is distinct from old.value) then
    if a like 'user:%' and exists (select 1 from kmc.users u where 'user:' || u.id::text = a and u.role = 'ceo' and u.status = 'active') then return new; end if;
    if a in ('system:seed','system:migration') and tg_op = 'INSERT' then return new; end if;
    raise exception 'SALES_SETTINGS_CEO_ONLY' using errcode = '42501';
  end if;
  return new;
end $$;

-- Quản lý cấp cao = CEO đang hoạt động hoặc ID có quyền BoD (kmc.pricing_access) còn hiệu lực.
-- SECURITY DEFINER: pricing_access chỉ cho mỗi người đọc dòng của chính mình (0060), nên cần quyền định nghĩa để biết ai là quản lý
-- cấp cao khi gửi thông báo/kiểm duyệt. Chỉ trả true/false, giới hạn trong org hiện tại.
create or replace function kmc.is_senior_manager(p_user uuid) returns boolean language sql stable security definer set search_path = kmc, pg_temp as $$
  select exists (select 1 from kmc.users u where u.id = p_user and u.status = 'active' and u.org_id = kmc.current_org()
                   and (u.role = 'ceo' or exists (select 1 from kmc.pricing_access p where p.org_id = u.org_id and p.user_id = u.id
                                                     and p.scope = 'bod' and p.revoked_at is null)))
$$;
alter function kmc.is_senior_manager(uuid) owner to kmc_definer;
revoke all on function kmc.is_senior_manager(uuid) from public;
grant execute on function kmc.is_senior_manager(uuid) to kmc_web, kmc_worker;

-- 2) Báo giá: thêm nguồn "sales_form" (form chung) và "external" (lập ngoài KMC, chỉ ghi nhận).
alter table kmc.quotes drop constraint if exists quotes_computed_by_check;
alter table kmc.quotes add constraint quotes_computed_by_check check (computed_by in ('policy_engine','sales_manual','sales_form','external'));
alter table kmc.quotes
  add column max_discount_pct numeric(6,2),          -- mức giảm lớn nhất so với giá niêm yết (DB tự tính, không nhận từ app)
  add column sent_channel text check (sent_channel is null or sent_channel in ('zalo','messenger','email','kmc','direct','other')),
  add column external_ref text,                      -- số báo giá Sales tự đánh khi lập ngoài KMC
  add column distributor text,                       -- nhà phân phối ra hàng
  add column outcome_at timestamptz;

-- Mức giảm theo giá niêm yết ĐANG HIỆU LỰC (không tin giá niêm yết app gửi lên). Thiếu giá niêm yết → null.
create or replace function kmc.quote_max_discount(p_org uuid, p_items jsonb, p_on date) returns numeric
language plpgsql stable set search_path = kmc, pg_temp as $$
declare it jsonb; lp numeric; up numeric; d numeric; mx numeric := 0; n int := 0;
begin
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    if coalesce(it->>'sku', '') = '' then return null; end if;
    select (rules->>'price_vnd')::numeric into lp from kmc.price_policies
     where org_id = p_org and kind = 'list_price' and status = 'approved' and sku = it->>'sku'
       and effective_from <= p_on and (effective_to is null or effective_to >= p_on)
     order by effective_from desc limit 1;
    up := nullif(it->>'unit_price', '')::numeric;
    if lp is null or lp <= 0 or up is null then return null; end if;
    d := round((1 - up / lp) * 100, 2);
    mx := greatest(mx, d); n := n + 1;
  end loop;
  return case when n = 0 then null else mx end;
end $$;

create or replace function kmc.quote_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
declare ap kmc.approvals; cv kmc.sales_conversations; bad int; lim numeric; today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  if tg_op = 'UPDATE' and old.status in ('pending_approval','approved')
     and (new.items is distinct from old.items or new.amount_vnd is distinct from old.amount_vnd
          or new.valid_until is distinct from old.valid_until or new.lead_id is distinct from old.lead_id) then
    -- Đổi nội dung thương mại sau khi gửi duyệt → phiếu cũ hết hiệu lực, phải duyệt lại.
    update kmc.approvals set status = 'superseded' where id = old.approval_id and status in ('pending','approved');
    new.status := 'draft'; new.approval_id := null;
  end if;

  -- 0130: mức giảm luôn do DB tính theo giá niêm yết đang hiệu lực.
  if new.computed_by in ('sales_form','external') and (tg_op = 'INSERT' or new.items is distinct from old.items) then
    new.max_discount_pct := kmc.quote_max_discount(new.org_id, new.items, coalesce((new.created_at at time zone 'Asia/Ho_Chi_Minh')::date, today));
  end if;
  if new.computed_by = 'sales_form' and new.status in ('approved','sent') and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    if new.max_discount_pct is null then raise exception 'QUOTE_NO_LIST_PRICE: có mã hàng chưa có giá niêm yết đã duyệt' using errcode = '42501'; end if;
    select * into ap from kmc.approvals where id = new.approval_id;
    if ap.id is null or ap.status not in ('approved','used') or ap.approver_id is null or ap.action_type <> 'price_commit'
       or ap.artifact_hash <> kmc.quote_hash(new.lead_id, new.items, new.amount_vnd, new.valid_until) then
      raise exception 'QUOTE_NOT_APPROVED' using errcode = '42501';
    end if;
    select coalesce((value->>'max_sales_discount_pct')::numeric, 3) into lim from kmc.org_settings where org_id = new.org_id and key = 'sales_quote';
    lim := coalesce(lim, 3);
    if new.max_discount_pct > lim and not kmc.is_senior_manager(ap.approver_id) then
      raise exception 'QUOTE_DISCOUNT_NEEDS_SENIOR: giảm % phần trăm, vượt ngưỡng % phần trăm — cần quản lý cấp cao duyệt', new.max_discount_pct, lim using errcode = '42501';
    end if;
    if not exists (select 1 from kmc.users u where u.id = ap.approver_id and u.status = 'active' and u.role in ('ceo','sales','admin')) then
      raise exception 'QUOTE_APPROVER_INVALID' using errcode = '42501';
    end if;
  end if;

  -- Báo giá do KMC 4.1 quản lý mới qua cổng gửi. Báo giá "external" là bản ghi việc đã xảy ra ngoài KMC: không chặn, chỉ lưu mức giảm để cảnh báo.
  if new.status = 'sent' and (tg_op = 'INSERT' or old.status <> 'sent') and new.computed_by is distinct from 'external'
     and (new.computed_by is not null or new.conversation_id is not null) then
    if new.approval_id is null then raise exception 'QUOTE_NOT_APPROVED' using errcode = '42501'; end if;
    select * into ap from kmc.approvals where id = new.approval_id;
    if ap.status not in ('approved','used') or ap.approver_id is null or ap.action_type <> 'price_commit' then
      raise exception 'QUOTE_NOT_APPROVED' using errcode = '42501';
    end if;
    if ap.artifact_hash <> kmc.quote_hash(new.lead_id, new.items, new.amount_vnd, new.valid_until) then
      raise exception 'QUOTE_CHANGED_AFTER_APPROVAL' using errcode = '42501';
    end if;
    if new.valid_until is null or new.valid_until < today then
      raise exception 'QUOTE_EXPIRED' using errcode = '42501';
    end if;
    if new.computed_by = 'policy_engine' then
      select count(*) into bad from jsonb_array_elements_text(coalesce(new.pricing_snapshot->'policy_ids', '[]')) pid
        left join kmc.price_policies p on p.id = pid::uuid
       where p.id is null or p.status <> 'approved' or p.effective_from > today
          or (p.effective_to is not null and p.effective_to < today);
      if bad > 0 or jsonb_array_length(coalesce(new.pricing_snapshot->'policy_ids', '[]')) = 0 then
        raise exception 'QUOTE_POLICY_CHANGED: chính sách giá đã đổi/hết hiệu lực — tính và duyệt lại' using errcode = '42501';
      end if;
    end if;
    -- Đường giá Heizka/xác minh chỉ khóa báo giá TỰ ĐỘNG (AI/chính sách); báo giá Sales tự lập là người phụ trách quyết định giá.
    if new.conversation_id is not null and new.computed_by not in ('sales_form','sales_manual') then
      select * into cv from kmc.sales_conversations where id = new.conversation_id;
      if cv.pricing_route = 'policy' and new.computed_by is distinct from 'policy_engine' then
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
  if new.status = 'sent' and new.sent_at is null then new.sent_at := now(); end if;
  if new.status in ('accepted','rejected') and (tg_op = 'INSERT' or old.status is distinct from new.status) then new.outcome_at := coalesce(new.outcome_at, now()); end if;
  new.updated_at := now();
  return new;
end $$;

-- Báo giá quá hạn tự chuyển "hết hạn" (chạy trong tick). Báo giá khách đã đồng ý/từ chối giữ nguyên.
create or replace function kmc.expire_quotes() returns int language plpgsql set search_path = kmc, pg_temp as $$
declare n int;
begin
  update kmc.quotes set status = 'expired'
   where status in ('draft','pending_approval','approved','sent') and valid_until is not null
     and valid_until < (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  get diagnostics n = row_count;
  return n;
end $$;

-- 3) Hợp đồng = kmc.orders (đơn đã xác nhận). Thêm số hợp đồng, ngày ký, giá trị ký, nhà phân phối, báo giá gốc.
--    actual_revenue từ nay = tổng tiền hàng (chưa VAT) các hóa đơn MISA gắn với hợp đồng (trigger bên dưới).
alter table kmc.orders
  add column quote_id uuid references kmc.quotes(id),
  add column contract_no text,
  add column signed_at date,
  add column contract_value numeric(16,0) check (contract_value is null or contract_value >= 0),
  add column distributor text,
  add column note text;
create index orders_quote_idx on kmc.orders (quote_id);

-- 4) Hóa đơn (MISA). Nhập tay hoặc dán từ bảng kê MISA. Doanh thu tính theo invoice_date.
create table kmc.invoices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  invoice_series text,                     -- ký hiệu hóa đơn
  invoice_no text not null,
  invoice_date date not null,
  buyer_name text,
  buyer_tax_code text,
  amount_before_vat numeric(16,0) not null check (amount_before_vat >= 0),
  vat_amount numeric(16,0) check (vat_amount is null or vat_amount >= 0),
  total_amount numeric(16,0) check (total_amount is null or total_amount >= 0),
  order_id uuid references kmc.orders(id),
  lead_id uuid references kmc.leads(id),
  status text not null default 'issued' check (status in ('issued','cancelled')),
  source text not null default 'manual' check (source in ('manual','misa_import')),
  note text,
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index invoices_no_uq on kmc.invoices (org_id, coalesce(invoice_series, ''), invoice_no);
create index invoices_date_idx on kmc.invoices (org_id, invoice_date);
create index invoices_order_idx on kmc.invoices (order_id);
alter table kmc.invoices enable row level security;
alter table kmc.invoices force row level security;
create policy org_isolation on kmc.invoices
  using (org_id = kmc.current_org() or current_user = 'kmc_definer')
  with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert, update on kmc.invoices to kmc_web, kmc_worker, kmc_definer;

create or replace function kmc.invoice_touch() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger invoices_touch before update on kmc.invoices for each row execute function kmc.invoice_touch();

create or replace function kmc.invoice_rollup() returns trigger language plpgsql security definer set search_path = kmc, pg_temp as $$
declare ids uuid[];
begin
  ids := array_remove(array[case when tg_op <> 'INSERT' then old.order_id end, case when tg_op <> 'DELETE' then new.order_id end], null);
  update kmc.orders o set actual_revenue = (select sum(i.amount_before_vat) from kmc.invoices i where i.order_id = o.id and i.status = 'issued')
   where o.id = any(ids);
  if tg_op <> 'DELETE' then
    insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
      values (new.org_id, kmc.current_actor(), case when tg_op = 'INSERT' then 'invoice.add' else 'invoice.update' end, 'invoice', new.id,
              jsonb_build_object('no', new.invoice_no, 'date', new.invoice_date, 'amount', new.amount_before_vat, 'order_id', new.order_id, 'status', new.status));
  end if;
  return null;
end $$;
create trigger invoices_rollup after insert or update or delete on kmc.invoices for each row execute function kmc.invoice_rollup();
revoke delete on kmc.invoices from kmc_web, kmc_worker;

insert into kmc.audit_logs (org_id, actor, action, target_type, detail)
  select id, 'system:migration', 'v41.migration', 'schema', '{"migration":"0130_sales_quotes"}'::jsonb from kmc.organizations;
