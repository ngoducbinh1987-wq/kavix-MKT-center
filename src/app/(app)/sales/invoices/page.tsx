/* Doanh thu = hóa đơn MISA (Kavix xuất cho nhà phân phối), tính theo ngày hóa đơn, tiền hàng chưa VAT (CEO 18/12/2026).
   Nhập: dán bảng kê hóa đơn từ MISA (copy từ Excel) hoặc nhập tay; gắn hóa đơn vào hợp đồng để biết doanh thu của từng khách/báo giá. */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Empty, Hidden } from "@/components/ui";
import { QuoteTabs } from "@/components/sales/QuoteTabs";
import { salesMoneyKpis } from "@/v41/sales_quotes";
import { listInvoices, contractOptions } from "@/v41/sales_quotes_view";
import { addInvoiceAction, importMisaAction, linkInvoiceAction, cancelInvoiceAction } from "@/app/actions/quotes";
import { ictDate } from "@/lib/util";

const vnd = (v: number | null) => (v == null ? "—" : Math.round(v).toLocaleString("vi-VN"));

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : ictDate().slice(0, 7);
  const d = await db(u, async (c) => ({ k: await salesMoneyKpis(c, month), rows: await listInvoices(c, month), contracts: await contractOptions(c) }));
  const canEdit = ["ceo", "admin", "sales"].includes(u.role);
  const [y, m] = month.split("-").map(Number);
  const prev = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}`, next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}`;
  const Contracts = ({ value }: { value?: string | null }) => (
    <select name="order" defaultValue={value ?? ""} aria-label="Hợp đồng"><option value="">Chưa gắn hợp đồng</option>
      {d.contracts.map((o) => <option key={o.id} value={o.id}>{o.no}{o.contact_name ? ` · ${o.contact_name}` : ""}{o.distributor ? ` · ${o.distributor}` : ""}</option>)}</select>
  );
  return (
    <>
      <PageHead title="Báo giá & doanh thu" sub="Doanh thu tính theo ngày xuất hóa đơn MISA, tiền hàng chưa VAT. Hóa đơn xuất cho nhà phân phối." />
      <QuoteTabs active="invoices" ceo={u.role === "ceo"} />
      <Flash sp={sp} />
      <section className="card">
        <div className="row between"><h2>Tháng {m}/{y}</h2>
          <div className="row"><Link className="btn small" href={`/sales/invoices?m=${prev}`}>← Tháng trước</Link><Link className="btn small" href={`/sales/invoices?m=${next}`}>Tháng sau →</Link></div></div>
        <div className="kpis">
          <div className="kpi-card"><div className="label">Doanh thu (chưa VAT)</div><div className="value">{vnd(d.k.revenue_v)}</div><div className="src">{d.k.invoices_n} hóa đơn</div></div>
          <div className="kpi-card"><div className="label">Chưa gắn hợp đồng</div><div className="value">{d.k.invoices_unlinked}</div><div className="src">gắn để biết doanh thu theo khách</div></div>
          <div className="kpi-card"><div className="label">Doanh số ký hợp đồng</div><div className="value">{vnd(d.k.contracts_v)}</div><div className="src">{d.k.contracts_n} hợp đồng</div></div>
        </div>
      </section>

      {canEdit && (
        <section className="card">
          <h2>Nhập hóa đơn từ MISA</h2>
          <details open={!d.rows.length}>
            <summary>Dán bảng kê hóa đơn (nhanh nhất)</summary>
            <p className="muted">Trong MISA, xuất Bảng kê hóa đơn bán ra ra Excel, chọn cả bảng kể cả dòng tiêu đề, copy rồi dán vào ô dưới. Cần các cột: Số hóa đơn, Ngày hóa đơn, Tiền hàng (chưa thuế); có thêm Ký hiệu, Tên người mua, Mã số thuế, Tiền thuế, Tổng tiền thì càng tốt. Hóa đơn đã có sẽ được bỏ qua.</p>
            <form action={importMisaAction} className="stack">
              <textarea name="paste" rows={8} required aria-label="Bảng kê hóa đơn" placeholder={"Ký hiệu\tSố hóa đơn\tNgày hóa đơn\tTên người mua\tMã số thuế\tTiền hàng\tTiền thuế\tTổng tiền"} />
              <div className="row"><button className="primary">Nhập hóa đơn</button></div>
            </form>
          </details>
          <details>
            <summary>Nhập tay một hóa đơn</summary>
            <form action={addInvoiceAction} className="stack">
              <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
                <div className="field"><label htmlFor="series">Ký hiệu</label><input type="text" id="series" name="series" maxLength={20} /></div>
                <div className="field"><label htmlFor="no">Số hóa đơn</label><input type="text" id="no" name="no" maxLength={40} required /></div>
                <div className="field"><label htmlFor="date">Ngày hóa đơn</label><input type="date" id="date" name="date" required /></div>
                <div className="field"><label htmlFor="buyer">Nhà phân phối (người mua)</label><input type="text" id="buyer" name="buyer" maxLength={200} /></div>
                <div className="field"><label htmlFor="tax_code">Mã số thuế người mua</label><input type="text" id="tax_code" name="tax_code" maxLength={20} /></div>
                <div className="field"><label htmlFor="amount">Tiền hàng chưa VAT</label><input type="text" id="amount" name="amount" inputMode="numeric" required /></div>
                <div className="field"><label htmlFor="vat">Tiền thuế</label><input type="text" id="vat" name="vat" inputMode="numeric" /></div>
                <div className="field"><label htmlFor="total">Tổng thanh toán</label><input type="text" id="total" name="total" inputMode="numeric" /></div>
                <div className="field"><label>Hợp đồng</label><Contracts /></div>
              </div>
              <div className="row"><button className="primary">Lưu hóa đơn</button></div>
            </form>
          </details>
        </section>
      )}

      <section className="card">
        <h2>Hóa đơn tháng {m}/{y} ({d.rows.length})</h2>
        {!d.rows.length ? <Empty>Chưa có hóa đơn nào trong tháng.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Số hóa đơn</th><th>Ngày</th><th>Người mua</th><th className="num">Tiền hàng (chưa VAT)</th><th className="num">Tổng</th><th>Hợp đồng</th><th /></tr></thead>
            <tbody>{d.rows.map((r) => (
              <tr key={r.id} style={r.status === "cancelled" ? { opacity: 0.5 } : undefined}>
                <td><b>{r.invoice_series ? `${r.invoice_series}-` : ""}{r.invoice_no}</b>{r.status === "cancelled" && <div className="chip bad">Đã hủy</div>}</td>
                <td>{r.invoice_date.split("-").reverse().join("/")}</td>
                <td>{r.buyer_name ?? "—"}{r.buyer_tax_code ? <div className="muted">MST {r.buyer_tax_code}</div> : null}</td>
                <td className="num">{vnd(r.amount)}</td><td className="num">{vnd(r.total)}</td>
                <td>{canEdit && r.status === "issued" ? (
                  <form action={linkInvoiceAction} className="row"><Hidden name="id" value={r.id} /><Contracts value={r.order_id} /><button className="small">Gắn</button></form>
                ) : (r.contract_no ?? "—")}</td>
                <td>{(u.role === "ceo" || u.role === "admin") && r.status === "issued" && (
                  <form action={cancelInvoiceAction}><Hidden name="id" value={r.id} /><button className="small ghost">Hủy</button></form>)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
