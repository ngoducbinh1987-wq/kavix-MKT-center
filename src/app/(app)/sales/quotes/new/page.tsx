/* Lập báo giá theo mẫu chung KAVIX, hoặc ghi nhận báo giá Sales đã lập và gửi ngoài KMC (?ext=1). */
import { notFound } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Hidden, BackLink, Empty } from "@/components/ui";
import { QuoteLines } from "@/components/sales/QuoteForm";
import { catalog, quoteSettings, CHANNEL_VI } from "@/v41/sales_quotes";
import { leadBrief } from "@/v41/sales_quotes_view";
import { createQuoteAction, externalQuoteAction } from "@/app/actions/quotes";
import { ictDate } from "@/lib/util";

export default async function NewQuotePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  if (!sp.lead || !/^[0-9a-f-]{36}$/.test(sp.lead)) notFound();
  const ext = sp.ext === "1";
  const d = await db(u, async (c) => ({ lead: await leadBrief(c, { userId: u.userId, role: u.role, orgId: u.orgId }, sp.lead!), cat: await catalog(c), st: await quoteSettings(c) }));
  if (!d.lead) notFound();
  const l = d.lead;
  const today = ictDate();
  const who = [l.contact_name, l.company, l.contact_phone].filter(Boolean).join(" · ") || "Khách chưa có tên";
  return (
    <>
      <BackLink href={`/crm/leads/${l.id}`}>Về hồ sơ khách</BackLink>
      <PageHead title={ext ? "Ghi nhận báo giá đã gửi ngoài KMC" : "Lập báo giá"} sub={who} />
      <Flash sp={sp} />
      {!d.cat.length ? <Empty>Chưa có giá niêm yết nào đang hiệu lực. Bảng giá cần được duyệt ở mục Bảng giá trước.</Empty> : ext ? (
        <section className="card">
          <p className="muted">Dùng khi Sales đã tự lập báo giá (Excel, Word…) và gửi khách qua Zalo, Messenger, email. Nhập dòng hàng nếu có để KMC kiểm mức giảm; nếu không, nhập tổng giá trị.</p>
          <form action={externalQuoteAction} className="stack">
            <Hidden name="lead" value={l.id} /><Hidden name="back" value={`/sales/quotes/new?lead=${l.id}&ext=1`} />
            <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
              <div className="field"><label htmlFor="sent_at">Ngày gửi khách</label><input type="date" id="sent_at" name="sent_at" defaultValue={today} max={today} required /></div>
              <div className="field"><label htmlFor="channel">Gửi qua</label><select id="channel" name="channel" defaultValue="zalo">{Object.entries(CHANNEL_VI).filter(([k]) => k !== "kmc").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
              <div className="field"><label htmlFor="external_ref">Số báo giá của Sales (nếu có)</label><input type="text" id="external_ref" name="external_ref" maxLength={60} /></div>
              <div className="field"><label htmlFor="amount">Tổng giá trị chưa VAT (VNĐ)</label><input type="text" id="amount" name="amount" inputMode="numeric" placeholder="Bỏ trống nếu nhập dòng hàng" /></div>
              <div className="field"><label htmlFor="valid_until">Hiệu lực đến</label><input type="date" id="valid_until" name="valid_until" /></div>
              <div className="field"><label htmlFor="distributor">Nhà phân phối ra hàng</label><input type="text" id="distributor" name="distributor" maxLength={200} /></div>
            </div>
            <QuoteLines catalog={d.cat} limit={d.st.max_sales_discount_pct} external />
            <div className="field"><label htmlFor="note">Ghi chú</label><input type="text" id="note" name="note" maxLength={500} /></div>
            <div className="row"><button className="primary">Ghi nhận báo giá</button></div>
          </form>
        </section>
      ) : (
        <section className="card">
          <form action={createQuoteAction} className="stack">
            <Hidden name="lead" value={l.id} />{l.conv_id && <Hidden name="conv" value={l.conv_id} />}
            <QuoteLines catalog={d.cat} limit={d.st.max_sales_discount_pct} />
            <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
              <div className="field"><label htmlFor="valid_until">Hiệu lực đến</label><input type="date" id="valid_until" name="valid_until" min={today} placeholder={`Mặc định ${d.st.valid_days} ngày`} /></div>
              <div className="field"><label htmlFor="distributor">Nhà phân phối ra hàng</label><input type="text" id="distributor" name="distributor" maxLength={200} /></div>
              <div className="field"><label htmlFor="shipping">Giao hàng</label><input type="text" id="shipping" name="shipping" maxLength={300} placeholder="Ví dụ: giao tại kho nhà phân phối" /></div>
            </div>
            <div className="field"><label htmlFor="note">Ghi chú in trên báo giá</label><input type="text" id="note" name="note" maxLength={500} /></div>
            <p className="muted">Thanh toán in theo cài đặt chung: 100% trước khi giao hàng. Hiệu lực để trống = {d.st.valid_days} ngày.</p>
            <div className="row"><button className="primary">Lập báo giá</button></div>
          </form>
        </section>
      )}
    </>
  );
}
