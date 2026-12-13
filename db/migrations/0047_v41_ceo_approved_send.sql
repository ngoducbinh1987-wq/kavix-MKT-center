-- 0047 — KMC 4.1: CEO duyệt tin = cho gửi thật trên Messenger (CEO 13/12/2026 17:11). Mọi chặn khác giữ nguyên
-- (phê duyệt khớp mã băm nội dung, 24 giờ Messenger, khách xin ngừng, kill switch, giá chưa duyệt, thương hiệu cấm, Sales tiếp quản).
-- Rollback: db/rollback/0047_down.sql (khôi phục hàm của 0046).

create or replace function kmc.sales_assert_sendable(p_msg uuid) returns void
language plpgsql set search_path = kmc, pg_temp as $$
declare m kmc.sales_messages; cv kmc.sales_conversations; ap kmc.approvals; q kmc.quotes; s jsonb; s2 jsonb; newer int; ks boolean;
begin
  select * into m from kmc.sales_messages where id = p_msg;
  if m.id is null or m.direction <> 'out' then raise exception 'SALES_MSG_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into cv from kmc.sales_conversations where id = m.conversation_id;
  if cv.opted_out then raise exception 'SALES_OPTED_OUT: khách đã yêu cầu ngừng liên hệ' using errcode = '42501'; end if;
  if cv.mode = 'paused' then raise exception 'SALES_PAUSED' using errcode = '42501'; end if;
  if cv.mode = 'human' and m.author_kind = 'sales_ai' then raise exception 'SALES_HUMAN_OWNS: Sales đã tiếp quản' using errcode = '42501'; end if;
  if m.body ~* 'he[i1]z[ck]a' then raise exception 'SALES_FORBIDDEN_TOPIC' using errcode = '42501'; end if;
  select exists (select 1 from kmc.control_flags f where f.org_id = cv.org_id and f.active and f.scope in ('all','outreach','channel:' || cv.channel)) into ks;
  if ks then raise exception 'SALES_KILL_SWITCH' using errcode = '42501'; end if;
  select value into s from kmc.org_settings where org_id = cv.org_id and key = 'sales_channels';
  -- Tin người thật (CEO/Sales) tự gõ: không phụ thuộc công tắc gửi của AI; vẫn cần phê duyệt người có thẩm quyền (kiểm bên dưới).
  -- CEO 13/12/2026: "sau khi duyệt câu trả lời, thì cho phép gửi thật trên messenger" → tin có phê duyệt của CEO được gửi thật.
  -- Công tắc kênh (send_enabled) còn tác dụng cho tin không do CEO duyệt (người duyệt khác, chế độ auto).
  if not (coalesce((s->cv.channel->>'send_enabled')::boolean, false) or cv.pilot_send or m.author_kind = 'human'
          or exists (select 1 from kmc.approvals a join kmc.users u on u.id = a.approver_id
                      where a.id = m.approval_id and a.status in ('approved','used') and u.role = 'ceo' and u.status = 'active')) then
    raise exception 'SALES_CHANNEL_SEND_DISABLED: CEO chưa bật gửi thật cho kênh/hội thoại này' using errcode = '42501';
  end if;
  if cv.channel = 'messenger' and (cv.last_inbound_at is null or cv.last_inbound_at < now() - interval '24 hours') then
    raise exception 'SALES_MESSENGER_WINDOW: quá 24 giờ từ tin cuối của khách — Sales liên hệ kênh khác' using errcode = '42501';
  end if;
  -- Bản nháp AI trả lời một tin cũ trong khi khách đã nhắn thêm → soạn lại (chống trả lời lạc nhịp).
  if m.author_kind = 'sales_ai' and m.based_on_msg_id is not null then
    select count(*) into newer from kmc.sales_messages x, kmc.sales_messages b
     where b.id = m.based_on_msg_id and x.conversation_id = m.conversation_id and x.direction = 'in' and x.platform_at > b.platform_at;
    if newer > 0 then raise exception 'SALES_DRAFT_STALE: khách đã nhắn thêm, cần soạn lại' using errcode = '42501'; end if;
  end if;
  if m.commercial or kmc.sales_text_is_commercial(m.body) then
    if m.quote_id is null then raise exception 'SALES_COMMERCIAL_NEEDS_QUOTE: nội dung có giá/chiết khấu phải gắn báo giá đã duyệt' using errcode = '42501'; end if;
    select * into q from kmc.quotes where id = m.quote_id;
    if q.status not in ('approved','sent') or q.lead_id is distinct from cv.lead_id or q.approval_id is null
       or not exists (select 1 from kmc.approvals a where a.id = q.approval_id and a.action_type = 'price_commit' and a.status in ('approved','used')
                      and a.approver_id is not null and a.artifact_hash = kmc.quote_hash(q.lead_id, q.items, q.amount_vnd, q.valid_until)) then
      raise exception 'SALES_QUOTE_NOT_APPROVED' using errcode = '42501';
    end if;
  end if;
  -- Mọi tin phải có phê duyệt của người thật, đúng nội dung (mã băm). Ngoại lệ duy nhất: hội thoại auto, tin không thương mại.
  if not (cv.mode = 'auto' and m.author_kind = 'sales_ai' and not m.commercial and not kmc.sales_text_is_commercial(m.body)
          and coalesce((s->cv.channel->>'auto_reply')::boolean, false)) then
    if m.approval_id is null then raise exception 'SALES_NOT_APPROVED' using errcode = '42501'; end if;
    select * into ap from kmc.approvals where id = m.approval_id;
    if ap.status not in ('approved','used') or ap.approver_id is null or ap.action_type <> 'send_external'
       or ap.artifact_hash <> encode(sha256(convert_to(m.body, 'UTF8')), 'hex') then
      raise exception 'SALES_NOT_APPROVED: phê duyệt không khớp nội dung' using errcode = '42501';
    end if;
    -- Giai đoạn giám sát: chỉ vai trò CEO cho phép mới được duyệt tin gửi khách (mặc định chỉ CEO).
    select value into s2 from kmc.org_settings where org_id = cv.org_id and key = 'sales_ai';
    if not exists (select 1 from kmc.users u where u.id = ap.approver_id and u.status = 'active'
                   and u.role = any(coalesce(array(select jsonb_array_elements_text(s2->'approver_roles')), '{}'::text[]) || array['ceo'])) then
      raise exception 'SALES_APPROVER_NOT_ALLOWED' using errcode = '42501';
    end if;
  end if;
end $$;
grant execute on function kmc.sales_assert_sendable(uuid) to kmc_web, kmc_worker;

insert into kmc.audit_logs (org_id, actor, action, target_type, detail)
  select id, 'system:migration', 'v41.migration', 'schema', '{"migration":"0047_v41_ceo_approved_send"}'::jsonb from kmc.organizations;
