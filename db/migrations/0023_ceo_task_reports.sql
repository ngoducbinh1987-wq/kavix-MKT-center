-- 0023 (CEO 07/12/2026): mỗi việc CEO giao cho A01 phải có báo cáo trả lời — nhận việc (phương án, hành động,
-- tình trạng, dự kiến xong), báo tiến độ khi chưa xong đúng hẹn, và báo cáo tổng hợp số liệu khi xong.
create table kmc.ceo_assignments (
  task_id uuid primary key references kmc.tasks(id),       -- task A01 "W10:plan"
  org_id uuid not null references kmc.organizations(id),
  request text not null,
  status text not null default 'open' check (status in ('open','done')),
  eta timestamptz,                                          -- A01 hứa xong lúc
  next_report_at timestamptz not null,                      -- lần tự báo cáo kế tiếp
  known_runs int not null default 0,                        -- số chuỗi việc con đã báo (phát hiện việc mới sau khi CEO duyệt)
  report_count int not null default 0,
  reports jsonb not null default '[]',                      -- [{kind, at, title, text}]
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index ceo_assignments_due_idx on kmc.ceo_assignments (status, next_report_at);

alter table kmc.ceo_assignments enable row level security;
alter table kmc.ceo_assignments force row level security;
create policy org_isolation on kmc.ceo_assignments using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert, update on kmc.ceo_assignments to kmc_web, kmc_worker, kmc_definer;
create trigger ceo_assignments_no_delete before delete on kmc.ceo_assignments for each row execute function kmc.block_mutation();
