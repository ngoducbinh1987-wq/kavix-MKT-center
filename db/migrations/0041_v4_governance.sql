-- 0041 (KMC V4.0 P1–P2) — quản trị quy trình. Chỉ THÊM bảng/ràng buộc mới, không đổi dữ liệu cũ. Rollback: db/rollback/0041_down.sql
-- 1) SOP registry + Skill registry: AI không được sửa (chỉ CEO/người dùng/hệ thống seed). SOP quan trọng chỉ 'active' khi CEO duyệt.
-- 2) work_items: nhiệm vụ V4 với 12 trạng thái, bảng chuyển hợp lệ + cổng kiểm soát cưỡng chế bằng trigger (không dựa vào prompt).
-- 3) audit_findings: kết quả kiểm soát độc lập (A12 = "A02 Independent AI Controller" của đặc tả V4), chỉ thêm, không sửa/xóa.
-- Mã nội bộ A12 cho kiểm soát viên để không lẫn với lịch sử Agent A02 cũ (Market Intelligence). Xem docs/v4/DECISIONS.md D-006.

-- ---------------------------------------------------------------- A12 = kiểm soát viên độc lập
alter table kmc.agent_configs drop constraint if exists agent_configs_agent_id_check;
alter table kmc.agent_configs add constraint agent_configs_agent_id_check check (agent_id ~ '^A(0[1-9]|1[012])$');
alter table kmc.tasks drop constraint if exists tasks_agent_id_check;
alter table kmc.tasks add constraint tasks_agent_id_check check (agent_id ~ '^A(0[1-9]|1[012])$|^SYS$');

-- Lượt chạy A01 bằng gói Claude Max (Claude Code trên VPS): ghi token/thời gian, chi phí biên 0 đ (phí gói tính riêng ở Cost Center)
alter table kmc.llm_calls drop constraint if exists llm_calls_mode_check;
alter table kmc.llm_calls add constraint llm_calls_mode_check check (mode in ('real','batch','cache_hit','mock','blocked','subscription'));

create or replace function kmc.v4_actor() returns text language sql stable as $$ select coalesce(current_setting('app.actor', true), '') $$;
alter function kmc.v4_actor() set search_path = kmc, pg_temp;

-- ---------------------------------------------------------------- SOP registry
create table kmc.sops (
  org_id uuid not null references kmc.organizations(id),
  sop_id text not null check (sop_id ~ '^SOP-[0-9]{2}$'),
  version text not null check (version ~ '^[0-9]+\.[0-9]+$'),
  title text not null,
  priority text not null check (priority in ('P0','P1')),
  critical boolean not null default true,
  spec jsonb not null,
  status text not null default 'draft' check (status in ('draft','active','retired')),
  approved_by text,
  approved_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, sop_id, version),
  check (status <> 'active' or not critical or approved_by like 'ceo:%'),
  -- 18 mục bắt buộc của đặc tả §IX
  check (spec ?& array['muc_tieu','pham_vi','kich_hoat','dau_vao','phu_trach','quyen_han','buoc_bat_buoc','buoc_linh_hoat','cong_cu',
                       'cong_kiem_soat','dieu_kien_duyet','kpi_sla','dau_ra','nghiem_thu','ngoai_le','rollback','nhat_ky'])
);
create unique index sops_one_active on kmc.sops (org_id, sop_id) where status = 'active';

create table kmc.skills_registry (
  org_id uuid not null references kmc.organizations(id),
  skill_id text not null check (skill_id ~ '^[a-z0-9-]{3,40}$'),
  version text not null,
  name text not null,
  spec jsonb not null,
  status text not null default 'active' check (status in ('active','retired')),
  created_by text not null,
  created_at timestamptz not null default now(),
  primary key (org_id, skill_id, version),
  -- 8 mục bắt buộc của đặc tả §VII
  check (spec ?& array['pham_vi','dieu_kien_dung','nguon_tin_cay','cong_cu','sop','tieu_chuan_dau_ra','kpi','gioi_han'])
);

-- AI (actor agent:*) không được tạo/sửa SOP, Skill. Chỉ người dùng (user:/ceo:) hoặc seed hệ thống.
create or replace function kmc.v4_registry_guard() returns trigger language plpgsql as $$
begin
  if kmc.v4_actor() like 'agent:%' then
    raise exception 'AI không được sửa % (actor %)', tg_table_name, kmc.v4_actor() using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and tg_table_name = 'sops' then
    if new.spec is distinct from old.spec or new.version is distinct from old.version then
      raise exception 'SOP có phiên bản: thêm phiên bản mới thay vì sửa' using errcode = '42501';
    end if;
    if new.status = 'active' and new.critical and old.status <> 'active' and kmc.v4_actor() not like 'ceo:%' and kmc.v4_actor() not like 'user:%' then
      raise exception 'SOP quan trọng chỉ được kích hoạt khi CEO duyệt' using errcode = '42501';
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;
alter function kmc.v4_registry_guard() set search_path = kmc, pg_temp;
create trigger sops_guard before insert or update on kmc.sops for each row execute function kmc.v4_registry_guard();
create trigger skills_guard before insert or update on kmc.skills_registry for each row execute function kmc.v4_registry_guard();
create trigger sops_no_delete before delete on kmc.sops for each row execute function kmc.block_mutation();

-- ---------------------------------------------------------------- work_items: nhiệm vụ V4, 12 trạng thái
create table kmc.work_items (
  id uuid primary key default gen_random_uuid(),
  code bigint generated always as identity,
  org_id uuid not null references kmc.organizations(id),
  objective_id text not null,                      -- mục tiêu Paperclip (goal id) hoặc mã mục tiêu KMC
  sop_id text not null check (sop_id ~ '^SOP-[0-9]{2}$'),
  title text not null check (length(title) between 3 and 300),
  owner text not null,                             -- agent:A01 | user:<uuid> | sales:<tên>
  priority int not null default 5 check (priority between 1 and 9),
  risk text not null check (risk in ('low','medium','high','critical')),
  inputs jsonb not null default '{}',
  required_output text not null,
  due_at timestamptz not null,
  budget_vnd numeric(12,0) not null default 0 check (budget_vnd >= 0),
  approval_condition text not null default 'none',
  requires_ceo boolean not null default false,
  acceptance_criteria jsonb not null check (jsonb_typeof(acceptance_criteria) = 'array' and jsonb_array_length(acceptance_criteria) > 0),
  fast_track boolean not null default false,       -- luồng rút gọn: chỉ việc rủi ro thấp, không cần CEO
  state text not null default 'BACKLOG' check (state in ('BACKLOG','READY','PLANNING','PENDING_REVIEW','PENDING_APPROVAL','APPROVED',
                                                         'EXECUTING','VERIFYING','COMPLETED','BLOCKED','FAILED','CANCELLED')),
  plan jsonb,
  evidence jsonb not null default '[]' check (jsonb_typeof(evidence) = 'array'),
  acceptance_met boolean not null default false,
  a02_verdict text check (a02_verdict in ('PASS','REVISE','BLOCK')),
  a02_rounds int not null default 0 check (a02_rounds between 0 and 2),
  ceo_approved_by text,
  ceo_override_by text,                            -- CEO cho chạy dù A02 BLOCK (đúng quyền hạn)
  paperclip_issue_id text,
  idempotency_key text not null,
  blocked_reason text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, idempotency_key),
  unique (org_id, paperclip_issue_id),
  check (not fast_track or (risk = 'low' and not requires_ceo))
);
create index work_items_state_idx on kmc.work_items (org_id, state, due_at);

create table kmc.work_item_log (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  work_item_id uuid not null,                      -- không khóa ngoại: dòng đầu được ghi trong trigger BEFORE INSERT
  from_state text,
  to_state text not null,
  actor text not null,
  note text,
  changes jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create trigger work_item_log_no_update before update or delete on kmc.work_item_log for each row execute function kmc.block_mutation();

create or replace function kmc.v4_transition_ok(f text, t text) returns boolean language sql immutable as $$
  select case f
    when 'BACKLOG'          then t in ('READY','CANCELLED')
    when 'READY'            then t in ('PLANNING','BLOCKED','CANCELLED')
    when 'PLANNING'         then t in ('PENDING_REVIEW','PENDING_APPROVAL','APPROVED','BLOCKED','FAILED','CANCELLED')
    when 'PENDING_REVIEW'   then t in ('PLANNING','PENDING_APPROVAL','APPROVED','BLOCKED','CANCELLED')
    when 'PENDING_APPROVAL' then t in ('APPROVED','PLANNING','BLOCKED','CANCELLED')
    when 'APPROVED'         then t in ('EXECUTING','CANCELLED')
    when 'EXECUTING'        then t in ('VERIFYING','FAILED','BLOCKED')
    when 'VERIFYING'        then t in ('COMPLETED','FAILED','EXECUTING')
    when 'BLOCKED'          then t in ('READY','PLANNING','CANCELLED')
    when 'FAILED'           then t in ('READY','CANCELLED')
    else false end
$$;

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
create trigger work_items_guard before insert or update on kmc.work_items for each row execute function kmc.v4_work_item_guard();
create trigger work_items_no_delete before delete on kmc.work_items for each row execute function kmc.block_mutation();

-- ---------------------------------------------------------------- audit_findings (kiểm soát độc lập), chỉ thêm
create table kmc.audit_findings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  work_item_id uuid references kmc.work_items(id),
  subject text not null,                           -- 'work_item' | 'report' | 'budget' | 'weekly' ...
  verdict text not null check (verdict in ('PASS','REVISE','BLOCK','UNAVAILABLE')),
  severity text not null check (severity in ('info','low','medium','high','critical')),
  findings jsonb not null default '[]',
  checked_sources jsonb not null default '[]',     -- dữ liệu gốc đã đọc (bảng, id) — không chỉ báo cáo của A01
  model text,
  cost_vnd numeric(12,2) not null default 0,
  notify_ceo boolean not null default false,
  created_by text not null check (created_by like 'agent:A12%' or created_by like 'system:%'),
  created_at timestamptz not null default now()
);
create index audit_findings_org_idx on kmc.audit_findings (org_id, created_at desc);
create trigger audit_findings_no_update before update or delete on kmc.audit_findings for each row execute function kmc.block_mutation();
create or replace function kmc.v4_finding_guard() returns trigger language plpgsql as $$
begin
  if kmc.v4_actor() like 'agent:%' and kmc.v4_actor() not like 'agent:A12%' then
    raise exception 'chỉ kiểm soát viên độc lập được ghi phát hiện kiểm toán' using errcode = '42501'; end if;
  return new;
end $$;
alter function kmc.v4_finding_guard() set search_path = kmc, pg_temp;
create trigger audit_findings_guard before insert on kmc.audit_findings for each row execute function kmc.v4_finding_guard();

-- ---------------------------------------------------------------- RLS + quyền
do $$ declare t text; begin
  foreach t in array array['sops','skills_registry','work_items','work_item_log','audit_findings'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = ''kmc_definer'') with check (org_id = kmc.current_org() or current_user = ''kmc_definer'')', t);
  end loop;
end $$;
grant select, insert, update on kmc.sops, kmc.skills_registry, kmc.work_items to kmc_web, kmc_worker, kmc_definer;
grant select, insert on kmc.work_item_log, kmc.audit_findings to kmc_web, kmc_worker, kmc_definer;
grant usage on all sequences in schema kmc to kmc_web, kmc_worker, kmc_definer;
grant execute on function kmc.v4_actor(), kmc.v4_transition_ok(text, text) to kmc_web, kmc_worker, kmc_definer;
