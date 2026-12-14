-- Rollback 0045: khôi phục hàm đối chiếu của 0044 (mọi số có dữ liệu Heizka → Sales quyết giá). Chỉ chạy khi CEO duyệt.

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

