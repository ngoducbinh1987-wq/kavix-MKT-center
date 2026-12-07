-- 0028 (KMC V2.3, 07/12/2026)
-- 1) A01 lập kế hoạch nhiều cấp: chiến lược 90 ngày (quarter), kế hoạch tháng, tuần, ngày — cùng bảng kmc.plans.
-- 2) A02 tình báo thị trường: mỗi tín hiệu có nguồn, thời gian, độ tin cậy, đề xuất hành động, người phụ trách, hạn.
-- 3) Sổ mâu thuẫn thông số Catalogue ↔ MES: không agent nào được tự chọn giá trị khi còn mâu thuẫn.
-- 4) Tách dữ liệu thử nghiệm: leads.is_test (KPI kinh doanh không tính lead thử).
-- 5) Đánh giá năng lực thực chiến (đầu ra AI thật, giám khảo độc lập) lưu riêng với bài kiểm tra quy tắc.
-- 6) Xác minh doanh nghiệp bằng đối chiếu nguồn đăng ký (không chỉ MST đúng định dạng).

alter table kmc.plans drop constraint plans_period_check;
alter table kmc.plans add constraint plans_period_check check (period in ('quarter','month','week','day'));
alter table kmc.plans add column narrative text;

alter table kmc.leads add column is_test boolean not null default false;
create function kmc.lead_mark_test() returns trigger language plpgsql set search_path = pg_catalog, kmc as $$
begin
  if coalesce(new.contact_name,'') ~* '^(test|kmc)' or coalesce(new.need,'') ~* '(thử kết nối|\mtest\M)'
     or coalesce(new.contact_email,'') ~* '@(example|test)\.' or coalesce(new.source,'') ~* '(test|integration|kmc_check)' then
    new.is_test := true;
  end if;
  return new;
end $$;
create trigger leads_mark_test before insert on kmc.leads for each row execute function kmc.lead_mark_test();
update kmc.leads set is_test = true
 where coalesce(contact_name,'') ~* '^(test|kmc)' or coalesce(need,'') ~* '(thử kết nối|\mtest\M)' or coalesce(contact_email,'') ~* '@(example|test)\.'
    or coalesce(source,'') ~* '(test|integration|kmc_check)';

alter table kmc.agent_evals add column kind text not null default 'rule' check (kind in ('rule','practical'));

alter table kmc.companies add column verify_method text check (verify_method in ('registry_web','manual','import_verified'));
alter table kmc.companies add column verify_attempts int not null default 0;
alter table kmc.companies add column verify_last_at timestamptz;

create table kmc.market_signals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  kind text not null check (kind in ('project','tender','contractor','distributor','competitor','price','regulation','demand')),
  title text not null check (length(title) between 3 and 240),
  summary text not null check (length(summary) between 10 and 1200),
  province text,
  segment text,
  product_line text check (product_line in ('F120','HOMESAFE','CTRL')),
  source_url text not null check (source_url ~ '^https?://'),
  source_host text not null,
  published_on date,
  observed_at timestamptz not null default now(),
  confidence numeric(3,2) not null check (confidence between 0 and 1),
  confidence_basis text not null,
  action text not null check (length(action) between 5 and 400),
  route_agent text not null check (route_agent in ('A01','A03','A07','A09')),
  due_at timestamptz not null,
  status text not null default 'new' check (status in ('new','in_progress','done','dismissed','expired')),
  outcome text,
  linked_type text,
  linked_id uuid,
  scan_task_id uuid references kmc.tasks(id),
  rule_version text not null,
  hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, hash)
);
create index market_signals_open_idx on kmc.market_signals (org_id, route_agent, status, due_at);
create index market_signals_geo_idx on kmc.market_signals (org_id, province, segment);

create table kmc.spec_conflicts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  sku text not null,
  field text not null,
  catalog_value text,
  mes_value text,
  catalog_ref text not null,
  mes_ref text not null,
  severity text not null check (severity in ('high','medium','low')),
  status text not null default 'open' check (status in ('open','resolved')),
  decided_value text,
  decided_source text check (decided_source in ('catalog','mes','other')),
  decided_by text,
  decided_at timestamptz,
  note text,
  rule_version text not null,
  detected_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (org_id, sku, field),
  check (status = 'open' or (decided_value is not null and decided_by is not null and decided_at is not null))
);

do $$ declare t text; begin
  foreach t in array array['market_signals','spec_conflicts'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format($p$create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = 'kmc_definer') with check (org_id = kmc.current_org() or current_user = 'kmc_definer')$p$, t);
    execute format('grant select, insert, update on kmc.%I to kmc_web, kmc_worker, kmc_definer', t);
    execute format('create trigger %I before delete on kmc.%I for each row execute function kmc.block_mutation()', t || '_no_delete', t);
  end loop;
end $$;

-- A01 ghi lại chẩn đoán KPI và việc lập kế hoạch.
alter table kmc.a01_decisions drop constraint a01_decisions_action_check;
alter table kmc.a01_decisions add constraint a01_decisions_action_check check (action in
  ('retry','launch','assign','accept','escalate_ceo','handoff','publish','cost_cut','cost_restore','delegate','retire','diagnose','plan'));
