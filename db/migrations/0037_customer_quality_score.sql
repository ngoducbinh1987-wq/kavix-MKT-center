-- 0037 (11/12/2026) — ĐIỂM CHẤT LƯỢNG + HẠNG cho data khách hàng chung (CEO duyệt 11/12/2026 13:46).
-- KMC tự phân loại: mỗi lần một khách được thêm hoặc sửa (Sheet, lead CRM, doanh nghiệp KMC tìm) điểm và hạng tự tính lại.
-- Điểm theo thời gian (độ mới của data) được tính lại mỗi lần Sheet đồng bộ (public.kmc_sheet_quality).
-- Chỉ THÊM, chạy lại an toàn.
--
-- Thang 100 điểm:
--   Lịch sử Heizka  (tối đa 40): Đã báo giá 40; KH loại 1: 35; Đang bám 25; Chăm sóc / KH loại 2: 20; đã gọi/liên hệ 10; KH loại 3: 5
--   Tương tác Kavix (tối đa 50): Yêu cầu báo giá / Đã báo giá / Gửi mẫu / Đàm phán 50; lead mới / đang xác minh / đã chuyển Sales 30;
--                                Không thành -10; Không nghe máy lần 1: -5, lần 2: -10
--   Nhóm khách      (tối đa 25): nhà thầu PCCC, ELV 25; M&E, đại lý vật tư 20; đại lý IT, tư vấn, chủ đầu tư 15; xây dựng 10; khác 5
--   Thông tin đủ    (tối đa 15): tên công ty 5, họ tên 4, mã số thuế 3, email 3
--   Khu vực         (tối đa 10): 5 tỉnh mục tiêu 10; miền Bắc 7; Trung 4; Nam 3
--   Độ mới          (tối đa 10): data phát sinh trong 12 tháng 10; 12–24 tháng 5
-- Hạng: Vàng >= 60, Bạc 40–59, Đồng 20–39, Lạnh < 20.
--   "Đã mua Kavix": khách đã mua.  "Loại" (điểm 0): đã mua Heizka, số sai, từ chối/không phù hợp, không nghe máy lần 3,
--   Heizka ghi bỏ/không nhu cầu, rác, mức D, data học viên PCCC — trừ khi khách đã có tương tác Kavix (yêu cầu báo giá, lead...).

alter table kmc.customer_master add column if not exists quality_score int;
alter table kmc.customer_master add column if not exists quality_tier text;
alter table kmc.customer_master add column if not exists quality_reason text;
create index if not exists customer_master_quality_idx on kmc.customer_master (quality_tier, quality_score desc);

create or replace function kmc.customer_quality(r kmc.customer_master, p_bought_heizka boolean default null,
  out score int, out tier text, out reason text)
language plpgsql stable set search_path = kmc, public as $$
declare
  ks text := coalesce(r.kavix_status, ''); hs text := coalesce(r.heizka_status, ''); oc text := coalesce(r.old_class, '');
  g text := coalesce(r.customer_group, ''); active boolean; h int; k int; gp int; inf int; rg int; fr int; d date; why text[] := '{}';
  bought boolean := coalesce(p_bought_heizka, exists (select 1 from kmc.customer_exclusions e where e.phone = r.phone));
begin
  active := ks in ('Mới (lead)', 'Đang xác minh', 'Đã chuyển Sales', 'Yêu cầu báo giá', 'Đã báo giá', 'Gửi mẫu', 'Đàm phán');

  if ks = 'Đã mua (Kavix)' then score := 100; tier := 'Đã mua Kavix'; reason := 'Khách đã mua Kavix'; return; end if;
  reason := case
    when bought then 'Đã mua Heizka'
    when ks = 'Sai số' or coalesce(r.phone_type, 'Di động') <> 'Di động' then 'Số sai hoặc không phải di động'
    when ks in ('Từ chối liên hệ', 'Không phù hợp') then 'Kavix: ' || ks
    when ks = 'Không nghe máy lần 3' then 'Gọi 3 lần không nghe máy'
    when active then null
    when hs in ('Bỏ', 'Không làm pccc', 'Không có nhu cầu', 'Tạm dừng') then 'Heizka ghi: ' || hs
    when oc = 'Rác' then 'Heizka phân loại: Rác'
    when coalesce(r.potential, '') = 'D - Loại' then 'Mức tiềm năng D'
    when g = 'Kỹ sư / học viên PCCC' then 'Data học viên (không dùng bán hàng)'
  end;
  if reason is not null then score := 0; tier := 'Loại'; return; end if;

  h := case when hs = 'Đã báo giá' then 40 when oc = 'KH Loại 1' then 35 when hs = 'Đang bám' then 25
            when hs = 'Chăm sóc' or oc = 'KH Loại 2' then 20 when hs in ('Đã telesale', 'Đã liên hệ', 'Chưa mua') then 10
            when oc = 'KH Loại 3' then 5 else 0 end;
  k := case when ks in ('Yêu cầu báo giá', 'Đã báo giá', 'Gửi mẫu', 'Đàm phán') then 50
            when ks in ('Mới (lead)', 'Đang xác minh', 'Đã chuyển Sales') then 30
            when ks = 'Không thành' then -10 when ks = 'Không nghe máy lần 1' then -5
            when ks = 'Không nghe máy lần 2' then -10 else 0 end;
  gp := case g when 'Nhà thầu / thương mại PCCC' then 25 when 'Nhà thầu ELV / IT' then 25
              when 'Nhà thầu M&E / Cơ điện' then 20 when 'Đại lý / thương mại vật tư' then 20
              when 'Đại lý IT / CCTV' then 15 when 'Tư vấn thiết kế' then 15 when 'Chủ đầu tư' then 15
              when 'Nhà thầu xây dựng' then 10 when 'Khác' then 5 else 0 end;
  inf := (case when coalesce(r.company, '') <> '' then 5 else 0 end) + (case when coalesce(r.full_name, '') <> '' then 4 else 0 end)
       + (case when coalesce(r.tax_code, '') <> '' then 3 else 0 end) + (case when coalesce(r.email, '') <> '' then 3 else 0 end);
  rg := case when r.province in ('Hà Nội', 'Ninh Bình', 'Phú Thọ', 'Bắc Giang', 'Thái Nguyên') then 10
             else case r.region when 'Bắc' then 7 when 'Trung' then 4 when 'Nam' then 3 else 0 end end;
  begin
    d := case when coalesce(r.origin_date, '') ~ '^\d{1,2}/\d{1,2}/\d{4}$' then to_date(r.origin_date, 'DD/MM/YYYY') end;
  exception when others then d := null;
  end;
  fr := case when d >= current_date - 365 then 10 when d >= current_date - 730 then 5 else 0 end;

  score := greatest(0, least(100, h + k + gp + inf + rg + fr));
  tier := case when score >= 60 then 'Vàng' when score >= 40 then 'Bạc' when score >= 20 then 'Đồng' else 'Lạnh' end;
  if h > 0 then why := why || ('Heizka ' || h); end if;
  if k <> 0 then why := why || ('Kavix ' || k); end if;
  if gp > 0 then why := why || ('nhóm ' || gp); end if;
  if inf > 0 then why := why || ('thông tin ' || inf); end if;
  if rg > 0 then why := why || ('khu vực ' || rg); end if;
  if fr > 0 then why := why || ('độ mới ' || fr); end if;
  reason := nullif(array_to_string(why, ', '), '');
end $$;

create or replace function kmc.customer_master_quality_trg() returns trigger
language plpgsql security definer set search_path = kmc, public as $$
declare q record;
begin
  select * into q from kmc.customer_quality(new);
  new.quality_score := q.score; new.quality_tier := q.tier; new.quality_reason := q.reason;
  return new;
exception when others then
  raise warning 'customer_master_quality_trg: %', sqlerrm;
  return new;
end $$;
revoke all on function kmc.customer_master_quality_trg() from public;

drop trigger if exists customer_master_quality on kmc.customer_master;
create trigger customer_master_quality before insert or update on kmc.customer_master
  for each row execute function kmc.customer_master_quality_trg();

-- Khi thêm/bỏ một số trong danh sách đã mua Heizka: tính lại hạng của khách đó
create or replace function kmc.customer_exclusions_quality_trg() returns trigger
language plpgsql security definer set search_path = kmc, public as $$
begin
  update kmc.customer_master set quality_score = quality_score
  where phone in (coalesce(new.phone, ''), coalesce(old.phone, ''));
  return null;
exception when others then
  raise warning 'customer_exclusions_quality_trg: %', sqlerrm;
  return null;
end $$;
revoke all on function kmc.customer_exclusions_quality_trg() from public;
drop trigger if exists customer_exclusions_quality on kmc.customer_exclusions;
create trigger customer_exclusions_quality after insert or update or delete on kmc.customer_exclusions
  for each row execute function kmc.customer_exclusions_quality_trg();

-- Tính lại những dòng có điểm lệch (độ mới thay đổi theo ngày). Không đổi updated_at.
create or replace function kmc.customer_quality_refresh() returns int
language plpgsql security definer set search_path = kmc, public as $$
declare n int;
begin
  with c as (select m.id, q.score, q.tier, q.reason from kmc.customer_master m, lateral kmc.customer_quality(m) q)
  update kmc.customer_master m set quality_score = c.score, quality_tier = c.tier, quality_reason = c.reason
  from c where c.id = m.id
    and (m.quality_score, m.quality_tier, m.quality_reason) is distinct from (c.score, c.tier, c.reason);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function kmc.customer_quality_refresh() from public;
grant execute on function kmc.customer_quality_refresh() to kmc_worker, kmc_definer;

-- Sheet: lấy điểm + hạng của toàn bộ khách (sau khi tính lại) để ghi vào 2 cột
create or replace function public.kmc_sheet_quality(p_token text)
returns jsonb language plpgsql security definer set search_path = kmc, public as $$
declare v jsonb;
begin
  if not kmc.sheet_token_ok(p_token) then raise exception 'token sai'; end if;
  perform kmc.customer_quality_refresh();
  select coalesce(jsonb_agg(jsonb_build_array(phone, quality_score, quality_tier)), '[]') into v from kmc.customer_master;
  return v;
end $$;
revoke all on function public.kmc_sheet_quality(text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then grant execute on function public.kmc_sheet_quality(text) to anon; end if;
end $$;

-- Sheet pull trả thêm điểm + hạng
create or replace function public.kmc_sheet_pull(p_token text, p_since timestamptz, p_limit int default 1000, p_only_kmc boolean default false)
returns jsonb language plpgsql stable security definer set search_path = kmc, public as $$
declare v jsonb;
begin
  if not kmc.sheet_token_ok(p_token) then raise exception 'token sai'; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.updated_at, x.ma_kh), '[]') into v from (
    select ma_kh, phone, phone_intl, phone_type, full_name, position, company, tax_code, birth_date, email, address,
           province, region, customer_group, industry_note, potential, kavix_status, fb_use, fb_exclude_reason, note,
           origin_sources, origin_date, heizka_sale, heizka_status, old_class, last_campaign, lead_id::text lead_id,
           created_at, updated_at, update_source, updated_by, quality_score, quality_tier
    from kmc.customer_master where updated_at > coalesce(p_since, '-infinity')
      and (not p_only_kmc or coalesce(update_source, '') like 'KMC%')
    order by updated_at, ma_kh limit least(greatest(p_limit, 1), 2000)) x;
  return v;
end $$;

-- Tính lần đầu cho data hiện có
select kmc.customer_quality_refresh();
