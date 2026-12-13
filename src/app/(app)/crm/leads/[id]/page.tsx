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
import { SalesChat, type ChatConv, type ChatMsg } from "@/components/SalesChat";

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
    // Hội thoại Sales (Messenger…) gắn lead này — khung chat trực tiếp với khách
    const conv = (await c.query("select id, channel, mode, opted_out, last_inbound_at, display_name from kmc.sales_conversations where lead_id = $1 order by coalesce(last_inbound_at, created_at) desc limit 1", [id])).rows[0] as ChatConv | undefined;
    const msgs = conv ? (await c.query(
      "select id, direction, author_kind, author_ref, body, status, platform_at, block_reason, original_body from kmc.sales_messages where conversation_id = $1 order by platform_at, created_at limit 300", [conv.id])).rows as ChatMsg[] : [];
    return { l, ev, orders, shared, conv, msgs };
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
      {d.conv && (
        <section className="card">
          <h2>Chat với khách · {d.conv.channel === "messenger" ? "Messenger" : d.conv.channel}</h2>
          <SalesChat conv={d.conv} msgs={d.msgs} back={`/crm/leads/${id}`} canSend={u.role === "ceo" || (u.role === "sales" && mineOrBoss)} />
        </section>)}
      <section className="card">
        <h2>Lịch sử</h2>
        <ul className="list">{d.ev.map((e) => (
          <li key={e.id}><b>{e.event_type}</b>{e.to_stage ? ` → ${STAGE_LABEL[e.to_stage] ?? e.to_stage}` : ""} <When d={e.created_at} /> <span className="muted">· {String(e.actor).startsWith("user:") ? "người dùng" : e.actor}</span>{e.note && <div style={{ wordBreak: "break-word" }}>{e.note}</div>}</li>
        ))}</ul>
      </section>
    </>
  );
}
