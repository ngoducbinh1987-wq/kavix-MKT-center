-- 0033 (KMC V3.1) — nghiên cứu từ khóa bằng dữ liệu thật của Google Keyword Planner (KeywordPlanIdeaService). Chỉ THÊM.
create table kmc.keyword_ideas (
  org_id uuid not null references kmc.organizations(id),
  text text not null check (length(text) between 1 and 120),
  avg_monthly_searches int, competition text, competition_index int,
  low_bid_vnd numeric(12,2), high_bid_vnd numeric(12,2),
  intent text not null check (intent in ('mua','san_pham','thuong_hieu','dai_ly','khac')),
  relevant boolean not null default false, seed text, source text not null default 'google_keyword_planner',
  fetched_at timestamptz not null default now(),
  primary key (org_id, text)
);
alter table kmc.keyword_ideas enable row level security;
alter table kmc.keyword_ideas force row level security;
create policy org_isolation on kmc.keyword_ideas using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert, update on kmc.keyword_ideas to kmc_web, kmc_worker, kmc_definer;
