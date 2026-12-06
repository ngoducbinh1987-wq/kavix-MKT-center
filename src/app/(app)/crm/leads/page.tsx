import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { createLeadAction } from "@/app/actions/domain";
import { STAGE_LABEL, STAGES } from "@/core/leads";
import { PROVINCES } from "@/core/dealer/provinces";
import { Flash, PageHead, Empty, When, Hidden, BackLink } from "@/components/ui";

type SP = Promise<Record<string, string | string[] | undefined>>;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const TYPE: Record<string, string> = { rfq: "Báo giá", dealer_application: "Đăng ký đại lý", project: "Dự án", contact: "Liên hệ", manual: "Nhập tay" };

export default async function LeadsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  const stage = s(sp.stage);
  const mine = s(sp.mine) === "1" || u.role === "sales";
  const sla = s(sp.sla) === "breach";
  const rows = await db(u, async (c) => (await c.query(
    `select l.*, u.full_name owner_name, co.legal_name company from kmc.leads l left join kmc.users u on u.id = l.sales_owner left join kmc.companies co on co.id = l.company_id
     where ($1 = '' or l.stage = $1) and (not $2 or l.sales_owner = $3) and (not $4 or (l.stage in ('new','assigned') and l.sla_due_at < now()))
     order by l.created_at desc limit 200`, [stage, mine, u.userId, sla])).rows);

  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/crm">Đại lý & khách hàng</BackLink>
      <PageHead title="Lead & yêu cầu báo giá" sub={u.role === "sales" ? "Lead được giao cho bạn" : "Prospect tìm được không tính là lead. Sales xác nhận lead đủ điều kiện, RFQ và đơn hàng."} />
      <form className="card tight row">
        <select name="stage" defaultValue={stage} aria-label="Giai đoạn" style={{ flex: "1 1 140px" }}><option value="">Mọi giai đoạn</option>{STAGES.map((x) => <option key={x} value={x}>{STAGE_LABEL[x]}</option>)}</select>
        {u.role !== "sales" && <label className="check"><input type="checkbox" name="mine" value="1" defaultChecked={s(sp.mine) === "1"} /> Của tôi</label>}
        <label className="check"><input type="checkbox" name="sla" value="breach" defaultChecked={sla} /> Quá SLA</label>
        <button className="small">Lọc</button>
      </form>

      {can(u.role, "lead.create") && (
        <details className="card" open={s(sp.new) === "1"}>
          <summary>+ Thêm lead (Sales nhập / khách gọi điện)</summary>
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
            <button className="primary full">Lưu lead</button>
          </form>
        </details>
      )}

      <section className="card">
        {rows.length === 0 ? <Empty>Chưa có lead. Khi form báo giá/đại lý trên kavix.vn được nối webhook, lead sẽ tự vào đây.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Lead</th><th>Loại</th><th>Giai đoạn</th><th>Phụ trách</th><th>SLA</th><th>Tạo</th></tr></thead>
            <tbody>{rows.map((l) => {
              const breach = ["new", "assigned"].includes(l.stage) && l.sla_due_at && new Date(l.sla_due_at) < new Date();
              return (
                <tr key={l.id}>
                  <td><Link href={`/crm/leads/${l.id}`}>{l.company ?? l.contact_name ?? "(chưa rõ tên)"}</Link><div className="muted">{(l.need ?? "").slice(0, 80)}{l.province ? ` · ${l.province}` : ""}</div></td>
                  <td>{TYPE[l.lead_type] ?? l.lead_type}</td>
                  <td><span className={`chip ${l.stage === "won" ? "ok" : l.stage === "opted_out" || l.stage === "lost" ? "" : "info"}`}>{STAGE_LABEL[l.stage]}</span></td>
                  <td>{l.owner_name ?? <span className="muted">Chưa giao</span>}</td>
                  <td>{breach ? <span className="chip bad">Quá hạn</span> : l.sla_due_at ? <When d={l.sla_due_at} /> : "—"}</td>
                  <td><When d={l.created_at} /></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
