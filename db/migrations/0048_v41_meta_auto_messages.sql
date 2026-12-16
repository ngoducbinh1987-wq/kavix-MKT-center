-- 0048 — KMC 4.1 sửa lỗi (CEO duyệt 13/12/2026 18:13): tin Meta tự tạo trong hội thoại bị ghi là "nhân viên trả lời trên trang".
-- Ba loại tin (không phải người gửi):
--   meta:notice — ghi chú nội bộ khách không thấy: "Đã phát hiện và thu thập thông tin về khách hàng tiềm năng", "X đã trả lời một quảng cáo."
--   meta:auto   — lời chào sẵn của quảng cáo tin nhắn: "Chào X! Chúng tôi có thể giúp gì cho bạn?"
--                 và lời chào mới từ 13/12 22:01: "Kavix cảm ơn anh/chị đã liên hệ. Anh/Chị vui lòng để lại số điện thoại, tên công ty và mặt hàng quan tâm…"
--                 lời chào từ 16/12/2026 (quảng cáo + tin trả lời tự động của Trang): "Cảm ơn bạn đã quan tâm tới (sản phẩm) Kavix. Chúng tôi là nhà sản xuất cáp tín hiệu chống cháy, cáp điều khiển…"
--                 và câu mặc định của Meta: "Xin chào, cảm ơn bạn đã liên hệ với chúng tôi. Chúng tôi đã nhận được tin nhắn của bạn và sẽ sớm trả lời."
-- Áp lên hệ thống thật: CEO duyệt 16/12/2026 22:03 ("làm cả 2" — sửa lỗi KMC đếm tin tự động Meta là Sales trả lời).
-- Việc làm: (1) lưu bản sao để khôi phục; (2) đổi các tin đó sang author_kind 'system' + author_ref meta:*;
-- (3) tính lại last_outbound_at; (4) hội thoại bị chuyển "Sales tiếp quản" CHỈ vì các tin này (không có tin người thật nào) → trả về 'supervised'.
-- Không xóa dữ liệu. Rollback: db/rollback/0048_down.sql.

create schema if not exists kmc_meta;
create table if not exists kmc_meta.v41_0048_backup (
  kind text not null check (kind in ('message','conversation')),
  id uuid not null,
  author_kind text, author_ref text,
  mode text, handover_at timestamptz, handover_reason text, last_outbound_at timestamptz,
  primary key (kind, id)
);

create temporary table _meta_auto as
select m.id, m.conversation_id,
  case when btrim(m.body) ~* '^(chào|xin chào) [^!?.]{1,40}! chúng tôi có thể giúp gì cho bạn\??$'
         or btrim(m.body) ~* '^hi [^!?.]{1,40}! how can we help( you)?\??$'
         or btrim(m.body) ~* '^kavix cảm ơn anh/chị đã liên hệ\. anh/chị vui lòng để lại số điện thoại, tên công ty và mặt hàng quan tâm'
         or btrim(m.body) ~* '^cảm ơn bạn đã quan tâm tới (sản phẩm )?kavix\. chúng tôi là nhà sản xuất cáp tín hiệu chống cháy, cáp điều khiển'
         or btrim(m.body) ~* '^xin chào, cảm ơn bạn đã liên hệ với chúng tôi\. chúng tôi đã nhận được tin nhắn của bạn và sẽ sớm trả lời\.?$' then 'meta:auto' else 'meta:notice' end as ref
from kmc.sales_messages m
where m.direction = 'out' and m.author_kind = 'human' and m.status = 'sent'
  and (btrim(m.body) ~* '^(đã phát hiện và thu thập thông tin về khách hàng tiềm năng|lead (was )?detected( and (captured|collected))?)\.?$'
    or btrim(m.body) ~* '^.{1,80} (đã trả lời một quảng cáo|replied to an ad)\.?$'
    or btrim(m.body) ~* '^(chào|xin chào) [^!?.]{1,40}! chúng tôi có thể giúp gì cho bạn\??$'
    or btrim(m.body) ~* '^hi [^!?.]{1,40}! how can we help( you)?\??$'
    or btrim(m.body) ~* '^kavix cảm ơn anh/chị đã liên hệ\. anh/chị vui lòng để lại số điện thoại, tên công ty và mặt hàng quan tâm'
    or btrim(m.body) ~* '^cảm ơn bạn đã quan tâm tới (sản phẩm )?kavix\. chúng tôi là nhà sản xuất cáp tín hiệu chống cháy, cáp điều khiển'
    or btrim(m.body) ~* '^xin chào, cảm ơn bạn đã liên hệ với chúng tôi\. chúng tôi đã nhận được tin nhắn của bạn và sẽ sớm trả lời\.?$');

insert into kmc_meta.v41_0048_backup (kind, id, author_kind, author_ref)
select 'message', m.id, m.author_kind, m.author_ref from kmc.sales_messages m join _meta_auto a on a.id = m.id
on conflict do nothing;

insert into kmc_meta.v41_0048_backup (kind, id, mode, handover_at, handover_reason, last_outbound_at)
select 'conversation', c.id, c.mode, c.handover_at, c.handover_reason, c.last_outbound_at
from kmc.sales_conversations c where c.id in (select conversation_id from _meta_auto)
on conflict do nothing;

update kmc.sales_messages m set author_kind = 'system', author_ref = a.ref from _meta_auto a where a.id = m.id;

update kmc.sales_conversations c set last_outbound_at = (
    select max(o.platform_at) from kmc.sales_messages o
     where o.conversation_id = c.id and o.direction = 'out' and o.status = 'sent' and coalesce(o.author_ref, '') not like 'meta:%')
where c.id in (select conversation_id from _meta_auto);

-- Trả lại AI soạn (CEO duyệt từng tin như cũ) cho hội thoại không có tin người thật nào. Trigger chỉ cho người thật đổi khỏi 'human':
-- chạy với danh nghĩa CEO đang hoạt động (CEO đã duyệt sửa lỗi này 13/12/2026 18:13).
do $$
declare ceo text;
begin
  select 'user:' || id::text into ceo from kmc.users where role = 'ceo' and status = 'active' order by created_at limit 1;
  if ceo is null then return; end if;
  perform set_config('app.actor', ceo, true);
  update kmc.sales_conversations c set mode = 'supervised', handover_at = null, handover_reason = null
   where c.id in (select conversation_id from _meta_auto)
     and c.mode = 'human' and c.handover_reason = 'Nhân viên đã trả lời trực tiếp trên trang'
     and not exists (select 1 from kmc.sales_messages h where h.conversation_id = c.id and h.direction = 'out' and h.author_kind = 'human');
  perform set_config('app.actor', '', true);
end $$;

insert into kmc.audit_logs (org_id, actor, action, target_type, detail)
  select id, 'system:migration', 'v41.migration', 'schema',
         jsonb_build_object('migration', '0048_v41_meta_auto_messages',
                            'messages', (select count(*) from _meta_auto),
                            'conversations', (select count(distinct conversation_id) from _meta_auto))
  from kmc.organizations;

drop table _meta_auto;
