-- 0040 (KMC V3.2) — bộ nhớ điều hành của A01 (Executive Memory). Chỉ THÊM bảng mới.
-- Lưu: quyết định CEO đã chốt, nguyên tắc điều hành, chiến lược đang áp dụng, kết quả thật của từng quyết định, sai lầm + nguyên nhân,
-- bài học, phản hồi Sales/khách, kiến thức mới đã xác minh. Bài học mới ở trạng thái 'candidate' cho tới khi được kiểm chứng.
create table kmc.exec_memory (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  kind text not null check (kind in ('decision','principle','strategy','outcome','mistake','lesson','feedback','knowledge')),
  text text not null check (length(text) between 3 and 2000),
  source text not null check (source in ('ceo','a01','sales','customer','system','web')),
  source_ref text,
  evidence jsonb not null default '[]',
  confidence numeric(3,2) not null default 0.8 check (confidence between 0 and 1),
  status text not null default 'active' check (status in ('candidate','active','retired')),
  task_id uuid references kmc.tasks(id) on delete set null,
  review_at timestamptz,
  outcome text,
  outcome_status text not null default 'pending' check (outcome_status in ('pending','good','bad','mixed','unknown','n/a')),
  hash text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, hash)
);
create index exec_memory_org_kind_idx on kmc.exec_memory (org_id, kind, status, created_at desc);
create index exec_memory_review_idx on kmc.exec_memory (org_id, review_at) where outcome_status = 'pending' and review_at is not null;
alter table kmc.exec_memory enable row level security;
alter table kmc.exec_memory force row level security;
create policy org_isolation on kmc.exec_memory using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert, update on kmc.exec_memory to kmc_web, kmc_worker, kmc_definer;
