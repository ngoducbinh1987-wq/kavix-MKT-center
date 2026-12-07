-- 0027 (CEO 07/12/2026): trao đổi công việc dạng chat trong KMC.
-- Mỗi việc CEO giao là một cuộc trao đổi với A01 (báo cáo của A01 hiện trong đó, CEO trả lời/bổ sung thông tin, A01 xử lý tiếp).
-- Agent nào vướng mắc cần CEO → nhắn vào cuộc trao đổi của việc đó (hoặc cuộc trao đổi riêng của Agent đó).
create table kmc.threads (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  subject text not null,
  kind text not null check (kind in ('assignment','agent','general')),
  task_id uuid references kmc.tasks(id),          -- việc CEO giao đầu tiên của cuộc trao đổi (kind = assignment)
  agent_id text,                                   -- kind = agent: cuộc trao đổi riêng của một Agent
  status text not null default 'open' check (status in ('open','closed')),
  awaiting text check (awaiting in ('ceo','agent')),  -- ai đang phải trả lời
  ceo_unread int not null default 0,
  created_by text not null,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create unique index threads_task_uq on kmc.threads (org_id, task_id) where task_id is not null;
create unique index threads_agent_uq on kmc.threads (org_id, agent_id) where kind = 'agent';
create index threads_recent_idx on kmc.threads (org_id, last_message_at desc);

create table kmc.thread_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  thread_id uuid not null references kmc.threads(id),
  author text not null,                            -- 'user:<uuid>' | 'agent:A01' …
  kind text not null default 'text' check (kind in ('text','report','question','system')),
  body text not null check (length(body) between 1 and 12000),
  ref_task_id uuid references kmc.tasks(id),       -- việc mà tin nhắn nói tới (vướng mắc, báo cáo)
  meta jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index thread_messages_thread_idx on kmc.thread_messages (thread_id, created_at);

alter table kmc.ceo_assignments add column thread_id uuid references kmc.threads(id);

alter table kmc.threads enable row level security;
alter table kmc.threads force row level security;
create policy org_isolation on kmc.threads using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
alter table kmc.thread_messages enable row level security;
alter table kmc.thread_messages force row level security;
create policy org_isolation on kmc.thread_messages using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert, update on kmc.threads to kmc_web, kmc_worker, kmc_definer;
grant select, insert on kmc.thread_messages to kmc_web, kmc_worker, kmc_definer;
create trigger threads_no_delete before delete on kmc.threads for each row execute function kmc.block_mutation();
create trigger thread_messages_no_change before update or delete on kmc.thread_messages for each row execute function kmc.block_mutation();
