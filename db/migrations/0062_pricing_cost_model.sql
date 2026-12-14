-- 0062 Bảng giá theo mô hình Excel CEO duyệt 14/12/2026 (So sanh gia KAVIX - Hotion - Viet Han - SPL - 300km).
-- Tham số mô hình (định mức MES, giá vật tư, overhead, khấu hao, báo giá đối thủ, mốc thị trường) lưu theo phiên bản, chỉ thêm.
-- Kết quả tính (tuần/thủ công) lưu snapshot đầu vào + bảng kết quả. Cả hai chỉ cho ID có quyền 'intel' (RLS như 0060).
create table kmc.pricing_model_params (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  version int not null,
  params jsonb not null,
  note text not null default '',
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  unique (org_id, version)
);

create table kmc.pricing_model_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  params_id uuid not null references kmc.pricing_model_params(id),
  week_start date not null check (extract(isodow from week_start) = 1),
  calc_date date not null,
  trigger text not null check (trigger in ('schedule','manual','params')),
  status text not null check (status in ('ok','partial','failed')),
  market jsonb not null default '{}',
  result jsonb not null default '{}',
  errors jsonb not null default '[]',
  started_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now()
);
create index pricing_model_runs_idx on kmc.pricing_model_runs (org_id, created_at desc);

create trigger pricing_model_params_nomut before update or delete on kmc.pricing_model_params for each row execute function kmc.block_mutation();
create trigger pricing_model_runs_nomut before update or delete on kmc.pricing_model_runs for each row execute function kmc.block_mutation();

do $$ declare t text; begin
  foreach t in array array['pricing_model_params','pricing_model_runs'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('create policy intel_only on kmc.%I using ((org_id = kmc.current_org() and kmc.pricing_intel_ok()) or current_user = ''kmc_definer'') with check ((org_id = kmc.current_org() and kmc.pricing_intel_ok()) or current_user = ''kmc_definer'')', t);
    execute format('grant select, insert on kmc.%I to kmc_web, kmc_worker, kmc_definer', t);
  end loop;
end $$;
