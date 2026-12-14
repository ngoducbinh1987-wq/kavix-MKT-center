-- Rollback 0061: trả lại thân hàm của 0060 (có lỗi updated_at với market_indices/competitor_rules).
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
