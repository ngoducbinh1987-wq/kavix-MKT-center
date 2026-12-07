-- 0019 KMC 2.0 Shared Intelligence: tài liệu mới tự có mảng + mức xác minh theo loại và trạng thái (code cũ không phải sửa).
create or replace function kmc.knowledge_defaults() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if tg_op = 'INSERT' and new.domain = 'product' then
    new.domain := case
      when new.doc_type in ('tech_note','material_note','datasheet') then 'technical'
      when new.doc_type in ('policy','guideline','price_list') then 'policy'
      when new.doc_type in ('web_snapshot','market_note') then 'market'
      when new.doc_type = 'competitor_note' then 'competitor'
      when new.doc_type = 'sales_note' then 'sales'
      when new.doc_type = 'lesson' then 'lesson'
      else 'product' end;
  end if;
  -- Chỉ tài liệu đã duyệt mới là "đã xác minh"; bị từ chối/hết hạn thì không còn xác minh.
  if new.status = 'approved' and new.verification = 'unverified' then new.verification := 'verified'; end if;
  if new.status in ('rejected','expired') then new.verification := 'unverified'; end if;
  return new;
end $$;
create trigger knowledge_defaults before insert or update of status, doc_type on kmc.knowledge_docs for each row execute function kmc.knowledge_defaults();
update kmc.knowledge_docs set domain = 'technical' where doc_type in ('tech_note','material_note') and domain <> 'technical';
