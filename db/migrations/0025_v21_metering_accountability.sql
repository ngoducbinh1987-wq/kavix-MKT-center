-- 0025 KMC V2.1: đo đủ chi phí tìm web; mọi việc có tiêu chí hoàn thành; bài học được đo hiệu quả trên đầu ra thật.
-- Đảo ngược: db/rollback/0025_down.sql

-- 1. Số lượt tìm web của mỗi lần gọi AI (chi phí đã nằm trong cost_vnd; cột này để đo riêng).
alter table kmc.llm_calls add column web_searches int not null default 0 check (web_searches >= 0);

-- 2. Mọi việc phải có tiêu chí hoàn thành. Việc tạo thêm trong vòng QA/sửa (W03) trước đây thiếu → điền theo bước.
create or replace function kmc.task_acceptance_default() returns trigger language plpgsql set search_path = kmc, pg_temp as $$
begin
  if new.acceptance_criteria is null or new.acceptance_criteria = '[]'::jsonb then
    new.acceptance_criteria := case new.step_key
      when 'qa' then '["Chạy rule trước AI; rule trượt thì AI không được ghi đè","Mỗi lỗi chặn có đoạn trích và lý do","Không chặn câu chép đúng claim đã duyệt"]'::jsonb
      when 'revise' then '["Sửa hết lỗi chặn của vòng QA trước","Không thêm thông số ngoài claim/tài liệu đã duyệt","Không quá số vòng sửa cho phép"]'::jsonb
      when 'approval' then '["Chỉ trình/đăng bản đã qua QA","Đăng thật chỉ khi CEO đã cho phép kênh đó","Ghi nhật ký quyết định"]'::jsonb
      else '["Đầu ra đúng định dạng và có nguồn/số liệu kiểm chứng","Không hành động vượt quyền đã phân"]'::jsonb
    end;
  end if;
  return new;
end $$;
create trigger task_acceptance_default before insert on kmc.tasks for each row execute function kmc.task_acceptance_default();
update kmc.tasks set acceptance_criteria = case step_key
      when 'qa' then '["Chạy rule trước AI; rule trượt thì AI không được ghi đè","Mỗi lỗi chặn có đoạn trích và lý do","Không chặn câu chép đúng claim đã duyệt"]'::jsonb
      when 'revise' then '["Sửa hết lỗi chặn của vòng QA trước","Không thêm thông số ngoài claim/tài liệu đã duyệt","Không quá số vòng sửa cho phép"]'::jsonb
      when 'approval' then '["Chỉ trình/đăng bản đã qua QA","Đăng thật chỉ khi CEO đã cho phép kênh đó","Ghi nhật ký quyết định"]'::jsonb
      else '["Đầu ra đúng định dạng và có nguồn/số liệu kiểm chứng","Không hành động vượt quyền đã phân"]'::jsonb end
 where acceptance_criteria = '[]'::jsonb;

-- 3. Bài học: thời điểm áp dụng + hiệu quả đo trên đầu ra thật (trước/sau), không chỉ bộ test cố định.
alter table kmc.lessons add column activated_at timestamptz, add column effect jsonb not null default '{}';
update kmc.lessons set activated_at = updated_at where status = 'active' and activated_at is null;

-- 4. A01 được ghi quyết định thu hồi bài học không hiệu quả.
alter table kmc.a01_decisions drop constraint if exists a01_decisions_action_check;
alter table kmc.a01_decisions add constraint a01_decisions_action_check
  check (action in ('retry','launch','assign','accept','escalate_ceo','handoff','publish','cost_cut','cost_restore','delegate','retire'));
