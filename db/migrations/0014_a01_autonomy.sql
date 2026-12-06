-- 0014: A01 tự quyết vướng mắc vận hành (CEO 06/12/2026: "CEO chỉ giao mục tiêu").
-- Mỗi quyết định của A01 được ghi lại để CEO xem trong báo cáo, không phải duyệt.
create table kmc.a01_decisions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  task_id uuid references kmc.tasks(id),
  root_id uuid,
  agent_id text,
  level text not null check (level in ('agent','a01','role','ceo')),
  action text not null check (action in ('retry','launch','assign','accept','escalate_ceo','handoff')),
  owner_role text,
  reason text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default clock_timestamp()
);
create index a01_decisions_org_time_idx on kmc.a01_decisions (org_id, created_at desc);
create index a01_decisions_task_idx on kmc.a01_decisions (task_id);
alter table kmc.a01_decisions enable row level security;
alter table kmc.a01_decisions force row level security;
create policy org_isolation on kmc.a01_decisions using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert on kmc.a01_decisions to kmc_web, kmc_worker, kmc_definer;
create trigger a01_decisions_immutable before update or delete on kmc.a01_decisions for each row execute function kmc.block_mutation();
