/* Sales Workspace (17/12/2026) — dữ liệu cho /sales dạng một màn hình 3 vùng: dải KPI, hàng đợi tác nghiệp thống nhất, hội thoại, hồ sơ khách.
   Chỉ đọc DB (0 đ AI, không gọi LLM). Phạm vi xem: giữ đúng luật hiện có —
   - hội thoại: Zalo cá nhân chỉ người phụ trách / quản lý thấy (zaloVisibleSql); kênh khác như 4.1;
   - số liệu tiền (doanh số, báo giá): Sales chỉ thấy khách được giao (leadVisibleSql, như CRM).
   Một hàng = một hội thoại (khóa sales_conversations.id): không lặp vì join; nhiều việc cùng khách gộp thành cờ/bộ đếm trên cùng hàng. */
import type { PoolClient } from "pg";
import { zaloVisibleSql } from "./zalo/access";
import { leadVisibleSql } from "@/crm/access";

export const TABS = [
  { key: "all", label: "Tất cả", short: undefined }, { key: "late", label: "Quá hạn", short: undefined }, { key: "waiting", label: "Chờ trả lời", short: undefined },
  { key: "need_sales", label: "Cần Sales nhận", short: "Sales nhận" }, { key: "approval", label: "Chờ duyệt", short: undefined },
] as const;
export type Tab = typeof TABS[number]["key"];
export const SORTS = [{ key: "priority", label: "Ưu tiên xử lý" }, { key: "recent", label: "Mới tương tác" }, { key: "idle", label: "Lâu chưa tương tác" }] as const;
export type Sort = typeof SORTS[number]["key"];
export const CHANNELS = ["messenger", "zalo", "website", "email"] as const;
export const MODES = ["supervised", "auto", "human", "paused"] as const;
export const STAGES = ["new", "consulting", "need_defined", "quote_requested", "quoted", "negotiating", "won", "lost", "dormant"] as const;
export const PAGE = 60;

export interface QueueFilters { tab: Tab; q: string; channel: string; owner: string; mode: string; stage: string; sort: Sort; limit: number }

const pick = <T extends string>(v: string | undefined, allowed: readonly T[], d: T): T => (allowed as readonly string[]).includes(v ?? "") ? (v as T) : d;
const opt = (v: string | undefined, allowed: readonly string[]) => (allowed.includes(v ?? "") ? (v as string) : "");

/** Đọc bộ lọc từ URL; giá trị lạ → mặc định (không lỗi, không đưa thẳng vào SQL). */
export function parseFilters(sp: Record<string, string | undefined>): QueueFilters {
  const owner = sp.owner ?? "";
  return {
    tab: pick(sp.tab, TABS.map((t) => t.key), "all"),
    q: (sp.q ?? "").trim().slice(0, 80),
    channel: opt(sp.ch, CHANNELS),
    owner: ["", "me", "none"].includes(owner) || /^[0-9a-f-]{36}$/.test(owner) ? owner : "",
    mode: opt(sp.mode, MODES),
    stage: opt(sp.stage, STAGES),
    sort: pick(sp.sort, SORTS.map((s) => s.key), "priority"),
    limit: Math.min(300, Math.max(PAGE, Math.floor(Number(sp.n) || PAGE))),
  };
}

/** Chuỗi query giữ bộ lọc (bỏ giá trị mặc định) — dùng cho link chọn khách, quay lại, xem thêm. */
export function filterQuery(f: QueueFilters, extra: Record<string, string | null | undefined> = {}) {
  const p = new URLSearchParams();
  if (f.tab !== "all") p.set("tab", f.tab);
  if (f.q) p.set("q", f.q);
  if (f.channel) p.set("ch", f.channel);
  if (f.owner) p.set("owner", f.owner);
  if (f.mode) p.set("mode", f.mode);
  if (f.stage) p.set("stage", f.stage);
  if (f.sort !== "priority") p.set("sort", f.sort);
  if (f.limit > PAGE) p.set("n", String(f.limit));
  for (const [k, v] of Object.entries(extra)) { if (v) p.set(k, v); else p.delete(k); }
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** allZalo: xem được chat Zalo của mọi nhân viên — CEO + Quản trị (D41-18, canViewAllZalo). salesOnly: Sales chỉ thấy khách CRM của mình. */
export interface Viewer { userId: string; allZalo: boolean; salesOnly: boolean }

export interface QueueRow {
  id: string; channel: string; display_name: string | null; stage: string; mode: string; owner_user_id: string | null; owner_name: string | null; lead_id: string | null;
  opted_out: boolean; work_scope: string | null; last_inbound_at: string | null; last_at: string | null; last_body: string | null; last_dir: string | null; last_author: string | null;
  next_action: string | null; next_action_at: string | null; next_care_at: string | null; company: string | null; lead_score: number | null; need: string | null;
  drafts_pending: number; drafts_blocked: number; quotes_pending: number; care_open: number; other_convs: number; other_channels: string[] | null;
  waiting: boolean; late: boolean; need_sales: boolean; approval: boolean; closed: boolean; ly_do: string | null; out_window: boolean;
}
export type TabCounts = Record<Tab, number>;

const VN_TODAY = "(date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh')";
const likeEsc = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

/** Cờ tác nghiệp (cùng định nghĩa ở KPI và hàng đợi):
 *  - waiting: tin cuối là của khách, chưa có tin gửi đi (người/AI/báo giá) sau đó. Tin Meta tự động KHÔNG tính là đã trả lời.
 *  - late: việc hội thoại (next_action_at) đã qua, HOẶC hạn chăm sóc CRM (leads.next_care_at) trước hôm nay — cùng cách CRM đếm "Quá hạn".
 *  - need_sales: AI đã chuyển người (mode human) nhưng chưa có Sales nhận — cùng định nghĩa v41_sales_followups 'can_sales_nhan'.
 *  - approval: còn tin nháp chờ duyệt/bị chặn hoặc báo giá chờ duyệt.
 *  Hội thoại đã thắng/mất, khách xin ngừng liên hệ, hoặc Zalo "ngoài công việc" không vào các tab xử lý. */
const BASE_SQL = `
  with base as (
    select c.id, c.channel, c.display_name, c.stage, c.mode, c.owner_user_id, u.full_name owner_name, c.lead_id, c.opted_out, c.work_scope,
           c.last_inbound_at, c.created_at, c.next_action, c.next_action_at, l.next_care_at, l.care_mode, l.lead_score, co.legal_name company,
           coalesce(l.need, l.product_interest, c.profile->'san_pham'->>'v') need,
           lo.at last_out_at, lm.body last_body, lm.direction last_dir, lm.author_kind last_author, lm.at last_at,
           coalesce(dr.pending, 0)::int drafts_pending, coalesce(dr.blocked, 0)::int drafts_blocked, coalesce(qp.n, 0)::int quotes_pending, coalesce(ct.n, 0)::int care_open,
           (case when c.lead_id is null then 0 else (select count(*) from kmc.sales_conversations c2 where c2.lead_id = c.lead_id and c2.id <> c.id) end)::int other_convs,
           (case when c.lead_id is not null then (select array_agg(distinct c2.channel) from kmc.sales_conversations c2 where c2.lead_id = c.lead_id and c2.id <> c.id and c2.channel <> c.channel) end) other_channels,
           (c.stage in ('won','lost') or c.opted_out or coalesce(c.work_scope, 'work') = 'excluded') closed,
           fu.ly_do, (c.channel = 'messenger' and (c.last_inbound_at is null or c.last_inbound_at < now() - interval '24 hours')) out_window
      from kmc.sales_conversations c
      left join kmc.v41_sales_followups fu on fu.conversation_id = c.id
      left join kmc.users u on u.id = c.owner_user_id
      left join kmc.leads l on l.id = c.lead_id
      left join kmc.companies co on co.id = l.company_id
      left join lateral (select max(m.platform_at) at from kmc.sales_messages m where m.conversation_id = c.id and m.direction = 'out' and m.status = 'sent'
                           and coalesce(m.author_ref, '') not like 'meta:%') lo on true
      left join lateral (select m.body, m.direction, m.author_kind, m.platform_at at from kmc.sales_messages m where m.conversation_id = c.id and (m.direction = 'in' or m.status = 'sent')
                           order by m.platform_at desc, m.created_at desc limit 1) lm on true
      left join lateral (select count(*) filter (where m.status = 'pending_approval') pending, count(*) filter (where m.status = 'blocked') blocked
                           from kmc.sales_messages m where m.conversation_id = c.id and m.direction = 'out' and m.status in ('pending_approval','blocked')) dr on true
      left join lateral (select count(*) n from kmc.quotes q where q.conversation_id = c.id and q.status = 'pending_approval') qp on true
      left join lateral (select count(*) n from kmc.care_tasks t where c.lead_id is not null and t.lead_id = c.lead_id and t.status in ('open','pending_approval')) ct on true
     where ($1::boolean or ${zaloVisibleSql("c", "$2")})
       and ($4::text = '' or c.channel = $4) and ($6::text = '' or c.mode = $6) and ($7::text = '' or c.stage = $7)
       and ($5::text = '' or ($5 = 'me' and c.owner_user_id = $2::uuid) or ($5 = 'none' and c.owner_user_id is null) or c.owner_user_id::text = $5)
       and ($3::text = '' or concat_ws(' ', c.display_name, co.legal_name, l.contact_name, l.need, l.product_interest, l.project_name, c.profile->'ten_khach'->>'v',
                c.profile->'ten_cong_ty'->>'v', c.profile->'san_pham'->>'v', c.profile->'quy_cach'->>'v', c.next_action) ilike '%' || $3 || '%'
            or ($8::text <> '' and (regexp_replace(coalesce(l.contact_phone, ''), '\\D', '', 'g') like '%' || $8 || '%'
                                     or regexp_replace(coalesce(c.profile->'so_dien_thoai'->>'v', ''), '\\D', '', 'g') like '%' || $8 || '%')))
  ),
  f as (
    select b.*,
      (not b.closed and b.last_inbound_at is not null and (b.last_out_at is null or b.last_out_at < b.last_inbound_at)) waiting,
      (not b.closed and (b.next_action_at < now() or (b.care_mode is distinct from 'paused' and b.next_care_at < ${VN_TODAY}))) late,
      (not b.closed and b.mode = 'human' and b.owner_user_id is null) need_sales,
      (b.drafts_pending + b.drafts_blocked + b.quotes_pending > 0) approval
    from base b
  )`;

const TAB_SQL: Record<Tab, string> = { all: "true", late: "late", waiting: "waiting", need_sales: "need_sales", approval: "approval" };
const ACT = "coalesce(last_at, last_inbound_at, created_at)";
/** Thứ tự "Ưu tiên xử lý": khách đang chờ và còn nhắn được (chờ lâu nhất lên trước) → chờ duyệt → quá hạn → cần Sales nhận
 *  → chờ nhưng đã quá 24 giờ Messenger (phải gọi/Zalo) → còn lại → đã đóng. */
const RANK = `(case when waiting and not out_window then 0 when approval then 1 when late then 2 when need_sales then 3 when waiting then 4 when closed then 6 else 5 end)`;
const SORT_SQL: Record<Sort, string> = {
  priority: `${RANK}, (case when waiting and not out_window then last_inbound_at end) asc nulls last, ${ACT} desc`,
  recent: `${ACT} desc`,
  idle: `closed, ${ACT} asc`,
};

/** Cùng một khách (cùng lead_id) nhắn nhiều kênh → 1 dòng: chọn hội thoại ưu tiên nhất của khách đó; số đếm tính theo khách. */
const CUST = "coalesce(lead_id, id)";

/** Hàng đợi + bộ đếm theo tab trong MỘT truy vấn (bộ đếm áp cùng bộ lọc tìm kiếm/kênh/người/chế độ/giai đoạn). */
export async function salesQueue(c: PoolClient, v: Viewer, f: QueueFilters): Promise<{ rows: QueueRow[]; counts: TabCounts }> {
  const digits = f.q.replace(/\D/g, "");
  const r = (await c.query(
    `${BASE_SQL}
     select (select json_build_object('all', count(distinct ${CUST}), 'late', count(distinct ${CUST}) filter (where late), 'waiting', count(distinct ${CUST}) filter (where waiting),
                                      'need_sales', count(distinct ${CUST}) filter (where need_sales), 'approval', count(distinct ${CUST}) filter (where approval)) from f) counts,
            (select coalesce(json_agg(x), '[]') from (
               select * from (select f.*, row_number() over (partition by ${CUST} order by ${SORT_SQL[f.sort]}) rn from f where ${TAB_SQL[f.tab]}) g
                where rn = 1 order by ${SORT_SQL[f.sort]} limit $9) x) rows`,
    [v.allZalo, v.userId, likeEsc(f.q), f.channel, f.owner, f.mode, f.stage, digits.length >= 4 ? digits : "", f.limit])).rows[0];
  return { rows: r.rows as QueueRow[], counts: r.counts as TabCounts };
}

export interface SalesKpis {
  new7: number; need_sales: number; held_by_sales: number; late: number; waiting: number; drafts_pending: number; drafts_blocked: number;
  quotes_sent_30d: number; quotes_pending: number; revenue_month: number | null; crm_open: number; care_open: number; ai_cost_30d: number | null;
}

/** 6 KPI + dải tóm tắt. Mỗi số ghi rõ kỳ và nguồn ở giao diện. Doanh số: null = chưa có dữ liệu đơn hàng xác nhận nào (chưa xác định), không phải 0. */
export async function salesKpis(c: PoolClient, v: Viewer, showCost: boolean): Promise<SalesKpis> {
  const flags = (await c.query(
    `${BASE_SQL}
     select (select count(*) from f where created_at > now() - interval '7 days')::int new7,
            (select count(distinct ${CUST}) from f where need_sales)::int need_sales,
            (select count(*) from f where mode = 'human' and not closed)::int held_by_sales,
            (select count(distinct ${CUST}) from f where late)::int late, (select count(distinct ${CUST}) from f where waiting)::int waiting,
            (select coalesce(sum(drafts_pending), 0) from f)::int drafts_pending, (select coalesce(sum(drafts_blocked), 0) from f where not closed)::int drafts_blocked`,
    [v.allZalo, v.userId, "", "", "", "", "", ""])).rows[0];
  const money = (await c.query(
    `with l as (select id, stage from kmc.leads l where l.merged_into is null and not l.is_test and ${leadVisibleSql("l", "$1", "$2")})
     select (select count(*) from kmc.quotes q where q.status in ('sent','accepted') and q.sent_at > now() - interval '30 days'
               and (not $1::boolean or q.lead_id in (select id from l)))::int quotes_sent_30d,
            (select count(*) from kmc.quotes q where q.status = 'pending_approval' and (not $1::boolean or q.lead_id in (select id from l)))::int quotes_pending,
            (select case when not exists (select 1 from kmc.orders where status = 'confirmed') then null
                    else coalesce(sum(o.actual_revenue), 0) end
               from kmc.orders o join l on l.id = o.lead_id where o.status = 'confirmed'
                and date_trunc('month', coalesce(o.confirmed_at, o.created_at) at time zone 'Asia/Ho_Chi_Minh') = date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')) revenue_month,
            (select count(*) from l where l.stage in ('new','assigned','qualifying','qualified','rfq','quoted','sample','negotiating'))::int crm_open,
            (select count(*) from kmc.care_tasks t join l on l.id = t.lead_id where t.status in ('open','pending_approval'))::int care_open,
            (select coalesce(sum((m.ai_meta->>'cost_vnd')::numeric), 0) from kmc.sales_messages m
              where $3::boolean and m.author_kind = 'sales_ai' and m.created_at > now() - interval '30 days')::float ai_cost_30d`,
    [v.salesOnly, v.userId, showCost])).rows[0];
  return { ...flags, ...money, revenue_month: money.revenue_month === null ? null : Number(money.revenue_month), ai_cost_30d: showCost ? money.ai_cost_30d : null };
}

/** Hội thoại đang chọn: thông tin hội thoại + hồ sơ CRM + tin (300 tin MỚI NHẤT, xếp cũ→mới) + tệp + báo giá/việc chăm sóc đang mở. Chỉ tải cho 1 hội thoại. */
export async function conversationDetail(c: PoolClient, v: Viewer, convId: string, opts: { merged?: boolean } = {}) {
  if (!/^[0-9a-f-]{36}$/.test(convId)) return null;
  const conv = (await c.query(
    `select c.*, u.full_name owner_name, za.phone zalo_phone, za.status zalo_status,
            l.contact_name lead_contact, l.contact_phone lead_phone, l.segment lead_segment, l.lead_score, l.stage lead_stage, l.next_care_at, l.care_mode,
            l.need lead_need, l.qty_estimate, l.product_interest, l.project_name, l.source lead_source, l.sales_owner, lu.full_name crm_owner_name,
            co.legal_name company, l.last_contact_at, l.last_customer_reply_at
       from kmc.sales_conversations c left join kmc.users u on u.id = c.owner_user_id left join kmc.zalo_accounts za on za.id = c.zalo_account_id
       left join kmc.leads l on l.id = c.lead_id left join kmc.users lu on lu.id = l.sales_owner left join kmc.companies co on co.id = l.company_id
      where c.id = $1 and ($2::boolean or ${zaloVisibleSql("c", "$3")})`, [convId, v.allZalo, v.userId])).rows[0] ?? null;
  if (!conv) return null;
  const msgs = (await c.query(
    `select * from (select m.id, m.direction, m.author_kind, m.author_ref, m.body, m.status, m.platform_at, m.created_at, m.block_reason, m.original_body, m.ai_meta,
                           m.based_on_msg_id, (select i.body from kmc.sales_messages i where i.id = m.based_on_msg_id) cau_khach
                      from kmc.sales_messages m where m.conversation_id = $1 order by m.platform_at desc, m.created_at desc limit 300) x order by platform_at, created_at`,
    [convId])).rows;
  const files = (await c.query(
    `select f.id, f.message_id, f.kind, f.file_name, f.fetch_status, f.version_check, q.quote_ref from kmc.sales_message_files f
       join kmc.sales_messages m on m.id = f.message_id left join kmc.quotes q on q.id = f.quote_id where m.conversation_id = $1`, [convId])).rows;
  const quotes = (await c.query(
    `select q.id, q.quote_ref, q.amount_vnd, q.items, q.valid_until, q.required_role, q.computed_by from kmc.quotes q
      where q.conversation_id = $1 and q.status = 'pending_approval' order by q.created_at limit 5`, [convId])).rows;
  const care = conv.lead_id ? (await c.query(
    `select id, title, status, due_at, channel from kmc.care_tasks where lead_id = $1 and status in ('open','pending_approval') order by due_at limit 3`, [conv.lead_id])).rows : [];
  // Các kênh khác của CÙNG khách (cùng lead_id). Zalo của nick người khác (D41-18): chỉ biết có, không có nội dung (can_open = false).
  const linked = conv.lead_id ? (await c.query(
    `select c.id, c.channel, c.display_name, u.full_name owner_name, ($3::boolean or ${zaloVisibleSql("c", "$4")}) can_open
       from kmc.sales_conversations c left join kmc.users u on u.id = c.owner_user_id
      where c.lead_id = $1 and c.id <> $2 and coalesce(c.work_scope, 'work') = 'work' order by c.channel, c.created_at limit 6`,
    [conv.lead_id, convId, v.allZalo, v.userId])).rows : [];
  const others = linked.filter((o) => o.can_open);
  const hiddenOthers = linked.filter((o) => !o.can_open).map((o) => ({ channel: o.channel, owner_name: o.owner_name }));
  // Gộp kênh: lịch sử nối tiếp theo thời gian (tin khách + tin đã gửi của kênh khác; nháp/chờ duyệt kênh khác không hiện ở đây).
  const merged = !!opts.merged && others.length > 0;
  if (merged) {
    const ids = others.map((o) => o.id);
    const extra = (await c.query(
      `select * from (select m.id, m.conversation_id, m.direction, m.author_kind, m.author_ref, m.body, m.status, m.platform_at, m.created_at, m.block_reason, m.original_body,
                             null::jsonb ai_meta, null::uuid based_on_msg_id, null::text cau_khach, c.channel
                        from kmc.sales_messages m join kmc.sales_conversations c on c.id = m.conversation_id
                       where m.conversation_id = any($1::uuid[]) and (m.direction = 'in' or m.status = 'sent')
                       order by m.platform_at desc, m.created_at desc limit 300) x order by platform_at, created_at`, [ids])).rows;
    for (const m of msgs) m.channel = conv.channel;
    msgs.push(...extra);
    msgs.sort((a, b) => new Date(a.platform_at).getTime() - new Date(b.platform_at).getTime() || new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    files.push(...(await c.query(
      `select f.id, f.message_id, f.kind, f.file_name, f.fetch_status, f.version_check, q.quote_ref from kmc.sales_message_files f
         join kmc.sales_messages m on m.id = f.message_id left join kmc.quotes q on q.id = f.quote_id where m.conversation_id = any($1::uuid[])`, [ids])).rows);
  }
  // Khách đa kênh: cuộc chat Zalo CHƯA gắn khách nhưng có SĐT đã xác nhận trùng SĐT khách CRM này → gợi ý để người có quyền bấm gắn (không tự gộp).
  // Người không xem được nick đó (D41-18) chỉ biết "khách có Zalo với nick của X", không có liên kết/nội dung.
  const zaloSame = conv.lead_id && conv.lead_phone ? (await c.query(
    `select z.id, z.display_name, u.full_name owner_name, ($2::boolean or z.owner_user_id = $3::uuid) can_open from kmc.sales_conversations z
       left join kmc.users u on u.id = z.owner_user_id
      where z.channel = 'zalo' and z.lead_id is null and z.id <> $4 and coalesce(z.work_scope, 'work') = 'work'
        and z.profile->'so_dien_thoai'->>'s' = 'confirmed' and z.profile->'so_dien_thoai'->>'v' = $1 limit 5`,
    [conv.lead_phone, v.allZalo, v.userId, convId])).rows : [];
  return { conv, msgs, files, quotes, care, others, hiddenOthers, merged, zaloSame };
}

/** Tìm khách CRM để gắn cuộc chat Zalo chưa có khách (tên, công ty, SĐT ≥4 số). Chỉ khách người xem được thấy trong CRM. */
export async function leadSearch(c: PoolClient, v: Viewer, q: string) {
  const s = q.trim().slice(0, 60);
  const digits = s.replace(/\D/g, "");
  if (s.length < 2) return [];
  return (await c.query(
    `select l.id, coalesce(l.contact_name, co.legal_name, 'Khách') contact, co.legal_name company, l.contact_phone phone, l.stage,
            coalesce(l.need, l.product_interest) need
       from kmc.leads l left join kmc.companies co on co.id = l.company_id
      where l.merged_into is null and not l.is_test and l.stage not in ('lost','opted_out') and ${leadVisibleSql("l", "$1", "$2")}
        and (l.contact_name ilike $3 escape '\\' or co.legal_name ilike $3 escape '\\' or ($4 <> '' and l.contact_phone like '%' || $4 || '%'))
      order by l.last_contact_at desc nulls last limit 8`,
    [v.salesOnly, v.userId, `%${likeEsc(s)}%`, digits.length >= 4 ? digits : ""])).rows as
    { id: string; contact: string; company: string | null; phone: string | null; stage: string; need: string | null }[];
}
