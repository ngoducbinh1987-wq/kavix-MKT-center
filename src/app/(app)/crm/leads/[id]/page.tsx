import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { leadStageAction, leadNoteAction, confirmOrderAction } from "@/app/actions/domain";
import { STAGE_LABEL } from "@/core/leads";
import { Flash, PageHead, BackLink, Hidden, When } from "@/components/ui";
import { fmtVnd } from "@/lib/util";
import { findSharedCustomer } from "@/core/customers";
import { SharedCustomerBox } from "@/components/SharedCustomer";
import { SalesChat, type ChatConv, type ChatMsg, type ChatFile } from "@/components/SalesChat";
import { ZaloConvPanel } from "@/components/ZaloConvPanel";
import { convsForLead, quotesForLead, leadOptions, quoteLabel } from "@/v41/zalo/view";
import { uploadQuotePdf } from "@/app/actions/zalo";

type P = Promise<{ id: string }>;
type SP = Promise<Record<string, string | string[] | undefined>>;
const NEXT: Record<string, string[]> = {
  new: ["qualifying", "qualified", "lost", "opted_out"], qualifying: ["qualified", "lost", "opted_out"], qualified: ["quoted", "lost", "opted_out"],
  assigned: ["qualifying", "qualified", "quoted", "lost", "opted_out"], quoted: ["won", "lost", "opted_out"], won: [], lost: ["qualifying"], opted_out: [],
};

export default async function LeadPage({ params, searchParams }: { params: P; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await db(u, async (c) => {
    const l = (await c.query("select l.*, u.full_name owner_name, co.legal_name company from kmc.leads l left join kmc.users u on u.id = l.sales_owner left join kmc.companies co on co.id = l.company_id where l.id = $1", [id])).rows[0];
    if (!l) return null;
    const ev = (await c.query("select * from kmc.lead_events where lead_id = $1 order by created_at desc", [id])).rows;
    const orders = (await c.query("select * from kmc.orders where lead_id = $1 order by created_at desc", [id])).rows;
    const shared = await findSharedCustomer(c, { phone: l.contact_phone });
    // Hội thoại Sales gắn lead này (Messenger, Zalo của từng Sales — mỗi cuộc chat giữ riêng) + báo giá + cơ hội cùng khách.
    const convs = await convsForLead(c, { userId: u.userId, role: u.role, orgId: u.orgId }, id);
    const quotes = await quotesForLead(c, id);
    const leads = await leadOptions(c, id);
    return { l, ev, orders, shared, convs, quotes, leads };
  });
  if (!d) notFound();
  const { l } = d;
  const mineOrBoss = u.role === "ceo" || l.sales_owner === u.userId;
  const canMove = can(u.role, "lead.stage") && mineOrBoss;

  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/crm/leads">Lead</BackLink>
      <PageHead title={l.company ?? l.contact_name ?? "Lead"} sub={<>{STAGE_LABEL[l.stage]} · nguồn {l.source} · tạo <When d={l.created_at} /></>} />
      {l.stage === "opted_out" && <div className="banner bad">Khách đã từ chối liên hệ — hệ thống chặn mọi tin gửi đi.</div>}
      <div className="grid two">
        <section className="card">
          <h2>Thông tin</h2>
          <dl className="kv">
            <dt>Người liên hệ</dt><dd>{l.contact_name ?? "—"}</dd>
            <dt>Điện thoại</dt><dd>{l.contact_phone ?? "—"}</dd>
            <dt>Email</dt><dd>{l.contact_email ?? "—"}</dd>
            <dt>Tỉnh</dt><dd>{l.province ?? "—"}</dd>
            <dt>Nhu cầu</dt><dd>{l.need ?? "—"}</dd>
            <dt>Sản phẩm</dt><dd>{l.product_interest ?? "—"}</dd>
            <dt>Đồng ý liên hệ</dt><dd>{l.consent_state === "given" ? "Có" : l.consent_state === "withdrawn" ? "Đã rút" : "Chưa rõ"}</dd>
            <dt>Phụ trách</dt><dd>{l.owner_name ?? "Chưa giao"}{l.owner_reason && <div className="muted">{l.owner_reason}</div>}</dd>
            <dt>SLA liên hệ đầu</dt><dd><When d={l.sla_due_at} /></dd>
            <dt>Việc tiếp theo</dt><dd>{l.next_action ?? "—"} {l.next_action_at && <When d={l.next_action_at} />}</dd>
            {Object.keys(l.utm ?? {}).length > 0 && (<><dt>UTM</dt><dd className="mono">{JSON.stringify(l.utm)}</dd></>)}
          </dl>
          <SharedCustomerBox s={d.shared} />
          {l.company_id && <p style={{ marginTop: 8 }}><Link href={`/crm/companies/${l.company_id}`}>Hồ sơ doanh nghiệp →</Link></p>}
          <p className="muted" style={{ marginTop: 8 }}>Hệ thống không tự báo giá, không tự cam kết giao hàng. Sales trả lời khách theo bảng giá được duyệt.</p>
        </section>
        <section className="card">
          <h2>Cập nhật</h2>
          {canMove && NEXT[l.stage].length > 0 && (
            <form action={leadStageAction} className="stack">
              <Hidden name="id" value={id} />
              <select name="to" aria-label="Chuyển giai đoạn">{NEXT[l.stage].map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select>
              <input type="text" name="note" placeholder="Ghi chú (bắt buộc khi Thua/Từ chối)" />
              <button className="primary full">Chuyển giai đoạn</button>
            </form>
          )}
          {!canMove && <p className="muted">Chỉ Sales được giao (hoặc CEO) cập nhật lead này.</p>}
          {canMove && (
            <form action={leadNoteAction} className="stack" style={{ marginTop: 12 }}>
              <Hidden name="id" value={id} />
              <input type="text" name="next_action" placeholder="Việc tiếp theo (VD: gửi catalogue F120)" />
              <input type="datetime-local" name="next_action_at" aria-label="Thời hạn" />
              <textarea name="note" placeholder="Ghi chú cuộc gọi/gặp" />
              <button className="full">Lưu ghi chú</button>
            </form>
          )}
          {canMove && can(u.role, "order.confirm") && ["quoted", "won", "qualified"].includes(l.stage) && (
            <details style={{ marginTop: 12 }}><summary>Xác nhận đơn hàng</summary>
              <form action={confirmOrderAction} className="stack">
                <Hidden name="lead_id" value={id} />
                <input type="text" name="order_ref" placeholder="Số đơn hàng / hợp đồng" required />
                <input type="text" name="revenue" inputMode="numeric" placeholder="Doanh thu thực tế (đ)" required />
                <input type="text" name="gross_profit" inputMode="numeric" placeholder="Lợi nhuận gộp (đ) — nếu kế toán đã xác nhận" />
                <button className="primary full">Xác nhận đơn</button>
              </form>
            </details>
          )}
          {d.orders.length > 0 && <ul className="list" style={{ marginTop: 8 }}>{d.orders.map((o) => <li key={o.id}>Đơn {o.order_ref}: {fmtVnd(o.actual_revenue)} {o.is_first_order && <span className="chip ok">Đơn đầu</span>}</li>)}</ul>}
        </section>
      </div>
      {d.quotes.length > 0 && (
        <section className="card">
          <h2>Báo giá</h2>
          <ul className="list">{d.quotes.map((q) => (
            <li key={q.id}><b>{q.quote_ref}</b> · {quoteLabel(q)} · {fmtVnd(q.amount_vnd)}{q.valid_until && <> · hạn {String(q.valid_until instanceof Date ? q.valid_until.toISOString().slice(0, 10) : q.valid_until)}</>}
              {" "}· PDF bản duyệt: {q.pdfs > 0 ? `${q.pdfs} tệp` : "chưa có"}
              {["approved", "sent", "accepted"].includes(q.status) && can(u.role, "approval.decide.price_commit") && (
                <form action={uploadQuotePdf} style={{ display: "inline-flex", gap: 6, marginLeft: 6 }}>
                  <Hidden name="quote_id" value={q.id} /><Hidden name="back" value={`/crm/leads/${id}`} />
                  <input type="file" name="pdf" accept="application/pdf" required aria-label="PDF báo giá đã duyệt" />
                  <button className="small ghost">Lưu PDF bản đã duyệt</button>
                </form>)}
            </li>))}</ul>
          <p className="muted">PDF Sales gửi qua Zalo được đối chiếu bằng dấu vân tay với PDF bản đã duyệt. Chỉ trùng tên tệp → &quot;Chưa xác minh phiên bản&quot;.</p>
        </section>)}
      {d.convs.map(({ conv, msgs, files }) => (
        <section className="card" key={conv.id}>
          <h2>Chat với khách · {conv.channel === "messenger" ? "Messenger" : conv.channel === "zalo" ? `Zalo · ${conv.owner_name ?? "Sales"}` : conv.channel}</h2>
          <ZaloConvPanel conv={conv} back={`/crm/leads/${id}`} canEdit={u.role === "ceo" || u.role === "admin" || conv.owner_user_id === u.userId} leads={d.leads} currentLead={id} />
          <SalesChat conv={conv as ChatConv} msgs={msgs as ChatMsg[]} files={files as ChatFile[]} back={`/crm/leads/${id}`} canSend={u.role === "ceo" || (u.role === "sales" && mineOrBoss)} />
        </section>))}
      <section className="card">
        <h2>Lịch sử</h2>
        <ul className="list">{d.ev.map((e) => (
          <li key={e.id}><b>{e.event_type}</b>{e.to_stage ? ` → ${STAGE_LABEL[e.to_stage] ?? e.to_stage}` : ""} <When d={e.created_at} /> <span className="muted">· {String(e.actor).startsWith("user:") ? "người dùng" : e.actor}</span>{e.note && <div style={{ wordBreak: "break-word" }}>{e.note}</div>}</li>
        ))}</ul>
      </section>
    </>
  );
}
