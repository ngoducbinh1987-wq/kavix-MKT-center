-- 0043 — V4: sự kiện SOP (code phát hiện, 0 đ AI) chờ n8n N08 chuyển tới Paperclip đánh thức A01; chống trùng theo khóa.
-- Rollback: db/rollback/0043_down.sql

create table kmc.v4_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  event text not null check (event ~ '^E-[A-Z0-9-]+$'),
  dedupe_key text not null,
  sop text[] not null,
  summary text not null check (length(summary) between 5 and 1000),
  payload jsonb not null default '{}',
  attempts int not null default 0,
  delivered_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (org_id, dedupe_key)
);
create index v4_events_pending_idx on kmc.v4_events (org_id, created_at) where delivered_at is null;
alter table kmc.v4_events enable row level security;
alter table kmc.v4_events force row level security;
create policy org_isolation on kmc.v4_events using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert, update on kmc.v4_events to kmc_web, kmc_worker, kmc_definer;
