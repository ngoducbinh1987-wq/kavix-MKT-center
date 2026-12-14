-- 0070 — KMC AI Video Studio (yêu cầu CEO 14/12/2026).
-- Media Library dùng chung (tư liệu + từng cảnh quay có metadata, điểm chất lượng, thẻ), hàng đợi việc cho Video Worker (VPS),
-- và nối video vào luồng nội dung sẵn có: kmc.content_items (content_type = 'video') → qa_checks → approvals (publish_social) → publications.
-- Không thêm agent: kịch bản do A01 (cổng AI hiện có, trần ngân sách hiện có), render do worker không có quyền DB (chỉ gọi API KMC bằng token riêng).
-- Byte tư liệu/video nằm trên đĩa VPS (không vào Supabase gói free 1 GB); DB chỉ giữ metadata + ảnh thu nhỏ.
-- Rollback: db/rollback/0070_down.sql

-- ---------------------------------------------------------------- tư liệu
create table kmc.media_assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  kind text not null check (kind in ('video','image','audio','logo','music')),
  title text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  storage text not null default 'vps' check (storage in ('vps','supabase','repo')),
  storage_path text not null,                 -- vps: media/<sha>.<ext> dưới thư mục dữ liệu worker
  source text not null check (source in ('upload','drive','repo','brand_asset','tts','render')),
  source_ref text,                            -- tên tệp gốc / id Drive / brand_assets.id
  brand_asset_id uuid references kmc.brand_assets(id),
  -- Quyền sử dụng: chỉ 'owned' / 'licensed' mới được đưa vào video. AI tạo ảnh = 'ai_generated' → chỉ minh họa, không trình bày như thật.
  rights text not null default 'needs_review' check (rights in ('owned','licensed','needs_review','ai_generated','forbidden')),
  rights_note text,
  approved boolean not null default false,    -- được dùng trong video (người duyệt), khác quyền đăng
  -- Bối cảnh thật: nhà máy BMT / sản phẩm KAVIX / công trình / sự kiện…
  subject text check (subject in ('factory','product','test','project','people','event','brand','other')),
  product_codes text[] not null default '{}',
  tags text[] not null default '{}',
  summary text,
  duration_s numeric(10,3),
  width int, height int, fps numeric(7,3), has_audio boolean,
  -- Phân tích có cache: chỉ phân tích lại khi tệp đổi (sha256) hoặc nâng phiên bản bộ phân tích.
  analysis jsonb not null default '{}',
  analysis_version int not null default 0,
  analyzed_sha256 text,
  status text not null default 'pending' check (status in ('pending','analyzing','ready','failed','archived')),
  error text,
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, sha256)
);
create index media_assets_org_status_idx on kmc.media_assets (org_id, status, kind);
create index media_assets_tags_idx on kmc.media_assets using gin (tags);
create trigger media_assets_touch before update on kmc.media_assets for each row execute function kmc.touch_updated_at();

create table kmc.media_shots (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  asset_id uuid not null references kmc.media_assets(id),
  idx int not null,
  t_start numeric(10,3) not null default 0,
  t_end numeric(10,3) not null default 0,
  thumb_path text,                            -- ảnh thu nhỏ trên VPS
  tags text[] not null default '{}',
  description text,
  -- Đo bằng FFmpeg (không cần AI): độ nét, độ sáng, chuyển động, rung, chữ in sẵn trên hình…
  metrics jsonb not null default '{}',
  quality int not null default 0 check (quality between 0 and 100),
  usable boolean not null default true,
  analysis_version int not null default 0,
  used_count int not null default 0,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  unique (asset_id, idx, analysis_version)
);
create index media_shots_tags_idx on kmc.media_shots using gin (tags);
create index media_shots_asset_idx on kmc.media_shots (asset_id);

-- ---------------------------------------------------------------- việc của Video Worker
create table kmc.video_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references kmc.organizations(id),
  kind text not null check (kind in ('analyze','render')),
  asset_id uuid references kmc.media_assets(id),
  content_item_id uuid references kmc.content_items(id),
  version_id uuid references kmc.content_versions(id),
  mode text not null default 'auto' check (mode in ('auto','creative')),
  template_id text,
  aspect text check (aspect in ('16:9','9:16','1:1')),
  variant text,
  quality text not null default 'standard' check (quality in ('draft','standard','high')),
  storyboard jsonb,
  -- Mã băm đầu vào render (storyboard + phiên bản kit + tư liệu). Trùng mã = dùng lại kết quả, không render lại.
  spec_hash text,
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','cancelled')),
  attempts int not null default 0,
  max_attempts int not null default 3,
  next_run_at timestamptz not null default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  progress jsonb not null default '{}',       -- bước hiện tại (resume: các bước đã xong không chạy lại)
  output_path text, output_sha256 text, output_bytes bigint, thumb_path text,
  metrics jsonb not null default '{}',        -- ffprobe, loudness, black/freeze, check HyperFrames, thời gian từng bước
  qa jsonb not null default '{}',
  qa_score int check (qa_score between 0 and 100),
  cost_vnd numeric(12,2) not null default 0,  -- TTS/API thực chi của việc này (render trên VPS = 0)
  render_ms int,
  error text,
  created_by text not null default kmc.current_actor(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind <> 'analyze' or asset_id is not null),
  check (kind <> 'render' or (content_item_id is not null and storyboard is not null and spec_hash is not null))
);
create index video_jobs_queue_idx on kmc.video_jobs (status, next_run_at) where status = 'queued';
create index video_jobs_item_idx on kmc.video_jobs (content_item_id);
-- Một đầu vào chỉ một việc render còn hiệu lực (chống chạy trùng / render lại vô ích).
-- Cùng đầu vào ở phiên bản khác: worker dùng lại tệp đã render (cache theo spec_hash trên đĩa), không render lại.
create unique index video_jobs_spec_uniq on kmc.video_jobs (version_id, spec_hash) where kind = 'render' and status in ('queued','running','succeeded');
create unique index video_jobs_analyze_uniq on kmc.video_jobs (asset_id) where kind = 'analyze' and status in ('queued','running');
create trigger video_jobs_touch before update on kmc.video_jobs for each row execute function kmc.touch_updated_at();

-- Video đã đăng/được duyệt không bị ghi đè: chỉ tạo phiên bản mới (content_versions) và việc render mới.
create or replace function kmc.video_job_guard() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'VIDEO_JOB_NO_DELETE' using errcode = '42501'; end if;
  if old.status = 'succeeded' and (new.output_sha256 is distinct from old.output_sha256 or new.storyboard is distinct from old.storyboard) then
    raise exception 'VIDEO_JOB_IMMUTABLE: tạo việc render mới thay vì sửa kết quả đã có' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger video_jobs_guard before update or delete on kmc.video_jobs for each row execute function kmc.video_job_guard();

-- Nhận việc: SKIP LOCKED, tôn trọng kill switch toàn hệ thống và công tắc 'video' (control_flags).
create or replace function kmc.video_claim_job(p_worker text, p_lease_seconds int, p_kinds text[])
returns setof kmc.video_jobs language sql set search_path = kmc, pg_temp as $$
  with c as (
    select j.id from kmc.video_jobs j
     where j.org_id = kmc.current_org() and j.status = 'queued' and j.next_run_at <= now() and j.kind = any(p_kinds)
       and not exists (select 1 from kmc.control_flags f where f.org_id = j.org_id and f.scope in ('all','video') and f.active)
     order by (j.kind = 'analyze') desc, j.created_at
     for update of j skip locked limit 1)
  update kmc.video_jobs j set status = 'running', attempts = j.attempts + 1, lease_owner = p_worker,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds)
    from c where j.id = c.id
  returning j.*
$$;

-- Việc treo (worker chết): trả về hàng đợi nếu còn lượt, hết lượt thì failed.
create or replace function kmc.video_reap_leases() returns int language plpgsql set search_path = kmc, pg_temp as $$
declare n int;
begin
  update kmc.video_jobs set status = case when attempts >= max_attempts then 'failed' else 'queued' end,
         lease_owner = null, error = coalesce(error, '') || ' [mất kết nối worker]', next_run_at = now() + interval '1 minute'
   where org_id = kmc.current_org() and status = 'running' and lease_expires_at < now();
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------- RLS, quyền
do $$ declare t text; begin
  foreach t in array array['media_assets','media_shots','video_jobs'] loop
    execute format('alter table kmc.%I enable row level security', t);
    execute format('alter table kmc.%I force row level security', t);
    execute format('create policy org_isolation on kmc.%I using (org_id = kmc.current_org() or current_user = ''kmc_definer'') with check (org_id = kmc.current_org() or current_user = ''kmc_definer'')', t);
  end loop;
end $$;
grant select, insert, update on kmc.media_assets, kmc.media_shots, kmc.video_jobs to kmc_web, kmc_worker, kmc_definer;
grant execute on function kmc.video_claim_job(text,int,text[]), kmc.video_reap_leases() to kmc_web, kmc_worker;

-- Cài đặt mặc định: chế độ tự động TẮT đến khi CEO bật; TTS tắt (FPT.AI free tier cần CEO cấp khóa trên VPS).
insert into kmc.org_settings (org_id, key, value, status, updated_by)
select o.id, 'video_studio', jsonb_build_object(
  'auto_mode', false,
  'daily_max_videos', 5,
  'max_cost_vnd_per_video', 5000,
  'qa_min_score', 90,
  'tts', 'off',
  'default_aspects', jsonb_build_array('9:16','16:9','1:1'),
  'worker_public_url', null,
  'cta_contact', 'kavix.vn',
  'vision_tagging', false,
  'cta_text', 'Nhắn tin để nhận báo giá'), 'draft', 'system:migration'
from kmc.organizations o
on conflict do nothing;

insert into kmc.audit_logs (org_id, actor, action, target_type, detail)
select o.id, 'system:migration', 'migration.apply', 'migration', jsonb_build_object('file', '0070_video_studio.sql')
from kmc.organizations o;
