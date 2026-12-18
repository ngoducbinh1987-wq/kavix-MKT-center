/* Chi tiết báo giá: duyệt (quản lý cấp cao), tải PDF, ghi đã gửi, khách đồng ý → hợp đồng, khách từ chối → lý do. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Hidden, BackLink, Empty } from "@/components/ui";
import { QUOTE_CHIP } from "@/components/sales/QuoteTabs";
import { STATUS_VI, CHANNEL_VI, quoteSettings, isSenior, type QuoteItem } from "@/v41/sales_quotes";
import { quoteDetail, canSeeQuote } from "@/v41/sales_quotes_view";
import { approveQuoteDecision, rejectQuoteDecision, markSentAction, outcomeAction } from "@/app/actions/quotes";
import { ictDate } from "@/lib/util";

const vnd = (v: number) => Math.round(v).toLocaleString("vi-VN");
const dvn = (s: string | null) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "—");

export default async function QuoteDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params; const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const u = await requirePage("crm.read");
  const d = await db(u, async (c) => {
    const x = await quoteDetail(c, id);
    if (!x || !(await canSeeQuote(c, { userId: u.userId, role: u.role, orgId: u.orgId }, x.q))) return null;
    return { ...x, st: await quoteSettings(c), senior: await isSenior(c, u.userId) };
  });
  if (!d) notFound();
  const q = d.q;
  const items = (q.items ?? []) as QuoteItem[];
  const isForm = q.computed_by === "sales_form";
  const canAct = ["ceo", "admin", "sales"].includes(u.role);
  const over = q.max_disc != null && q.max_disc > d.st.max_sales_discount_pct;
  return (
    <>
      <BackLink href="/sales/quotes">Báo giá & doanh thu</BackLink>
      <PageHead title={`Báo giá ${q.quote_ref}`} sub={<>{[q.contact_name, q.company].filter(Boolean).join(" · ")} · <Link href={`/crm/leads/${q.lead_id}`}>hồ sơ khách</Link></>}>
        <span className={`chip ${QUOTE_CHIP[q.status] ?? ""}`}>{STATUS_VI[q.status] ?? q.status}</span>
      </PageHead>
      <Flash sp={sp} />

      <section className="card">
        <div className="kpis">
          <div className="kpi-card"><div className="label">Giá trị (chưa VAT)</div><div className="value">{vnd(q.amount)}</div></div>
          <div className="kpi-card"><div className="label">Giảm tối đa so với niêm yết</div><div className={`value${q.max_disc == null ? " na" : ""}`}>{q.max_disc == null ? "N/A" : `${q.max_disc.toLocaleString("vi-VN")}%`}</div>
            <div className="src">Ngưỡng Sales: {d.st.max_sales_discount_pct}%{over ? " · vượt ngưỡng" : ""}</div></div>
          <div className="kpi-card"><div className="label">Hiệu lực đến</div><div className="value" style={{ fontSize: 18 }}>{dvn(q.valid_txt)}</div></div>
          <div className="kpi-card"><div className="label">Nguồn</div><div className="value" style={{ fontSize: 18 }}>{isForm ? "Form KAVIX" : q.computed_by === "external" ? "Lập ngoài KMC" : "AI/khác"}</div>
            <div className="src">{q.creator ?? "—"}{q.sent_channel ? ` · gửi qua ${CHANNEL_VI[q.sent_channel] ?? q.sent_channel}` : ""}{q.external_ref ? ` · ${q.external_ref}` : ""}</div></div>
        </div>
        {q.distributor && <p>Nhà phân phối ra hàng: <b>{q.distributor}</b></p>}
        {q.feedback && <p className="chip warn">{q.feedback}</p>}
        {!items.length ? <Empty>Báo giá này chỉ ghi tổng giá trị, không có dòng hàng.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Mã hàng</th><th className="num">Số lượng</th><th className="num">Giá niêm yết</th><th className="num">Đơn giá</th><th className="num">Giảm</th><th className="num">Thành tiền</th></tr></thead>
            <tbody>{items.map((i, k) => (
              <tr key={k}><td><b>{i.sku}</b>{i.name ? <div className="muted">{i.name}</div> : null}</td><td className="num">{i.qty.toLocaleString("vi-VN")} {i.unit}</td>
                <td className="num">{vnd(i.list_price)}</td><td className="num">{vnd(i.unit_price)}</td>
                <td className="num">{i.discount_pct > 0 ? <span className={i.discount_pct > d.st.max_sales_discount_pct ? "chip bad" : ""}>−{i.discount_pct.toLocaleString("vi-VN")}%</span> : i.discount_pct < 0 ? `+${(-i.discount_pct).toLocaleString("vi-VN")}%` : "0%"}</td>
                <td className="num">{vnd(i.amount)}</td></tr>
            ))}</tbody>
          </table></div>
        )}
        {q.approver && q.ap_status !== "pending" && <p className="muted">Chốt bởi {q.approver}{q.decision_note ? `: ${q.decision_note}` : ""}</p>}
      </section>

      {q.status === "pending_approval" && (
        <section className="card">
          <h2>Chờ quản lý cấp cao duyệt</h2>
          <p>Báo giá giảm {q.max_disc?.toLocaleString("vi-VN")}%, vượt ngưỡng {d.st.max_sales_discount_pct}% của Sales. CEO hoặc anh Giang duyệt; người lập không tự duyệt được.</p>
          {d.senior && q.created_by !== `user:${u.userId}` ? (
            <form action={approveQuoteDecision} className="stack">
              <Hidden name="id" value={q.id} />
              <div className="field"><label htmlFor="note">Ghi chú (bắt buộc khi không duyệt)</label><input type="text" id="note" name="note" maxLength={500} /></div>
              <div className="row"><button className="primary">Duyệt giá này</button><button formAction={rejectQuoteDecision}>Không duyệt, trả Sales sửa</button></div>
            </form>
          ) : <p className="muted">Đã gửi thông báo cho CEO và anh Giang.</p>}
        </section>
      )}

      {isForm && ["approved", "sent", "accepted"].includes(q.status) && canAct && (
        <section className="card">
          <h2>PDF báo giá</h2>
          <p className="muted">Tải PDF theo mẫu KAVIX rồi gửi khách qua Zalo, email hoặc Messenger. KMC nhận ra tệp này khi Sales gửi qua Zalo.{q.pdfs ? ` Đã tải ${q.pdfs} lần.` : ""}</p>
          <div className="row"><a className="btn primary" href={`/api/sales/quotes/${q.id}/pdf`}>Tải PDF báo giá</a></div>
        </section>
      )}

      {q.status === "approved" && canAct && (
        <section className="card">
          <h2>Đã gửi khách?</h2>
          <form action={markSentAction} className="row">
            <Hidden name="id" value={q.id} />
            <select name="channel" defaultValue="zalo" aria-label="Kênh gửi">{Object.entries(CHANNEL_VI).filter(([k]) => k !== "kmc").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <button className="primary">Ghi nhận đã gửi</button>
          </form>
        </section>
      )}

      {["sent", "approved", "expired"].includes(q.status) && canAct && (
        <section className="card">
          <h2>Kết quả báo giá</h2>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
            <form action={outcomeAction} className="stack">
              <Hidden name="id" value={q.id} /><Hidden name="outcome" value="accepted" />
              <h3>Khách đồng ý, ký hợp đồng</h3>
              <div className="field"><label htmlFor="contract_no">Số hợp đồng / đơn hàng</label><input type="text" id="contract_no" name="contract_no" maxLength={60} required /></div>
              <div className="field"><label htmlFor="signed_at">Ngày ký</label><input type="date" id="signed_at" name="signed_at" defaultValue={ictDate()} max={ictDate()} required /></div>
              <div className="field"><label htmlFor="value">Giá trị hợp đồng chưa VAT (VNĐ)</label><input type="text" id="value" name="value" inputMode="numeric" defaultValue={String(Math.round(q.amount))} required /></div>
              <div className="field"><label htmlFor="cdist">Nhà phân phối ra hàng</label><input type="text" id="cdist" name="distributor" defaultValue={q.distributor ?? ""} maxLength={200} /></div>
              <div className="field"><label htmlFor="cnote">Ghi chú</label><input type="text" id="cnote" name="note" maxLength={500} /></div>
              <button className="primary">Ghi hợp đồng</button>
            </form>
            <form action={outcomeAction} className="stack">
              <Hidden name="id" value={q.id} /><Hidden name="outcome" value="rejected" />
              <h3>Khách từ chối</h3>
              <div className="field"><label htmlFor="reason">Lý do</label><textarea id="reason" name="reason" maxLength={500} required placeholder="Ví dụ: giá cao hơn đối thủ, dự án hoãn…" /></div>
              <button>Ghi khách từ chối</button>
            </form>
          </div>
        </section>
      )}

      {d.orders.length > 0 && (
        <section className="card">
          <h2>Hợp đồng</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>Số HĐ</th><th>Ngày ký</th><th className="num">Giá trị</th><th>Nhà phân phối</th><th className="num">Doanh thu (hóa đơn)</th></tr></thead>
            <tbody>{d.orders.map((o) => (
              <tr key={o.id}><td><b>{o.contract_no}</b></td><td>{dvn(o.signed_at)}</td><td className="num">{vnd(o.contract_value ?? 0)}</td><td>{o.distributor ?? "—"}</td>
                <td className="num">{o.invoices ? `${vnd(o.revenue ?? 0)} (${o.invoices} HĐ)` : <Link href="/sales/invoices">Chưa có hóa đơn</Link>}</td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}
    </>
  );
}
