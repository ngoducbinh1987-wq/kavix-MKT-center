-- Rollback 0130_sales_quotes. Dữ liệu hóa đơn bị xóa theo bảng — sao lưu kmc.invoices trước khi chạy.
drop trigger if exists invoices_rollup on kmc.invoices;
drop trigger if exists invoices_touch on kmc.invoices;
drop table if exists kmc.invoices;
drop function if exists kmc.invoice_rollup();
drop function if exists kmc.invoice_touch();
drop function if exists kmc.expire_quotes();
alter table kmc.orders drop column if exists quote_id, drop column if exists contract_no, drop column if exists signed_at,
  drop column if exists contract_value, drop column if exists distributor, drop column if exists note;
-- Báo giá sales_form/external đã tạo phải chuyển nguồn trước khi trả ràng buộc cũ.
update kmc.quotes set computed_by = 'sales_manual' where computed_by in ('sales_form','external');
alter table kmc.quotes drop constraint if exists quotes_computed_by_check;
alter table kmc.quotes add constraint quotes_computed_by_check check (computed_by in ('policy_engine','sales_manual'));
alter table kmc.quotes drop column if exists max_discount_pct, drop column if exists sent_channel, drop column if exists external_ref,
  drop column if exists distributor, drop column if exists outcome_at;
drop function if exists kmc.quote_max_discount(uuid, jsonb, date);
drop function if exists kmc.is_senior_manager(uuid);
-- Trả quote_guard và sales_settings_guard về bản 0044.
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
delete from kmc.org_settings where key = 'sales_quote';
