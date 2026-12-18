-- 0131 — Quyền riêng "quản lý cấp cao duyệt báo giá" (quote_senior), tách khỏi BoD (CEO 18/12/2026: quản lý cấp cao = CEO + anh Giang).
-- BoD (0060) còn cho ban hành bảng giá niêm yết; quote_senior CHỈ cho duyệt báo giá Sales giảm quá ngưỡng. Rollback: db/rollback/0131_down.sql
alter table kmc.pricing_access drop constraint pricing_access_scope_check;
alter table kmc.pricing_access add constraint pricing_access_scope_check check (scope in ('intel','bod','quote_senior'));

create or replace function kmc.is_senior_manager(p_user uuid) returns boolean language sql stable security definer set search_path = kmc, pg_temp as $$
  select exists (select 1 from kmc.users u where u.id = p_user and u.status = 'active' and u.org_id = kmc.current_org()
                   and (u.role = 'ceo' or exists (select 1 from kmc.pricing_access p where p.org_id = u.org_id and p.user_id = u.id
                                                     and p.scope in ('bod','quote_senior') and p.revoked_at is null)))
$$;
alter function kmc.is_senior_manager(uuid) owner to kmc_definer;
revoke all on function kmc.is_senior_manager(uuid) from public;
grant execute on function kmc.is_senior_manager(uuid) to kmc_web, kmc_worker;
