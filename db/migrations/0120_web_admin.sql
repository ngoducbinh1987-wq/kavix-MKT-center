-- A01 quản trị web kavix.vn (CEO duyệt 18/12/2026: "Biên tập viên + SEO"). Chỉ THÊM, tương thích ngược. Xem docs/seo/README.md.
-- Sổ thay đổi website: mọi lần A01 sửa SEO/nội dung/chuyển hướng đều lưu giá trị cũ → hoàn tác được. Không xóa dòng (chỉ đổi trạng thái).
-- Cờ org_settings 'web_admin': mode on|off (off = A01 chỉ đọc), auto_per_day = số sửa tự động tối đa/ngày (vượt → phải xin duyệt).

create table kmc.web_changes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  kind text not null check (kind in ('seo_meta','content_edit','redirect_add','redirect_remove')),
  target_url text,
  wp_id integer,
  wp_type text check (wp_type is null or wp_type in ('page','post')),
  before jsonb not null default '{}'::jsonb,
  after jsonb not null default '{}'::jsonb,
  reason text not null check (length(trim(reason)) >= 5),
  status text not null check (status in ('applied','pending_approval','rejected','failed','rolled_back')),
  approval_id uuid references kmc.approvals(id),
  rollback_of uuid references kmc.web_changes(id),
  actor text not null,
  task_id uuid,
  error text,
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  rolled_back_at timestamptz
);
create index web_changes_org_time_idx on kmc.web_changes (org_id, created_at desc);
create index web_changes_target_idx on kmc.web_changes (org_id, wp_id, created_at desc);

alter table kmc.web_changes enable row level security;
alter table kmc.web_changes force row level security;
create policy org_isolation on kmc.web_changes
  using (org_id = kmc.current_org() or current_user = 'kmc_definer')
  with check (org_id = kmc.current_org() or current_user = 'kmc_definer');
grant select, insert on kmc.web_changes to kmc_web, kmc_worker, kmc_definer;
grant update (status, after, error, approval_id, applied_at, rolled_back_at) on kmc.web_changes to kmc_web, kmc_worker, kmc_definer;

insert into kmc.org_settings (org_id, key, value, status, updated_by)
select id, 'web_admin', '{"mode":"on","auto_per_day":15}'::jsonb, 'approved', 'migration:0120'
  from kmc.organizations
on conflict (org_id, key) do nothing;
