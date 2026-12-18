/* Báo giá & doanh thu (CEO 18/12/2026): doanh số báo giá (đã gửi) → doanh số ký hợp đồng → doanh thu theo ngày hóa đơn MISA.
   Mọi báo giá Sales gửi khách đều phải có ở đây, kể cả báo giá lập ngoài KMC gửi qua Zalo/Messenger (nút "Ghi nhận báo giá đã gửi"). */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Empty, Hidden } from "@/components/ui";
import { QuoteTabs, QUOTE_CHIP } from "@/components/sales/QuoteTabs";
import { salesMoneyKpis, quoteSettings, STATUS_VI, CHANNEL_VI } from "@/v41/sales_quotes";
import { listQuotes, findLeads } from "@/v41/sales_quotes_view";
import { DEFAULT_TERMS } from "@/v41/quote_pdf";
import { saveQuoteSettingsAction } from "@/app/actions/quotes";
import { ictDate } from "@/lib/util";

const vnd = (v: number) => Math.round(v).toLocaleString("vi-VN");
const d10 = (d: Date | string | null) => (d ? new Date(d).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—");

export default async function QuotesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  const v = { userId: u.userId, role: u.role, orgId: u.orgId };
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : ictDate().slice(0, 7);
  const tab = sp.tab === "settings" && u.role === "ceo" ? "settings" : "quotes";
  const d = await db(u, async (c) => ({
    k: await salesMoneyKpis(c, month),
    rows: await listQuotes(c, v, { status: sp.st, q: sp.q }),
    leads: sp.lead_q ? await findLeads(c, v, sp.lead_q) : [],
    st: await quoteSettings(c),
  }));
  const co = d.st.company as Record<string, string | string[] | undefined>;
  const [y, m] = month.split("-").map(Number);
  const prev = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}`, next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}`;
  return (
    <>
      <PageHead title="Báo giá & doanh thu" sub={`Một mẫu báo giá chung KAVIX. Sales giảm tối đa ${d.st.max_sales_discount_pct}% so với giá niêm yết; quá ngưỡng cần CEO hoặc anh Giang duyệt.`} />
      <QuoteTabs active={tab} ceo={u.role === "ceo"} />
      <Flash sp={sp} />

      {tab === "settings" ? (
        <section className="card">
          <h2>Thông tin in trên báo giá</h2>
          <p className="muted">Chỉ CEO sửa. Ô để trống thì báo giá không in dòng đó (không tự điền).</p>
          <form action={saveQuoteSettingsAction} className="stack">
            <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
              {([["name", "Tên công ty (pháp nhân)"], ["address", "Địa chỉ"], ["tax_code", "Mã số thuế"], ["hotline", "Hotline"], ["email", "Email"], ["website", "Website"], ["bank", "Tài khoản ngân hàng"]] as const).map(([k, l]) => (
                <div className="field" key={k}><label>{l}</label><input type="text" name={k} defaultValue={String(co[k] ?? "")} maxLength={400} /></div>
              ))}
              <div className="field"><label>Ngưỡng giảm Sales tự chốt (%)</label><input type="text" name="max_pct" inputMode="decimal" defaultValue={String(d.st.max_sales_discount_pct)} required /></div>
              <div className="field"><label>Hiệu lực báo giá mặc định (ngày)</label><input type="text" name="valid_days" inputMode="numeric" defaultValue={String(d.st.valid_days)} required /></div>
            </div>
            <div className="field"><label>Câu mở đầu</label><input type="text" name="intro" defaultValue={String(co.intro ?? "")} placeholder="Cảm ơn sự quan tâm của Quý đơn vị đến sản phẩm KAVIX. Chúng tôi trân trọng gửi Quý đơn vị báo giá như sau:" maxLength={400} /></div>
            <div className="field"><label>Điều kiện thương mại (mỗi dòng một điều)</label>
              <textarea name="terms" rows={7} defaultValue={(Array.isArray(co.terms) && co.terms.length ? co.terms : DEFAULT_TERMS).join("\n")} /></div>
            <div className="row"><button className="primary">Lưu cài đặt</button></div>
          </form>
        </section>
      ) : (<>
      <section className="card">
        <div className="row between"><h2>Tháng {m}/{y}</h2>
          <div className="row"><Link className="btn small" href={`/sales/quotes?m=${prev}`}>← Tháng trước</Link><Link className="btn small" href={`/sales/quotes?m=${next}`}>Tháng sau →</Link></div></div>
        <div className="kpis">
          <div className="kpi-card"><div className="label">Doanh số báo giá (đã gửi)</div><div className="value">{vnd(d.k.quotes_v)}</div><div className="src">{d.k.quotes_n} báo giá, theo ngày gửi</div></div>
          <div className="kpi-card"><div className="label">Doanh số ký hợp đồng</div><div className="value">{vnd(d.k.contracts_v)}</div><div className="src">{d.k.contracts_n} hợp đồng, theo ngày ký</div></div>
          <div className="kpi-card"><div className="label">Doanh thu (hóa đơn MISA)</div><div className="value">{vnd(d.k.revenue_v)}</div><div className="src">{d.k.invoices_n} hóa đơn, chưa VAT, theo ngày hóa đơn{d.k.invoices_unlinked ? ` · ${d.k.invoices_unlinked} chưa gắn hợp đồng` : ""}</div></div>
          <div className="kpi-card"><div className="label">Chờ CEO/anh Giang duyệt</div><div className="value">{d.k.pending_n}</div><div className="src">báo giá giảm quá {d.st.max_sales_discount_pct}%</div></div>
        </div>
      </section>

      <section className="card">
        <h2>Lập báo giá mới hoặc ghi nhận báo giá đã gửi ngoài KMC</h2>
        <form className="row" method="get">
          <input type="text" name="lead_q" defaultValue={sp.lead_q ?? ""} placeholder="Tìm khách: tên, số điện thoại, công ty" minLength={2} style={{ flex: 1, minWidth: 200 }} aria-label="Tìm khách" />
          <button>Tìm khách</button>
        </form>
        {sp.lead_q && (!d.leads.length ? <Empty>Không thấy khách phù hợp. Tạo khách ở trang Khách hàng (CRM) trước.</Empty> : (
          <div className="table-wrap" style={{ marginTop: 8 }}><table>
            <thead><tr><th>Khách</th><th>Công ty</th><th>SĐT</th><th>Phụ trách</th><th /></tr></thead>
            <tbody>{d.leads.map((l) => (
              <tr key={l.id}><td>{l.contact_name ?? "—"}</td><td>{l.company ?? "—"}</td><td>{l.contact_phone ?? "—"}</td><td>{l.owner ?? "Chưa có"}</td>
                <td className="row"><Link className="btn small primary" href={`/sales/quotes/new?lead=${l.id}`}>Lập báo giá</Link>
                  <Link className="btn small" href={`/sales/quotes/new?lead=${l.id}&ext=1`}>Ghi nhận báo giá ngoài</Link></td></tr>
            ))}</tbody>
          </table></div>
        ))}
      </section>

      <section className="card">
        <div className="row between"><h2>Báo giá ({d.rows.length})</h2>
          <form className="row" method="get">
            <Hidden name="m" value={month} />
            <select name="st" defaultValue={sp.st ?? ""} aria-label="Trạng thái" style={{ width: 180 }}><option value="">Mọi trạng thái</option>
              {Object.entries(STATUS_VI).filter(([k]) => k !== "superseded").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <input type="text" name="q" defaultValue={sp.q ?? ""} placeholder="Số báo giá, khách, công ty" aria-label="Tìm báo giá" style={{ width: 220 }} />
            <button className="small">Lọc</button>
          </form></div>
        {!d.rows.length ? <Empty>Chưa có báo giá nào.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Số báo giá</th><th>Khách</th><th>Trạng thái</th><th className="num">Giá trị (chưa VAT)</th><th className="num">Giảm tối đa</th><th>Nguồn</th><th>Ngày</th><th>Người lập</th><th>Hợp đồng</th></tr></thead>
            <tbody>{d.rows.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/sales/quotes/${r.id}`}><b>{r.quote_ref}</b></Link>{r.external_ref ? <div className="muted">{r.external_ref}</div> : null}</td>
                <td>{r.contact_name ?? "—"}{r.company ? <div className="muted">{r.company}</div> : null}</td>
                <td><span className={`chip ${QUOTE_CHIP[r.status] ?? ""}`}>{STATUS_VI[r.status] ?? r.status}</span></td>
                <td className="num">{vnd(r.amount)}</td>
                <td className="num">{r.max_disc == null ? "N/A" : <span className={r.max_disc > d.st.max_sales_discount_pct ? "chip bad" : ""}>{r.max_disc.toLocaleString("vi-VN")}%</span>}</td>
                <td>{r.computed_by === "external" ? `Ngoài KMC${r.sent_channel ? ` · ${CHANNEL_VI[r.sent_channel] ?? r.sent_channel}` : ""}` : r.computed_by === "sales_form" ? `Form KAVIX${r.sent_channel ? ` · ${CHANNEL_VI[r.sent_channel] ?? r.sent_channel}` : ""}` : "AI/khác"}</td>
                <td>{d10(r.sent_at ?? r.created_at)}</td>
                <td>{r.creator ?? "—"}</td>
                <td>{r.contract_no ? <>{r.contract_no}<div className="muted">{vnd(r.contract_value ?? 0)}</div></> : "—"}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      </>)}
    </>
  );
}
