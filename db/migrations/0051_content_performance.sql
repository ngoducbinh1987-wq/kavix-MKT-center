-- 0051 — Học từ số liệu từng bài đăng (CEO duyệt 14/12/2026 07:43): web kavix.vn + trang Facebook Kavix Việt Nam.
-- content_units: mỗi bài đã đăng (lấy từ chính kavix.vn và trang Facebook, kể cả bài không do KMC viết) + đặc điểm bài (đo bằng code).
-- content_metrics: số liệu theo bài. Web = số theo ngày (GSC, GA4); Facebook = số cộng dồn tại ngày đọc (lifetime).
-- content_scores: điểm sau 7 và 28 ngày so với trung vị các bài cùng kênh (100 = ngang trung vị).
-- Bài học từ số liệu dùng bảng kmc.lessons sẵn có (source = 'performance', scope = 'channel:website' | 'channel:facebook').
create table if not exists kmc.content_units (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  channel text not null check (channel in ('website','facebook')),
  external_id text not null,
  url text,
  title text not null default '',
  published_at timestamptz not null,
  features jsonb not null default '{}',
  text_len int not null default 0,
  content_item_id uuid references kmc.content_items(id),
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, channel, external_id)
);
create table if not exists kmc.content_metrics (
  org_id uuid not null references kmc.organizations(id),
  unit_id uuid not null references kmc.content_units(id) on delete cascade,
  date date not null,
  metric text not null,
  value numeric not null,
  kind text not null check (kind in ('daily','lifetime')),
  source_ref text not null,
  synced_at timestamptz not null default now(),
  primary key (unit_id, date, metric)
);
create table if not exists kmc.content_scores (
  org_id uuid not null references kmc.organizations(id),
  unit_id uuid not null references kmc.content_units(id) on delete cascade,
  window_days int not null check (window_days in (7, 28)),
  metrics jsonb not null,
  score numeric,
  n_peers int not null,
  scored_at timestamptz not null default now(),
  primary key (unit_id, window_days)
);
create index if not exists content_units_channel_pub on kmc.content_units (org_id, channel, published_at desc);

do $$ declare t text; begin
  foreach t in array array['content_units','content_metrics','content_scores'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('drop policy if exists org_isolation on kmc.%I', t);
    execute format('create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = ''kmc_definer'') with check (org_id = kmc.current_org() or current_user = ''kmc_definer'')', t);
    execute format('grant select, insert, update, delete on kmc.%I to kmc_worker, kmc_definer', t);
    execute format('grant select on kmc.%I to kmc_web', t);
  end loop;
end $$;

alter table kmc.lessons drop constraint lessons_source_check;
alter table kmc.lessons add constraint lessons_source_check check (source in ('won','lost','sample_feedback','quote_feedback','qa','ceo','sales','performance'));
alter table kmc.reports drop constraint reports_report_type_check;
alter table kmc.reports add constraint reports_report_type_check check (report_type in ('ceo_daily','ceo_weekly','market','kpi','ads_weekly','ads_monthly','content_monthly'));
