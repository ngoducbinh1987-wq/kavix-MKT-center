-- Rollback 0048: trả các tin Meta tự tạo về như trước (author_kind 'human', author_ref cũ) và khôi phục trạng thái hội thoại đã lưu.
do $$
declare ceo text;
begin
  select 'user:' || id::text into ceo from kmc.users where role = 'ceo' and status = 'active' order by created_at limit 1;
  if ceo is not null then perform set_config('app.actor', ceo, true); end if;
  update kmc.sales_messages m set author_kind = b.author_kind, author_ref = b.author_ref
    from kmc_meta.v41_0048_backup b where b.kind = 'message' and b.id = m.id;
  update kmc.sales_conversations c set mode = b.mode, handover_at = b.handover_at, handover_reason = b.handover_reason, last_outbound_at = b.last_outbound_at
    from kmc_meta.v41_0048_backup b where b.kind = 'conversation' and b.id = c.id;
  perform set_config('app.actor', '', true);
end $$;
drop table if exists kmc_meta.v41_0048_backup;
