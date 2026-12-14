-- 0061 (14/12/2026): sửa trigger nhật ký sửa dữ liệu đối thủ.
-- Lỗi 0060: kmc.competitor_edit_log() gán new.updated_at cho mọi bảng, nhưng market_indices và competitor_rules
-- không có cột updated_at → hủy/thay chỉ số và đóng quy tắc cũ báo lỗi "record new has no field updated_at".
-- Sửa: chỉ đặt updated_at khi bảng có cột đó. Không đổi dữ liệu, không đổi quyền.
create or replace function kmc.competitor_edit_log() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'COMPETITOR_NO_DELETE' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' then
    if to_jsonb(new) ? 'updated_at' then
      new := jsonb_populate_record(new, jsonb_build_object('updated_at', now()));
    end if;
    insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail)
      values (new.org_id, kmc.current_actor(), tg_table_name || '.update', tg_table_name, new.id,
              jsonb_build_object('before', to_jsonb(old) - 'bytes', 'after', to_jsonb(new) - 'bytes'));
  end if;
  return new;
end $$;
