-- Rollback 0042: bỏ view, trả trigger về luật 1 vòng sửa của 0041.
drop view if exists kmc.v4_ads_budget_status;

alter table kmc.work_items drop constraint work_items_a02_rounds_check;
alter table kmc.work_items add constraint work_items_a02_rounds_check check (a02_rounds between 0 and 2) not valid; -- dòng cũ có 3 vòng giữ nguyên (nhật ký không sửa)

create or replace function kmc.v4_work_item_guard() returns trigger language plpgsql as $$
declare a text := kmc.v4_actor();
begin
  if tg_op = 'INSERT' then
    if new.state not in ('BACKLOG','READY') then raise exception 'nhiệm vụ mới phải bắt đầu ở BACKLOG/READY' using errcode = '22023'; end if;
    if new.a02_verdict is not null or new.ceo_approved_by is not null or new.ceo_override_by is not null or new.acceptance_met then
      raise exception 'không được tạo nhiệm vụ kèm sẵn kết quả kiểm soát/duyệt/nghiệm thu' using errcode = '42501'; end if;
    insert into kmc.work_item_log (org_id, work_item_id, from_state, to_state, actor) values (new.org_id, new.id, null, new.state, a);
    return new;
  end if;

  -- Phân quyền theo người thực hiện
  if new.a02_verdict is distinct from old.a02_verdict or new.a02_rounds is distinct from old.a02_rounds then
    if a not like 'agent:A12%' and a not like 'system:%' then raise exception 'chỉ kiểm soát viên độc lập được ghi kết luận kiểm soát' using errcode = '42501'; end if;
  end if;
  if new.ceo_approved_by is distinct from old.ceo_approved_by or new.ceo_override_by is distinct from old.ceo_override_by then
    if a not like 'ceo:%' and a not like 'user:%' then raise exception 'chỉ CEO/người có quyền được duyệt' using errcode = '42501'; end if;
    if new.ceo_approved_by is not null and new.ceo_approved_by not like 'ceo:%' and new.ceo_approved_by not like 'user:%' then
      raise exception 'người duyệt không hợp lệ' using errcode = '42501'; end if;
  end if;
  if a like 'agent:%' and (new.risk is distinct from old.risk or new.requires_ceo is distinct from old.requires_ceo or new.budget_vnd > old.budget_vnd
                           or new.acceptance_criteria is distinct from old.acceptance_criteria or new.sop_id is distinct from old.sop_id
                           or new.fast_track is distinct from old.fast_track) then
    raise exception 'AI không được hạ rủi ro, nâng ngân sách, đổi SOP/tiêu chuẩn nghiệm thu hoặc bỏ cổng duyệt' using errcode = '42501';
  end if;
  if old.state in ('COMPLETED','CANCELLED') and new is distinct from old then
    raise exception 'nhiệm vụ đã đóng (%), không sửa' , old.state using errcode = '22023'; end if;

  if new.state is distinct from old.state then
    if not kmc.v4_transition_ok(old.state, new.state) then
      raise exception 'chuyển trạng thái không hợp lệ % -> %', old.state, new.state using errcode = '22023'; end if;
    -- Vòng phản biện: tối đa 1 lần sửa sau REVISE
    if old.state = 'PENDING_REVIEW' and new.state = 'PLANNING' and (new.a02_verdict is distinct from 'REVISE' or new.a02_rounds > 1) then
      raise exception 'chỉ quay lại PLANNING sau REVISE và tối đa một vòng sửa' using errcode = '22023'; end if;
    if new.state = 'APPROVED' then
      if old.state = 'PLANNING' and not new.fast_track and (new.risk in ('high','critical') or new.requires_ceo) then
        raise exception 'việc rủi ro cao/cần CEO không được đi luồng rút gọn' using errcode = '22023'; end if;
      if new.risk in ('high','critical') and coalesce(new.a02_verdict, '') <> 'PASS' and new.ceo_override_by is null then
        raise exception 'việc rủi ro cao cần kiểm soát độc lập PASS (hoặc CEO quyết) trước khi duyệt' using errcode = '22023'; end if;
      if new.a02_verdict = 'BLOCK' and new.ceo_override_by is null then
        raise exception 'kiểm soát độc lập đã BLOCK' using errcode = '22023'; end if;
      if new.requires_ceo and new.ceo_approved_by is null then
        raise exception 'việc này cần CEO duyệt' using errcode = '22023'; end if;
    end if;
    if new.state = 'COMPLETED' and (jsonb_array_length(new.evidence) = 0 or not new.acceptance_met) then
      raise exception 'chưa có bằng chứng hoặc chưa đạt tiêu chuẩn nghiệm thu: không được COMPLETED' using errcode = '22023'; end if;
    if new.state = 'BLOCKED' and coalesce(length(trim(new.blocked_reason)), 0) = 0 then
      raise exception 'BLOCKED cần lý do' using errcode = '22023'; end if;
    insert into kmc.work_item_log (org_id, work_item_id, from_state, to_state, actor, note)
      values (new.org_id, new.id, old.state, new.state, a, new.blocked_reason);
  else
    insert into kmc.work_item_log (org_id, work_item_id, from_state, to_state, actor, changes)
      values (new.org_id, new.id, old.state, new.state, a, jsonb_build_object('fields', (select jsonb_agg(k) from jsonb_each(to_jsonb(new)) e(k, v) where v is distinct from to_jsonb(old) -> k)));
  end if;
  new.updated_at := now();
  return new;
end $$;
alter function kmc.v4_work_item_guard() set search_path = kmc, pg_temp;
alter function kmc.v4_work_item_guard() set search_path = kmc, pg_temp;
