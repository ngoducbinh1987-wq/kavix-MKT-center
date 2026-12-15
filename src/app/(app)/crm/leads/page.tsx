/* CRM — danh sách khách hàng (hồ sơ thống nhất). Sales chỉ thấy khách được giao; quản lý kinh doanh/CEO thấy toàn bộ (kiểm ở server).
   Mặc định xếp "cần xử lý trước": khách chờ mình trả lời → quá hạn chăm sóc → sắp đến hạn. Desktop: bảng; điện thoại: thẻ. */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { createLeadAction } from "@/app/actions/domain";
import { STAGE_LABEL, STAGES } from "@/core/leads";
import { PROVINCES } from "@/core/dealer/provinces";
import { Flash, PageHead, Empty, Hidden, BackLink } from "@/components/ui";
import { crmScope, leadVisibleSql } from "@/crm/access";
import { MODE_VI, ZALO_VI, type CareMode, type ZaloState } from "@/crm/care/policy";
import { POTENTIAL_VI } from "@/crm/customers";
import { fmtDateTime } from "@/lib/util";

type SP = Promise<Record<string, string | string[] | undefined>>;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const MODE_SHORT: Record<string, string> = { auto: "AI tự gửi", approve: "AI soạn · duyệt", remind: "AI nhắc lịch", paused: "Tạm dừng" };
const CARE_FILTER: Record<string, string> = { due: "Đến hạn chăm sóc", overdue: "Quá hạn > 1 ngày", waiting: "Khách chờ trả lời", silent: "Chờ khách phản hồi", paused: "Tạm dừng" };

function careChip(l: Record<string, unknown>, now: number) {
  if (l.stage === "opted_out") return <span className="chip">Từ chối liên hệ</span>;
  if (l.care_mode === "paused") return <span className="chip">Tạm dừng</span>;
  if (!l.next_care_at) return <span className="muted">—</span>;
  const t = new Date(l.next_care_at as string).getTime();
  if (t < now - 86400_000) return <span className="chip bad">Quá hạn {Math.floor((now - t) / 86400_000)} ngày</span>;
  if (t <= now) return <span className="chip warn">Đến hạn</span>;
  return <span className="muted">{fmtDateTime(l.next_care_at as string)}</span>;
}

export default async function LeadsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  const f = { q: s(sp.q).slice(0, 80), stage: s(sp.stage), care: s(sp.care), owner: s(sp.owner), pot: s(sp.pot), ch: s(sp.ch), mode: s(sp.mode) };
  const d = await db(u, async (c) => {
    const scope = await crmScope(c, { userId: u.userId, role: u.role, orgId: u.orgId });
    const rows = (await c.query(
      `select l.id, l.contact_name, l.contact_title, l.contact_phone, l.stage, l.potential, l.priority, l.care_mode, l.next_care_at, l.last_contact_at,
              l.last_customer_reply_at, l.zalo_state, l.product_interest, l.need, l.province, l.created_at, l.sales_owner, u.full_name owner_name, co.legal_name company,
              exists (select 1 from kmc.sales_conversations cv where cv.lead_id = l.id and cv.channel = 'messenger') has_fb,
              exists (select 1 from kmc.sales_conversations cv where cv.lead_id = l.id and cv.channel = 'zalo') has_zalo,
              (select t.status from kmc.care_tasks t where t.lead_id = l.id and t.status in ('open','pending_approval','queued') limit 1) open_task,
              (l.last_customer_reply_at is not null and (l.last_contact_at is null or l.last_contact_at < l.last_customer_reply_at)) waiting
         from kmc.leads l left join kmc.users u on u.id = l.sales_owner left join kmc.companies co on co.id = l.company_id
        where l.merged_into is null and not l.is_test and ${leadVisibleSql("l", "$1", "$2")}
          and ($3 = '' or l.contact_name ilike '%' || $3 || '%' or l.contact_phone like '%' || regexp_replace($3, '\\D', '', 'g') || '%' and length(regexp_replace($3, '\\D', '', 'g')) >= 4
               or co.legal_name ilike '%' || $3 || '%' or l.project_name ilike '%' || $3 || '%' or l.contact_email ilike '%' || $3 || '%')
          and ($4 = '' or l.stage = $4)
          and ($5 = '' or ($5 = 'due' and l.next_care_at <= now() and l.care_mode <> 'paused')
                       or ($5 = 'overdue' and l.next_care_at < now() - interval '1 day' and l.care_mode <> 'paused')
                       or ($5 = 'waiting' and l.last_customer_reply_at is not null and (l.last_contact_at is null or l.last_contact_at < l.last_customer_reply_at))
                       or ($5 = 'silent' and l.last_contact_at is not null and (l.last_customer_reply_at is null or l.last_customer_reply_at < l.last_contact_at))
                       or ($5 = 'paused' and l.care_mode = 'paused'))
          and ($6 = '' or ($6 = 'me' and l.sales_owner = $2::uuid) or ($6 = 'none' and l.sales_owner is null) or l.sales_owner::text = $6)
          and ($7 = '' or l.potential = $7)
          and ($8 = '' or ($8 = 'zalo' and (l.zalo_state = 'connected' or exists (select 1 from kmc.sales_conversations cv where cv.lead_id = l.id and cv.channel = 'zalo')))
                       or ($8 = 'fb_only' and l.contact_phone is null) or ($8 = 'phone_no_zalo' and l.contact_phone is not null and l.zalo_state <> 'connected'))
          and ($9 = '' or l.care_mode = $9)
        order by (l.last_customer_reply_at is not null and (l.last_contact_at is null or l.last_contact_at < l.last_customer_reply_at) and l.stage not in ('won','lost','opted_out')) desc,
                 case when l.care_mode = 'paused' or l.stage = 'opted_out' then 1 else 0 end, l.next_care_at asc nulls last, l.created_at desc
        limit 300`,
      [scope.salesOnly, u.userId, f.q, f.stage, f.care, scope.mgr ? f.owner : "", f.pot, f.ch, f.mode])).rows;
    const owners = scope.mgr ? (await c.query("select id, full_name from kmc.users where status = 'active' and (role = 'sales' or is_sales_lead or role = 'ceo') order by full_name")).rows : [];
    const dups = scope.mgr ? Number((await c.query(
      `select count(*) n from (select contact_phone from kmc.leads where merged_into is null and contact_phone is not null and not is_test group by 1 having count(*) > 1) x`)).rows[0].n) : 0;
    return { rows, scope, owners, dups };
  });
  const now = Date.now();
  const filtered = Object.values(f).some(Boolean);

  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/crm">Đại lý & khách hàng</BackLink>
      <PageHead title="Khách hàng" sub={d.scope.salesOnly ? `${d.rows.length} khách được giao cho bạn` : `${d.rows.length} khách${filtered ? " (đang lọc)" : ""} · hồ sơ thống nhất Messenger, Zalo, báo giá, đơn hàng`}>
        <Link className="btn small" href="/crm/care">Chăm sóc & hiệu quả →</Link>
        {d.dups > 0 && <Link className="btn small" href="/crm/care?tab=dup">Trùng hồ sơ ({d.dups})</Link>}
      </PageHead>

      <form className="card tight row">
        <input type="search" name="q" defaultValue={f.q} placeholder="Tên, SĐT, công ty, dự án" aria-label="Tìm khách" style={{ flex: "2 1 180px" }} />
        <select name="care" defaultValue={f.care} aria-label="Chăm sóc" style={{ flex: "1 1 150px" }}><option value="">Mọi tình trạng chăm sóc</option>{Object.entries(CARE_FILTER).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select name="stage" defaultValue={f.stage} aria-label="Giai đoạn" style={{ flex: "1 1 130px" }}><option value="">Mọi giai đoạn</option>{STAGES.map((x) => <option key={x} value={x}>{STAGE_LABEL[x]}</option>)}</select>
        {d.scope.mgr && <select name="owner" defaultValue={f.owner} aria-label="Sales phụ trách" style={{ flex: "1 1 130px" }}><option value="">Mọi Sales</option><option value="me">Của tôi</option><option value="none">Chưa giao</option>
          {d.owners.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}</select>}
        <select name="pot" defaultValue={f.pot} aria-label="Tiềm năng" style={{ flex: "1 1 110px" }}><option value="">Mọi mức tiềm năng</option>{Object.entries(POTENTIAL_VI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select name="ch" defaultValue={f.ch} aria-label="Kênh" style={{ flex: "1 1 130px" }}><option value="">Mọi kênh</option><option value="fb_only">Chỉ Messenger (chưa có SĐT)</option>
          <option value="phone_no_zalo">Có SĐT, chưa Zalo</option><option value="zalo">Đã Zalo</option></select>
        <select name="mode" defaultValue={f.mode} aria-label="Chế độ chăm sóc" style={{ flex: "1 1 130px" }}><option value="">Mọi chế độ</option>{Object.entries(MODE_SHORT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="small">Lọc</button>{filtered && <Link className="btn small ghost" href="/crm/leads">Bỏ lọc</Link>}
      </form>

      {can(u.role, "lead.create") && (
        <details className="card" open={s(sp.new) === "1"}>
          <summary>+ Thêm khách (Sales nhập / khách gọi điện)</summary>
          <form action={createLeadAction} style={{ marginTop: 8 }}>
            {s(sp.company) && <Hidden name="company_id" value={s(sp.company)} />}
            <div className="grid two">
              <div className="field"><label htmlFor="ln">Người liên hệ</label><input id="ln" name="contact_name" type="text" /></div>
              <div className="field"><label htmlFor="lp">Điện thoại</label><input id="lp" name="phone" type="text" inputMode="tel" /></div>
              <div className="field"><label htmlFor="le">Email</label><input id="le" name="email" type="email" /></div>
              <div className="field"><label htmlFor="lpv">Tỉnh</label><select id="lpv" name="province"><option value="">—</option>{PROVINCES.map((p) => <option key={p}>{p}</option>)}</select></div>
              <div className="field"><label htmlFor="lt">Loại</label><select id="lt" name="lead_type"><option value="rfq">Yêu cầu báo giá</option><option value="dealer_application">Đăng ký đại lý</option><option value="project">Dự án</option><option value="manual">Khác</option></select></div>
              <div className="field"><label htmlFor="lpi">Sản phẩm quan tâm</label><input id="lpi" name="product_interest" type="text" /></div>
            </div>
            <div className="field"><label htmlFor="lneed">Nhu cầu</label><textarea id="lneed" name="need" /></div>
            <label className="check field"><input type="checkbox" name="consent" value="given" /> Khách đồng ý để KAVIX liên hệ lại</label>
            <p className="muted">Trùng số điện thoại với khách đã có → hệ thống mở hồ sơ cũ, không tạo trùng.</p>
            <button className="primary full">Lưu khách</button>
          </form>
        </details>
      )}

      <section className="card">
        {d.rows.length === 0 ? <Empty>{filtered ? "Không có khách khớp bộ lọc." : "Chưa có khách. Lead từ Messenger, form website, quảng cáo và Zalo sẽ tự vào đây."}</Empty> : (<>
          <div className="table-wrap crm-table"><table>
            <thead><tr><th>Khách</th><th>Giai đoạn</th><th>Sales</th><th>Kênh</th><th>Liên hệ gần nhất</th><th>Chăm sóc tiếp</th><th>Chế độ</th></tr></thead>
            <tbody>{d.rows.map((l) => (
              <tr key={l.id}>
                <td style={{ minWidth: 200 }}><Link href={`/crm/leads/${l.id}`} className="item-title">{l.contact_name ?? l.company ?? "(chưa rõ tên)"}</Link>
                  {l.waiting && !["won", "lost", "opted_out"].includes(l.stage) && <> <span className="chip bad">Khách chờ trả lời</span></>}
                  <div className="muted">{[l.contact_title, l.company, l.product_interest ?? (l.need ?? "").slice(0, 60), l.province].filter(Boolean).join(" · ")}</div></td>
                <td><span className={`chip ${l.stage === "won" ? "ok" : ["lost", "opted_out"].includes(l.stage) ? "" : "info"}`}>{STAGE_LABEL[l.stage] ?? l.stage}</span>
                  {l.potential && <div className="muted">Tiềm năng {POTENTIAL_VI[l.potential]?.toLowerCase()}</div>}</td>
                <td>{l.owner_name ?? <span className="chip warn">Chưa giao</span>}</td>
                <td><div className="row" style={{ gap: 4 }}>{l.has_fb && <span className="chip info">Messenger</span>}{(l.has_zalo || l.zalo_state === "connected") && <span className="chip ok">Zalo</span>}
                  {l.contact_phone && l.zalo_state !== "connected" && !l.has_zalo && <span className="chip" title={ZALO_VI[l.zalo_state as ZaloState]}>SĐT</span>}</div></td>
                <td>{l.last_contact_at ? fmtDateTime(l.last_contact_at) : <span className="muted">Chưa liên hệ</span>}</td>
                <td>{careChip(l, now)}{l.open_task && <div className="muted">{l.open_task === "pending_approval" ? "Tin chờ duyệt" : "Có việc đang mở"}</div>}</td>
                <td className="muted" title={MODE_VI[l.care_mode as CareMode]}>{MODE_SHORT[l.care_mode]}</td>
              </tr>))}</tbody>
          </table></div>
          <div className="crm-cards">{d.rows.map((l) => (
            <Link key={l.id} href={`/crm/leads/${l.id}`} className="crm-card">
              <div className="item-title">{l.contact_name ?? l.company ?? "(chưa rõ tên)"} {l.waiting && !["won", "lost", "opted_out"].includes(l.stage) && <span className="chip bad">Chờ trả lời</span>}</div>
              <div className="muted">{[l.company, l.product_interest].filter(Boolean).join(" · ")}</div>
              <div className="crm-meta"><span className="chip info">{STAGE_LABEL[l.stage] ?? l.stage}</span>{careChip(l, now)}
                {l.has_fb && <span>Messenger</span>}{(l.has_zalo || l.zalo_state === "connected") && <span>Zalo</span>}<span>{l.owner_name ?? "Chưa giao"}</span><span>{MODE_SHORT[l.care_mode]}</span></div>
            </Link>))}</div>
        </>)}
      </section>
    </>
  );
}
