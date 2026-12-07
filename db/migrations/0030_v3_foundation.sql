-- 0030 (KMC V3.0) — chỉ THÊM bảng/hàm/ràng buộc rộng hơn. Không xóa, không đổi nghĩa dữ liệu cũ: mã A01–A11 giữ nguyên trong tasks, llm_calls, agent_configs.
-- Bản V2.3 chạy bình thường trên schema này (tương thích ngược). Rollback: db/rollback/0030_down.sql.

-- 1) 7 vị trí V3 + ánh xạ 11 mã nhân sự cũ (mỗi mã thuộc đúng một vị trí).
create table kmc.positions (
  id text not null check (id ~ '^P[1-7]$'),
  org_id uuid not null references kmc.organizations(id),
  name text not null, mission text not null,
  reports_to text, sort int not null,
  month_cap_vnd numeric(14,2) not null check (month_cap_vnd >= 0),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (org_id, id)
);
create table kmc.position_members (
  org_id uuid not null, position_id text not null, agent_id text not null check (agent_id ~ '^A(0[1-9]|1[01])$'),
  primary key (org_id, agent_id),
  foreign key (org_id, position_id) references kmc.positions (org_id, id)
);

-- 2) Liên kết hệ ngoài (Paperclip agent/goal/issue, n8n workflow) ↔ đối tượng KMC.
create table kmc.external_links (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  system text not null check (system in ('paperclip','n8n')),
  kind text not null, external_id text not null, local_ref text not null,
  meta jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, system, kind, external_id)
);
create index external_links_local_idx on kmc.external_links (org_id, system, kind, local_ref);

-- 3) Nhịp Paperclip: mỗi run_id xử lý đúng một lần.
create table kmc.orchestrator_heartbeats (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  run_id text not null, position_id text, issue_id text,
  status text not null default 'running' check (status in ('running','done','failed','ignored')),
  tasks_run int not null default 0, detail jsonb not null default '{}',
  started_at timestamptz not null default now(), ended_at timestamptz,
  unique (org_id, run_id)
);
create index orchestrator_heartbeats_time_idx on kmc.orchestrator_heartbeats (org_id, started_at desc);

-- 4) Nhật ký workflow tự động (n8n): kết quả từng lần chạy, chống trùng theo (workflow, execution_id).
create table kmc.automation_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  workflow_key text not null check (workflow_key ~ '^N[0-9]{2}$'), execution_id text not null,
  status text not null check (status in ('success','partial','error')),
  items_in int not null default 0, items_new int not null default 0, items_dup int not null default 0, items_rejected int not null default 0,
  error text, detail jsonb not null default '{}', created_at timestamptz not null default now(),
  unique (org_id, workflow_key, execution_id)
);
create index automation_runs_time_idx on kmc.automation_runs (org_id, workflow_key, created_at desc);

-- 5) Trang đang theo dõi (đối thủ, quy chuẩn): chỉ phát tín hiệu khi nội dung đổi (so hash, 0 đồng AI).
create table kmc.watched_pages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  url text not null check (url ~ '^https?://'), label text not null, kind text not null check (kind in ('competitor','regulation','feed','own_site')),
  enabled boolean not null default true,
  last_hash text, last_text text, last_checked_at timestamptz, last_changed_at timestamptz, last_error text, fail_count int not null default 0,
  created_by text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, url)
);

-- 6) Bộ nhớ dùng chung: một nhân sự nghiên cứu, nhân sự khác dùng lại. Luôn có nguồn, ngày, trạng thái xác minh, hạn dùng.
create table kmc.shared_findings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  topic text not null, topic_norm text not null,
  fact text not null check (length(fact) between 8 and 1200),
  source_url text not null check (source_url ~ '^https?://'), source_title text,
  captured_at timestamptz not null, expires_at timestamptz not null,
  verification text not null default 'unverified' check (verification in ('unverified','verified','rejected')),
  found_by text not null, task_id uuid references kmc.tasks(id),
  reuse_count int not null default 0, last_used_at timestamptz,
  hash text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, hash)
);
create index shared_findings_topic_idx on kmc.shared_findings (org_id, topic_norm, expires_at);

-- 7) Quyền, RLS bắt buộc.
do $$ declare t text; begin
  foreach t in array array['positions','position_members','external_links','orchestrator_heartbeats','automation_runs','watched_pages','shared_findings'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format($p$create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer')$p$, t);
    execute format('grant select, insert, update on kmc.%I to kmc_web, kmc_worker, kmc_definer', t);
    execute format('create trigger %I before delete on kmc.%I for each row execute function kmc.block_mutation()', t || '_no_delete', t);
  end loop;
end $$;

-- 8) Dữ liệu nền: 7 vị trí (tổng trần tháng = 2.000.000 đ CEO đã duyệt; trần cứng ai:month/ai:day của V2.3 vẫn giữ).
create function kmc.v3_seed_positions(p_org uuid) returns void language sql set search_path = kmc, pg_temp as $f$
insert into kmc.positions (org_id, id, name, mission, reports_to, sort, month_cap_vnd)
select p_org, x.id, x.name, x.mission, x.rep, x.sort, x.cap from (values
  ('P1','CMO AI','Chuyển mục tiêu CEO thành kế hoạch, giao việc, giữ ngân sách, chịu trách nhiệm kết quả; báo CEO theo ngoại lệ.', null, 1, 300000),
  ('P2','Market Intelligence','Phát hiện dự án, gói thầu, biến động đối thủ, quy chuẩn có nguồn; biến thành cơ hội giao đúng người.', 'P1', 2, 250000),
  ('P3','Lead & Channel Development','Tìm, xác minh, chấm điểm đại lý và nhà thầu; chuẩn bị phương án tiếp cận cho Sales; không tự liên hệ khách.', 'P1', 3, 400000),
  ('P4','Content & SEO','Bài kỹ thuật chuyên sâu, SEO và chuyển đổi trên kavix.vn.', 'P1', 4, 600000),
  ('P5','Brand & Growth','Tái sử dụng nội dung đa kênh, nhận diện thương hiệu, đo chiến dịch; chỉ soạn nháp ngoài kavix.vn.', 'P1', 5, 150000),
  ('P6','Technical Expert','Trả lời kỹ thuật từ MES (chỉ đọc), quản trị claim và kiến thức sản phẩm.', 'P1', 6, 150000),
  ('P7','Performance & QA','Kiểm chất lượng, KPI, chi phí trên mỗi kết quả; chặn đầu ra chưa đạt.', 'P1', 7, 150000)
) x(id, name, mission, rep, sort, cap) on conflict do nothing;
insert into kmc.position_members (org_id, position_id, agent_id)
select p_org, x.p, x.a from (values ('P1','A01'),('P2','A02'),('P3','A07'),('P3','A09'),('P4','A03'),('P4','A04'),('P5','A05'),('P5','A06'),('P5','A08'),('P6','A11'),('P7','A10')) x(p, a) on conflict do nothing;
$f$;
revoke all on function kmc.v3_seed_positions(uuid) from public;
grant execute on function kmc.v3_seed_positions(uuid) to kmc_definer;
select kmc.v3_seed_positions(id) from kmc.organizations;

-- 9) Mục tiêu thử nghiệm V3 (tuần): mở rộng danh sách chỉ số và nguồn 'ceo_v3'.
alter table kmc.goals drop constraint goals_metric_check;
alter table kmc.goals add constraint goals_metric_check check (metric in ('companies_verified','leads_new','leads_qualified','quotes_sent','samples_sent',
  'orders_won','revenue_vnd','articles_published','ai_cost_vnd','dealers_sourced','contractors_sourced','opportunities','market_reports'));

-- 10) Xác minh qua API tra cứu MST (n8n, không AI).
alter table kmc.companies drop constraint companies_verify_method_check;
alter table kmc.companies add constraint companies_verify_method_check check (verify_method in ('registry_web','manual','import_verified','registry_api'));

-- 11) Nhận việc theo nhóm mã nhân sự (nhịp của từng vị trí). Cùng khóa SKIP LOCKED + lease với claim_next_task nên không bao giờ chạy trùng.
create function kmc.claim_next_task_for(p_worker text, p_lease_seconds int, p_agents text[])
returns setof kmc.tasks language sql security definer set search_path = kmc, pg_temp as $$
  with c as (
    select t.id from kmc.tasks t
     where t.status = 'queued' and t.next_run_at <= now() and not t.cancel_requested and t.agent_id = any(p_agents)
       and not exists (select 1 from kmc.task_dependencies d join kmc.tasks p on p.id = d.depends_on_id where d.task_id = t.id and p.status <> 'succeeded')
       and not exists (select 1 from kmc.control_flags f where f.org_id = t.org_id and f.scope = 'all' and f.active)
     order by t.priority, t.created_at for update of t skip locked limit 1)
  update kmc.tasks t set status = 'running', attempts = t.attempts + 1, lease_owner = p_worker,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds), heartbeat_at = now(), started_at = coalesce(t.started_at, now())
    from c where t.id = c.id returning t.*
$$;
alter function kmc.claim_next_task_for(text,int,text[]) owner to kmc_definer;
revoke all on function kmc.claim_next_task_for(text,int,text[]) from public;
grant execute on function kmc.claim_next_task_for(text,int,text[]) to kmc_worker;

-- 12) Hiệu suất theo vị trí và chi phí trên mỗi kết quả (chỉ đọc, theo RLS của người gọi).
create view kmc.v3_position_performance with (security_invoker = true) as
select p.org_id, p.id position_id, p.name, p.sort, p.month_cap_vnd,
       (select string_agg(m.agent_id, ', ' order by m.agent_id) from kmc.position_members m where m.org_id = p.org_id and m.position_id = p.id) agents,
       (select count(*) from kmc.tasks t join kmc.position_members m on m.org_id = t.org_id and m.agent_id = t.agent_id where m.org_id = p.org_id and m.position_id = p.id and t.status = 'succeeded' and t.updated_at > now() - interval '30 days')::int done_30d,
       (select count(*) from kmc.tasks t join kmc.position_members m on m.org_id = t.org_id and m.agent_id = t.agent_id where m.org_id = p.org_id and m.position_id = p.id and t.status in ('failed','blocked') and t.updated_at > now() - interval '30 days')::int stuck_30d,
       (select coalesce(sum(l.cost_vnd),0) from kmc.llm_calls l join kmc.position_members m on m.org_id = l.org_id and m.agent_id = l.agent_id where m.org_id = p.org_id and m.position_id = p.id and l.created_at >= date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh') cost_month,
       (select coalesce(sum(l.cost_vnd),0) from kmc.llm_calls l join kmc.position_members m on m.org_id = l.org_id and m.agent_id = l.agent_id where m.org_id = p.org_id and m.position_id = p.id and l.error_code is not null and l.created_at >= date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh') waste_month
  from kmc.positions p;
grant select on kmc.v3_position_performance to kmc_web, kmc_worker;
