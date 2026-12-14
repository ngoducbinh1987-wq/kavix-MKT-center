-- 0045 — KMC 4.1: thu hẹp khóa giá Heizka theo quyết định CEO 13/12/2026 16:18
-- ("Chỉ khóa các account có giao dịch với Heizka, các data chưa phát sinh giao dịch với Heizka thì vẫn báo giá bình thường").
-- Có giao dịch = số/MST trong kmc.customer_exclusions (danh sách đã mua Heizka), hoặc khách trong customer_master có
-- heizka_status nằm trong danh sách CEO khai báo ở org_settings 'sales_ai'.heizka_transacted_statuses (mặc định rỗng).
-- Data Heizka chỉ ở mức chăm sóc/telesale/báo giá (chưa giao dịch) → báo giá theo chính sách như khách thường.
-- Vẫn giữ: trùng tên công ty với khách đã giao dịch nhưng khác số/MST → verify_first; không đủ thông tin đối chiếu → verify_first.
-- Rollback: db/rollback/0045_down.sql (khôi phục hàm của 0044).

create or replace function kmc.sales_check_pricing_route(p_conv uuid, p_phone text, p_tax text, p_company text) returns text
language plpgsql security definer set search_path = kmc, pg_temp as $$
declare v_phone text := kmc.norm_phone(p_phone); v_tax text := nullif(regexp_replace(coalesce(p_tax, ''), '\s', '', 'g'), '');
        v_co text := kmc.norm_company(p_company); v_route text; v_org uuid; v_st text[];
begin
  select org_id into v_org from kmc.sales_conversations where id = p_conv and org_id = kmc.current_org();
  if v_org is null then raise exception 'CONVERSATION_NOT_FOUND' using errcode = 'P0002'; end if;
  select coalesce(array(select lower(trim(x)) from jsonb_array_elements_text(s.value->'heizka_transacted_statuses') x), '{}')
    into v_st from kmc.org_settings s where s.org_id = v_org and s.key = 'sales_ai';
  v_st := coalesce(v_st, '{}');
  if v_phone is null and v_tax is null and v_co is null then
    v_route := 'verify_first';
  elsif exists (select 1 from kmc.customer_exclusions e where ((v_phone is not null and e.phone = v_phone) or (v_tax is not null and e.tax_code = v_tax)))
     or exists (select 1 from kmc.customer_master m where m.org_id = v_org and lower(trim(m.heizka_status)) = any(v_st)
                 and ((v_phone is not null and m.phone = v_phone) or (v_tax is not null and m.tax_code = v_tax))) then
    v_route := 'sales_decides';
  elsif v_co is not null and length(v_co) >= 4 and (
        exists (select 1 from kmc.customer_exclusions e where kmc.norm_company(e.company) = v_co)
     or exists (select 1 from kmc.customer_master m where m.org_id = v_org and lower(trim(m.heizka_status)) = any(v_st) and kmc.norm_company(m.company) = v_co)) then
    v_route := 'verify_first';
  elsif v_phone is null and v_tax is null then
    v_route := 'verify_first';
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

insert into kmc.audit_logs (org_id, actor, action, target_type, detail)
  select id, 'system:migration', 'v41.migration', 'schema', '{"migration":"0045_v41_heizka_transacted"}'::jsonb from kmc.organizations;
