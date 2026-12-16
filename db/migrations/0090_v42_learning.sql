-- KMC V4.2 — Learning Engine gọn (chỉ THÊM, tương thích ngược). Xem docs/v42/README.md.
-- 1. kmc.lessons: thêm các trường của "lesson candidate" (Master Prompt V4.2 §2.2). Bản ghi cũ giữ nguyên, trường mới để trống.
-- 2. Trạng thái mới 'proposal' (bài học rủi ro cao: chỉ đề xuất, người có thẩm quyền duyệt) và 'rejected'.
-- 3. Nguồn mới 'failure' (gom lỗi gọi AI lặp lại) và 'exam' (lỗi giám khảo phát hiện trong bài thi).
-- 4. View kmc.v42_ceo_decisions: bộ nhớ quyết định CEO trên exec_memory sẵn có (không tạo kho mới), RLS theo bảng gốc.
-- 5. Cờ tính năng org_settings 'v42' — mặc định TẮT hết.

alter table kmc.lessons
  add column if not exists agent_id text,
  add column if not exists trigger_text text,          -- khi nào áp dụng
  add column if not exists wrong_behavior text,
  add column if not exists right_behavior text,
  add column if not exists root_cause text,
  add column if not exists action text,                 -- checklist/việc cần làm
  add column if not exists expected_outcome text,
  add column if not exists failure_class text,
  add column if not exists confidence numeric(3,2) check (confidence is null or confidence between 0 and 1),
  add column if not exists risk_class text not null default 'low' check (risk_class in ('low','medium','high')),
  add column if not exists valid_until date,
  add column if not exists review_due date,
  add column if not exists version int not null default 1,
  add column if not exists approver text,
  add column if not exists approved_at timestamptz,
  add column if not exists supersedes uuid references kmc.lessons(id);

alter table kmc.lessons drop constraint if exists lessons_status_check;
alter table kmc.lessons add constraint lessons_status_check check (status in ('candidate','proposal','active','retired','rejected'));
alter table kmc.lessons drop constraint if exists lessons_source_check;
alter table kmc.lessons add constraint lessons_source_check check (source in ('won','lost','sample_feedback','quote_feedback','qa','ceo','sales','performance','failure','exam'));

-- Bài học rủi ro cao chỉ được 'active' khi có người duyệt (cưỡng chế ở DB, không dựa vào lời nhắc).
alter table kmc.lessons drop constraint if exists lessons_high_risk_approved;
alter table kmc.lessons add constraint lessons_high_risk_approved check (status <> 'active' or risk_class <> 'high' or approver is not null) not valid;

create index if not exists lessons_agent_status_idx on kmc.lessons (org_id, agent_id, status) where agent_id is not null;

create or replace view kmc.v42_ceo_decisions with (security_invoker = true) as
  select id, org_id, kind, text, source_ref, evidence, confidence, review_at, outcome, outcome_status, created_at, updated_at
    from kmc.exec_memory
   where source = 'ceo' and kind in ('decision','principle','strategy') and status = 'active';
grant select on kmc.v42_ceo_decisions to kmc_web, kmc_worker, kmc_definer;

insert into kmc.org_settings (org_id, key, value, status, updated_by)
select id, 'v42', '{"a01_guard":false,"core_rules":false,"lesson_pipeline":false,"sales_knowledge":false}'::jsonb, 'approved', 'migration:0090'
  from kmc.organizations
on conflict (org_id, key) do nothing;
