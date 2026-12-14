-- Rollback 0060 (Bảng giá Kavix + So sánh F120). Chỉ chạy khi CEO duyệt.
-- XÓA dữ liệu đối thủ, chỉ số thị trường và kết quả so sánh → sao lưu trước:
--   pg_dump -t kmc.competitor_docs -t kmc.competitor_doc_files -t kmc.competitor_quote_lines -t kmc.market_indices
--           -t kmc.competitor_rules -t kmc.price_comparison_runs -t kmc.price_comparisons -t kmc.pricing_access
-- Giá Kavix (kmc.price_policies) được GIỮ. Bản ở trạng thái 'pending' chuyển về 'draft' trước khi đổi lại ràng buộc.
delete from kmc.org_settings where key = 'pricing_f120';
drop table if exists kmc.price_comparisons;
drop function if exists kmc.price_cmp_guard();
drop table if exists kmc.price_comparison_runs;
drop table if exists kmc.competitor_rules;
drop table if exists kmc.market_indices;
drop table if exists kmc.competitor_quote_lines;
drop table if exists kmc.competitor_doc_files;
drop table if exists kmc.competitor_docs;
drop function if exists kmc.competitor_edit_log();
drop function if exists kmc.pricing_default_rules(uuid);
drop function if exists kmc.pricing_intel_ok();
drop function if exists kmc.pricing_has(text);
drop table if exists kmc.pricing_access;

alter table kmc.price_policies disable trigger price_policies_guard;
update kmc.price_policies set status = 'draft' where status = 'pending';
alter table kmc.price_policies enable trigger price_policies_guard;
alter table kmc.price_policies drop constraint if exists price_policies_status_check;
alter table kmc.price_policies add constraint price_policies_status_check check (status in ('draft','approved','retired','rejected'));
alter table kmc.price_policies drop column if exists submitted_by, drop column if exists submitted_at, drop column if exists decided_note;

-- Trả hàm kiểm soát về bản 0044.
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
