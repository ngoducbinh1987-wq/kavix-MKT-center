/* CRM — Chăm sóc & hiệu quả (yêu cầu CEO mục 6): khách theo từng Sales, tiềm năng/báo giá/đàm phán/đã chốt, quá hạn chăm sóc, chờ phản hồi,
   tỷ lệ Facebook → Zalo, hiệu quả chăm sóc AI, chi phí AI/khách và /đơn. Việc chăm sóc của tôi. Trùng hồ sơ (quản lý). Cài đặt AI (CEO).
   Quản lý kinh doanh/CEO thấy toàn bộ; Sales chỉ thấy số và việc của mình. Không có dữ liệu → "chưa xác định". */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { fmtDateTime, fmtVnd } from "@/lib/util";
import { Flash, PageHead, Empty, Hidden, BackLink } from "@/components/ui";
import { crmScope } from "@/crm/access";
import { careBoard, duplicateGroups } from "@/crm/customers";
import { crmCareSettings, crmFinishTask, crmMerge } from "@/app/actions/crm";

type SP = Promise<Record<string, string | string[] | undefined>>;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const na = (v: number | null | undefined, suffix = "") => (v === null || v === undefined ? "chưa xác định" : `${v.toLocaleString("vi-VN")}${suffix}`);

function Kpi({ label, value, src, href }: { label: string; value: string; src?: string; href?: string }) {
  const body = <><div className="label">{label}</div><div className={`value${value === "chưa xác định" ? " na" : ""}`} style={value === "chưa xác định" ? { fontSize: 16 } : undefined}>{value}</div>{src && <div className="src">{src}</div>}</>;
  return href ? <Link className="kpi-card link" href={href}>{body}</Link> : <div className="kpi-card">{body}</div>;
}

export default async function CarePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  const tab = s(sp.tab) || "board";
  const v = { userId: u.userId, role: u.role, orgId: u.orgId };
  const d = await db(u, async (c) => {
    const scope = await crmScope(c, v);
    const board = await careBoard(c, v, scope.mgr);
    const tasks = tab === "tasks" ? (await c.query(
      `select t.*, l.contact_name, l.contact_phone, co.legal_name company, us.full_name assignee_name from kmc.care_tasks t join kmc.leads l on l.id = t.lead_id
         left join kmc.companies co on co.id = l.company_id left join kmc.users us on us.id = t.assignee
        where t.status in ('open','pending_approval','queued') and ($1 or t.assignee = $2::uuid) and (not $3 or t.assignee = $2::uuid)
        order by t.due_at limit 100`, [scope.mgr, u.userId, s(sp.mine) === "1"])).rows : [];
    const dups = tab === "dup" && scope.mgr ? await duplicateGroups(c) : [];
    const st = (await c.query("select value from kmc.org_settings where key = 'sales_ai'")).rows[0]?.value ?? {};
    return { scope, board, tasks, dups, st };
  });
  const b = d.board;
  const tabs: [string, string][] = [["board", "Tổng quan"], ["tasks", `Việc chăm sóc (${b.open_tasks})`], ...(d.scope.mgr ? [["dup", "Trùng hồ sơ"] as [string, string]] : [])];

  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/crm/leads">Khách hàng</BackLink>
      <PageHead title="Chăm sóc & hiệu quả" sub={d.scope.mgr ? "Toàn bộ khách hàng và từng Sales · 30 ngày gần nhất" : "Khách được giao cho bạn · 30 ngày gần nhất"} />
      <div className="tabs">{tabs.map(([k, label]) => <Link key={k} className={`btn small ${tab === k ? "primary" : ""}`} href={`/crm/care?tab=${k}`}>{label}</Link>)}</div>

      {tab === "board" && (<>
        <div className="grid kpi" style={{ marginBottom: 12 }}>
          <Kpi label="Khách hàng" value={na(b.customers)} href="/crm/leads" />
          <Kpi label="Việc chăm sóc quá hạn" value={na(b.overdue_tasks)} src={`${b.open_tasks} việc đang mở`} href="/crm/care?tab=tasks" />
          <Kpi label="Facebook → Zalo" value={b.fb_zalo_rate === null ? "chưa xác định" : `${b.fb_zalo_rate}%`} src={`${b.fb_to_zalo}/${b.fb_total} khách Messenger đã sang Zalo`} />
          <Kpi label="Tỷ lệ khách phản hồi sau chăm sóc" value={b.reply_rate === null ? "chưa xác định" : `${b.reply_rate}%`} src={`${b.replied_72h}/${b.touches} lần chăm sóc, phản hồi trong 72 giờ`} />
          <Kpi label="Khách được chăm sóc → có đơn" value={b.care_conversion === null ? "chưa xác định" : `${b.care_conversion}%`} src={`${b.touched_ordered}/${b.leads_touched} khách`} />
          <Kpi label="Tin chăm sóc AI soạn" value={na(b.ai_drafts)} src={`${b.ai_sent} tin đã gửi qua KMC`} />
          <Kpi label="Chi phí AI 30 ngày" value={fmtVnd(b.ai_cost_30d)} src="Sales AI trả lời + AI chăm sóc" />
          <Kpi label="Chi phí AI / khách" value={b.cost_per_customer === null ? "chưa xác định" : fmtVnd(b.cost_per_customer)} />
          <Kpi label="Chi phí AI / đơn hàng" value={b.cost_per_order === null ? "chưa xác định" : fmtVnd(b.cost_per_order)} src={`${b.orders_30d ?? 0} khách có đơn xác nhận 30 ngày`} />
        </div>

        <section className="card">
          <h2>{d.scope.mgr ? "Theo từng Sales" : "Khách của tôi"}</h2>
          {b.perSales.length === 0 ? <Empty>Chưa có khách.</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Sales</th><th>Tổng</th><th>Tiềm năng cao</th><th>Đang báo giá</th><th>Đàm phán</th><th>Đã chốt</th><th>Quá hạn chăm sóc</th><th>Khách chờ mình</th><th>Chờ khách phản hồi</th></tr></thead>
              <tbody>{b.perSales.map((r) => (
                <tr key={r.id ?? "none"}>
                  <td>{r.id ? <Link href={`/crm/leads?owner=${r.id}`}>{r.name}</Link> : <Link href="/crm/leads?owner=none">{r.name}</Link>}</td>
                  <td>{r.total}</td><td>{r.tiem_nang}</td><td>{r.bao_gia}</td><td>{r.dam_phan}</td><td>{r.da_chot}</td>
                  <td>{r.qua_han > 0 ? <span className="chip bad">{r.qua_han}</span> : 0}</td>
                  <td>{r.cho_minh_tra_loi > 0 ? <span className="chip warn">{r.cho_minh_tra_loi}</span> : 0}</td><td>{r.cho_khach_phan_hoi}</td>
                </tr>))}</tbody>
            </table></div>)}
          <p className="muted">Khách chờ mình: khách nhắn sau lần liên hệ cuối của mình. Chờ khách phản hồi: mình liên hệ sau cùng, khách chưa trả lời quá 2 ngày.</p>
        </section>

        {u.role === "ceo" && (
          <section className="card">
            <h2>Cài đặt AI chăm sóc (chỉ CEO)</h2>
            <ul className="list">
              {([
                ["care_enabled", d.st.care_enabled !== false, "Lịch chăm sóc tự động", "Tạo việc + nội dung mẫu cho Sales khi khách đến hạn. 0 đ AI, không nhắn khách."],
                ["care_ai", d.st.care_ai === true, "AI soạn tin chăm sóc", "Gọi AI (Haiku, ≤300 đ/lượt) chỉ khi khách đến hạn và ở chế độ \"AI soạn\". Tính vào trần 10.000 đ/ngày của Sales AI."],
                ["care_auto_send", d.st.care_auto_send === true, "AI tự gửi chăm sóc", "Chỉ áp dụng khách ở chế độ \"AI tự gửi\" + hội thoại Messenger AI tự trả lời + trong 24 giờ. Chưa nên bật trước khi thử nghiệm xong."],
              ] as [string, boolean, string, string][]).map(([k, on, label, note]) => (
                <li key={k}><form action={crmCareSettings} className="row" style={{ justifyContent: "space-between" }}>
                  <Hidden name="key" value={k} /><Hidden name="on" value={on ? "0" : "1"} />
                  <span><b>{label}</b>: {on ? <span className="chip ok">đang bật</span> : <span className="chip">đang tắt</span>}<div className="muted">{note}</div></span>
                  <button className="small ghost">{on ? "Tắt" : "Bật"}</button>
                </form></li>))}
            </ul>
          </section>)}
      </>)}

      {tab === "tasks" && (
        <section className="card">
          <div className="row" style={{ justifyContent: "space-between" }}><h2 style={{ margin: 0 }}>Việc chăm sóc đang mở</h2>
            {d.scope.mgr && <Link className="btn small ghost" href={s(sp.mine) === "1" ? "/crm/care?tab=tasks" : "/crm/care?tab=tasks&mine=1"}>{s(sp.mine) === "1" ? "Xem tất cả" : "Chỉ của tôi"}</Link>}</div>
          {d.tasks.length === 0 ? <Empty>Không có việc chăm sóc đang mở.</Empty> : <ul className="list">{d.tasks.map((t) => {
            const late = new Date(t.due_at).getTime() < Date.now() - 86400_000;
            return (
              <li key={t.id}>
                <div><Link href={`/crm/leads/${t.lead_id}#cham-soc`} className="item-title">{t.contact_name ?? t.company ?? "(chưa rõ tên)"}</Link> {late && <span className="chip bad">Quá hạn</span>}
                  {t.status === "pending_approval" && <span className="chip info">Tin chờ duyệt</span>}</div>
                <div className="muted">{t.title} · {t.channel === "zalo" ? "Zalo (Sales gửi)" : t.channel === "messenger" ? "Messenger" : t.channel === "phone" ? "Gọi điện" : "Chưa có kênh"} · hạn {fmtDateTime(t.due_at)}{d.scope.mgr ? ` · ${t.assignee_name ?? "chưa giao"}` : ""}</div>
                {t.reason && <div className="muted">{t.reason}</div>}
                {t.body && <div className="copybox" style={{ marginTop: 4 }}>{t.body}</div>}
                {t.status === "open" && (d.scope.mgr || t.assignee === u.userId) && (
                  <form action={crmFinishTask} className="row" style={{ marginTop: 6 }}>
                    <Hidden name="lead" value={t.lead_id} /><Hidden name="task" value={t.id} /><Hidden name="back" value="care" />
                    <input name="note" placeholder="Kết quả" aria-label="Kết quả chăm sóc" style={{ flex: "2 1 180px" }} />
                    <label className="check"><input type="checkbox" name="replied" value="1" /> Khách phản hồi</label>
                    <button className="small primary" name="outcome" value="done">Đã chăm sóc</button><button className="small ghost" name="outcome" value="skipped">Bỏ qua</button>
                  </form>)}
                {t.status === "pending_approval" && <Link href="/sales" className="small">Duyệt ở trang Bán hàng →</Link>}
              </li>);
          })}</ul>}
        </section>)}

      {tab === "dup" && d.scope.mgr && (
        <section className="card">
          <h2>Hồ sơ có thể trùng</h2>
          {d.dups.length === 0 ? <Empty>Không phát hiện hồ sơ trùng số điện thoại/email.</Empty> : <ul className="list">{d.dups.map((g) => (
            <li key={g.k}>
              <form action={crmMerge} className="stack">
                <div><b>{g.k}</b> <span className="muted">· {g.n} hồ sơ</span></div>
                {(g.ids as string[]).map((id, i) => (
                  <label key={id} className="check"><input type="radio" name="primary" value={id} defaultChecked={i === 0} required /> Giữ làm hồ sơ chính: <Link href={`/crm/leads/${id}`}>{(g.names as string[])[i]}</Link></label>))}
                {(g.ids as string[]).map((id) => <Hidden key={id} name="secondary" value={id} />)}
                <button className="small">Gộp vào hồ sơ chính</button>
                <span className="muted">Không xóa dữ liệu; hội thoại chuyển về hồ sơ chính; bỏ gộp được trên hồ sơ chính.</span>
              </form>
            </li>))}</ul>}
        </section>)}
    </>
  );
}
