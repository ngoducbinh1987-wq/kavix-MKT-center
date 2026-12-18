-- Rollback 0131: xóa quyền quote_senior (check cũ không nhận) rồi trả check + hàm về bản 0130.
delete from kmc.pricing_access where scope = 'quote_senior';
alter table kmc.pricing_access drop constraint pricing_access_scope_check;
alter table kmc.pricing_access add constraint pricing_access_scope_check check (scope in ('intel','bod'));
create or replace function kmc.is_senior_manager(p_user uuid) returns boolean language sql stable security definer set search_path = kmc, pg_temp as $$
  select exists (select 1 from kmc.users u where u.id = p_user and u.status = 'active' and u.org_id = kmc.current_org()
                   and (u.role = 'ceo' or exists (select 1 from kmc.pricing_access p where p.org_id = u.org_id and p.user_id = u.id
                                                     and p.scope = 'bod' and p.revoked_at is null)))
$$;
