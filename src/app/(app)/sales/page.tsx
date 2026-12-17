/* KMC 4.1 — Bán hàng: việc cần xử lý trước (tin chờ duyệt, báo giá chờ duyệt, khách cần chăm sóc), số liệu Sales, chi tiết hội thoại.
   Một trang, không thêm menu con. */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { PageHead, Empty, When, Flash, Hidden } from "@/components/ui";
import { fmtVnd } from "@/lib/util";
import { salesBoard } from "@/v41/dashboard";
import { SLOT_VI, SLOTS, type Profile } from "@/v41/profile";
import { SalesChat, type ChatConv, type ChatMsg, type ChatFile } from "@/components/SalesChat";
import { ZaloConvPanel } from "@/components/ZaloConvPanel";
import { zaloManagerBoard, convDetail, leadOptions } from "@/v41/zalo/view";
import { canViewAllZalo, zaloVisibleSql, leadsByConvPhone } from "@/v41/zalo/access";
import { createZaloLead, setZaloLead } from "@/app/actions/zalo";
import { approveSalesMessage, rejectSalesMessage, setSalesMode, setPilotSend, sendHumanReply, approveSalesQuote, setSalesDrafting } from "@/app/actions/sales";

const MODE: Record<string, string> = { supervised: "AI soạn, CEO duyệt", auto: "AI tự trả lời", human: "Sales tiếp quản", paused: "Tạm dừng" };
const STAGE: Record<string, string> = { new: "Mới", consulting: "Đang tư vấn", need_defined: "Đã rõ nhu cầu", quote_requested: "Cần báo giá", quoted: "Đã báo giá",
  negotiating: "Đàm phán", won: "Thắng", lost: "Mất", dormant: "Tạm ngủ" };
const ROUTE: Record<string, string> = { unchecked: "Chưa đối chiếu", policy: "Theo chính sách", sales_decides: "Heizka — Sales quyết giá", verify_first: "Cần xác minh trước báo giá" };
const LY_DO: Record<string, string> = { can_sales_nhan: "Cần Sales nhận", gia_do_sales: "Giá do Sales quyết", theo_doi_bao_gia: "Theo dõi báo giá", sap_lay_hang: "Sắp lấy hàng",
  nguy_co_mat: "Nguy cơ mất", thieu_thong_tin: "Thiếu thông tin", den_han: "Đến hạn" };
const na = (v: number | null, f: (n: number) => string = String) => (v === null ? "chưa xác định" : f(v));

export default async function SalesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  const d = await db(u, async (c) => {
    const board = await salesBoard(c);
    const drafts = (await c.query(
      `select m.id, m.body, m.status, m.ai_meta, m.block_reason, m.created_at, c.id conv_id, c.display_name, c.channel, c.pilot_send,
              (select body from kmc.sales_messages i where i.id = m.based_on_msg_id) cau_khach
         from kmc.sales_messages m join kmc.sales_conversations c on c.id = m.conversation_id
        where m.direction = 'out' and (m.status in ('pending_approval','blocked') or (m.status = 'approved' and m.block_reason is not null and m.created_at > now() - interval '2 days'))
        order by m.created_at limit 20`)).rows;
    const quotes = (await c.query(
      `select q.id, q.quote_ref, q.amount_vnd, q.items, q.valid_until, q.required_role, q.computed_by, q.conversation_id, c.display_name
         from kmc.quotes q left join kmc.sales_conversations c on c.id = q.conversation_id where q.status = 'pending_approval' order by q.created_at limit 10`)).rows;
    const fu = (await c.query("select * from kmc.v41_sales_followups where ly_do is not null order by next_action_at nulls last limit 20")).rows;
    const viewer = { userId: u.userId, role: u.role, orgId: u.orgId };
    const mgr = canViewAllZalo(viewer);
    // Zalo cá nhân: chỉ CEO thấy chat của mọi nick; người khác (kể cả trưởng phòng) chỉ thấy nick của mình.
    const recent = (await c.query(
      `select c.id, c.display_name, c.stage, c.mode, c.channel, c.last_inbound_at from kmc.sales_conversations c where $1 or ${zaloVisibleSql("c", "$2")}
        order by coalesce(c.last_inbound_at, c.created_at) desc limit 15`, [mgr, u.userId])).rows;
    const conv = sp.c && /^[0-9a-f-]{36}$/.test(sp.c) ? (await c.query(
      `select c.*, u2.full_name owner_name, za.phone zalo_phone, za.status zalo_status from kmc.sales_conversations c left join kmc.users u2 on u2.id = c.owner_user_id
         left join kmc.zalo_accounts za on za.id = c.zalo_account_id where c.id = $1 and ($2 or ${zaloVisibleSql("c", "$3")})`, [sp.c, mgr, u.userId])).rows[0] ?? null : null;
    const zalo = await zaloManagerBoard(c, viewer);
    const zdet = conv?.channel === "zalo" ? await convDetail(c, conv.id) : null;
    const zleads = conv?.channel === "zalo" ? (conv.lead_id ? await leadOptions(c, conv.lead_id) : await leadsByConvPhone(c, conv.id)) : [];
    const msgs = conv ? (await c.query(
      `select id, direction, author_kind, author_ref, body, status, platform_at, block_reason, original_body from kmc.sales_messages where conversation_id = $1 order by platform_at, created_at limit 200`, [conv.id])).rows : [];
    const ch = (await c.query("select value from kmc.org_settings where key = 'sales_channels'")).rows[0]?.value ?? {};
    const ai = (await c.query("select value from kmc.org_settings where key = 'sales_ai'")).rows[0]?.value ?? {};
    return { board, drafts, quotes, fu, recent, conv, msgs, ch, ai, zalo, zdet, zleads };
  });
  const b = d.board;
  const tile = (label: string, v: string | number, href?: string) => (
    <div className="card" style={{ padding: 10 }}><div className="muted" style={{ fontSize: 12 }}>{label}</div><div style={{ fontSize: 20, fontWeight: 600 }}>{href ? <Link href={href}>{v}</Link> : v}</div></div>);
  const sendOn = !!d.ch?.messenger?.send_enabled;

  return (
    <>
      <PageHead title="Bán hàng" sub={<>Sales AI (Skill 13 của A01) · Messenger: tin CEO duyệt hoặc CEO tự gõ được gửi thật{sendOn ? " · kênh đã bật gửi" : ""} · AI không tự gửi</>} />
      <Flash sp={sp} />
      {u.role === "ceo" && <section className="card" style={{ marginBottom: 12 }}>
        <form action={setSalesDrafting}><Hidden name="on" value={d.ai?.drafting === true ? "0" : "1"} />
          <span>AI soạn nháp: <b>{d.ai?.drafting === true ? "đang bật" : "đang tắt"}</b> <span className="muted">· trần 10.000 đ/ngày · tin nháp chờ anh duyệt, không tự gửi khách</span></span>{" "}
          <button className="small ghost">{d.ai?.drafting === true ? "Tắt AI soạn nháp" : "Bật AI soạn nháp"}</button></form>
      </section>}

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Tin trả lời chờ duyệt ({d.drafts.filter((x) => x.status !== "approved").length})</h2>
        {d.drafts.length === 0 ? <Empty>Không có tin chờ duyệt.</Empty> : d.drafts.map((m) => (
          <div key={m.id} style={{ borderTop: "1px solid var(--line, #ddd)", padding: "8px 0" }}>
            <div><Link href={`/sales?c=${m.conv_id}`} className="item-title">{m.display_name ?? "Khách"}</Link> <span className="muted">· {m.channel}{m.pilot_send ? " · được gửi thật" : ""}</span> <When d={m.created_at} /></div>
            {m.cau_khach && <div className="muted" style={{ whiteSpace: "pre-line" }}>Khách: {m.cau_khach}</div>}
            {m.block_reason && <div className={`banner ${m.status === "approved" ? "warn" : "bad"}`} style={{ margin: "4px 0" }}>{m.block_reason}</div>}
            {(m.ai_meta?.guard?.warnings ?? []).length > 0 && <div className="banner warn" style={{ margin: "4px 0" }}>Lưu ý: {m.ai_meta.guard.warnings.join("; ")}</div>}
            {m.status !== "approved" && <>
              <form action={approveSalesMessage}>
                <Hidden name="id" value={m.id} /><Hidden name="c" value={sp.c ?? ""} />
                <textarea name="body" defaultValue={m.body} rows={4} style={{ width: "100%" }} aria-label="Nội dung gửi khách (sửa được)" />
                <button className="small" type="submit">Duyệt {m.ai_meta?.model ? "" : ""}(gửi nếu kênh cho phép)</button>
                <span className="muted" style={{ marginLeft: 8 }}>{m.ai_meta?.model ?? ""}{m.ai_meta?.cost_vnd != null ? ` · ${Math.round(Number(m.ai_meta.cost_vnd))} đ` : ""}</span>
              </form>
              <form action={rejectSalesMessage} style={{ marginTop: 4 }}>
                <Hidden name="id" value={m.id} /><Hidden name="c" value={sp.c ?? ""} />
                <input name="note" placeholder="Lý do từ chối (để Sales AI học)" style={{ width: "70%" }} /> <button className="small ghost" type="submit">Từ chối</button>
              </form>
            </>}
          </div>
        ))}
      </section>

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Báo giá chờ duyệt ({d.quotes.length})</h2>
        {d.quotes.length === 0 ? <Empty>Không có báo giá chờ duyệt.</Empty> : <table className="table"><tbody>{d.quotes.map((q) => (
          <tr key={q.id}><td>{q.quote_ref}<div className="muted">{q.display_name ?? ""} · {q.computed_by === "policy_engine" ? "tính theo chính sách" : "Sales định giá"} · cần {q.required_role} duyệt</div>
            <div className="muted">{(q.items as { sku: string; qty: number; unit_price: number }[]).map((x) => `${x.sku} × ${x.qty} @ ${fmtVnd(x.unit_price)}`).join("; ")}</div></td>
            <td>{fmtVnd(q.amount_vnd)}<div className="muted">hạn {String(q.valid_until ?? "").slice(0, 10)}</div></td>
            <td><form action={approveSalesQuote}><Hidden name="id" value={q.id} /><Hidden name="c" value={sp.c ?? ""} /><button className="small">Duyệt báo giá</button></form></td></tr>))}</tbody></table>}
      </section>

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Zalo Sales {u.role === "ceo" && <Link href="/sales/zalo/chat" className="small" style={{ fontSize: 14, fontWeight: 400 }}>· Màn hình chat Zalo nhân viên →</Link>} {["ceo", "admin"].includes(u.role) && <Link href="/sales/zalo" className="small" style={{ fontSize: 14, fontWeight: 400 }}>· Quản lý nick Zalo →</Link>}</h2>
        {d.zalo.accounts.map((a) => <div key={a.id} className="banner warn">Nick {a.phone} ({a.full_name}): {a.status === "mismatch" ? "quét nhầm nick, chưa gán" : `mất kết nối từ ${new Date(a.disconnected_at).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`}</div>)}
        <h3>Khách đang chờ trả lời ({d.zalo.waiting.length})</h3>
        {d.zalo.waiting.length === 0 ? <Empty>Không có.</Empty> : <ul className="list">{d.zalo.waiting.map((w) => (
          <li key={w.conversation_id}><Link href={`/sales?c=${w.conversation_id}`} className="item-title">{w.display_name ?? "Khách"}</Link> <span className="muted">· {w.owner_name ?? "chưa giao"} · khách nhắn <When d={w.last_inbound_at} /></span>
            {w.data_gap && <span className="chip warn">Kênh gián đoạn chưa đối soát — chưa kết luận Sales chậm</span>}</li>))}</ul>}
        <h3>Lịch hẹn / việc quá hạn ({d.zalo.overdue.length})</h3>
        {d.zalo.overdue.length === 0 ? <Empty>Không có.</Empty> : <ul className="list">{d.zalo.overdue.map((o) => (
          <li key={o.id}><Link href={`/sales?c=${o.id}`} className="item-title">{o.display_name ?? "Khách"}</Link> <span className="muted">· {o.owner_name ?? ""} · {o.next_action} · hạn <When d={o.next_action_at} /></span></li>))}</ul>}
        <h3>Cơ hội cần can thiệp ({d.zalo.attention.length})</h3>
        {d.zalo.attention.length === 0 ? <Empty>Không có.</Empty> : <ul className="list">{d.zalo.attention.map((o) => (
          <li key={o.id}><Link href={`/sales?c=${o.id}`} className="item-title">{o.display_name ?? "Khách"}</Link> <span className="muted">· {o.owner_name ?? ""}{o.canh_bao_gia > 0 ? ` · ${o.canh_bao_gia} cảnh báo giá` : ""}{o.vuong_mac > 0 ? ` · ${o.vuong_mac} vướng mắc` : ""}</span></li>))}</ul>}
      </section>

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Tổng quan Sales (30 ngày)</h2>
        <div className="grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 8 }}>
          {tile("Khách mới (7 ngày)", b.khach_moi_7n)}{tile("Đang tư vấn", b.dang_tu_van)}{tile("Đã rõ nhu cầu", b.nhu_cau_xac_dinh)}{tile("Sắp lấy hàng", b.sap_lay_hang)}
          {tile("Cần chăm sóc", b.can_cham_soc)}{tile("Cần Sales tiếp quản", b.can_sales)}{tile("Heizka / cần xác minh giá", b.xu_ly_gia_rieng)}
          {tile("Báo giá chờ duyệt", b.bao_gia_cho_duyet)}{tile("Báo giá đã gửi", b.bao_gia_da_gui_30n)}{tile("Tỷ lệ chuyển đổi", na(b.ty_le_chuyen_doi, (x) => `${x}%`))}
          {tile("Doanh số", na(b.doanh_so_30n, fmtVnd))}{tile("Chi phí AI Sales", fmtVnd(b.chi_phi_ai_30n))}{tile("AI / hội thoại", na(b.chi_phi_moi_hoi_thoai, fmtVnd))}
          {tile("AI / lead đủ ĐK", na(b.chi_phi_moi_lead_du_dk, fmtVnd))}{tile("AI / cơ hội", na(b.chi_phi_moi_co_hoi, fmtVnd))}{tile("Vi phạm bị chặn", b.vi_pham_30n)}
          {tile("CEO phải sửa nháp", na(b.ty_le_sua_cua_ceo, (x) => `${x}%`))}
        </div>
        {b.ly_do_mat.length > 0 && <p className="muted">Lý do mất: {b.ly_do_mat.map((x) => `${x.ly_do} (${x.n})`).join(", ")}</p>}
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Cần chăm sóc / xử lý ({d.fu.length})</h2>
          {d.fu.length === 0 ? <Empty>Không có.</Empty> : <ul className="list">{d.fu.map((r) => (
            <li key={r.conversation_id}><Link href={`/sales?c=${r.conversation_id}`} className="item-title">{r.display_name ?? "Khách"}</Link> <span className="chip warn">{LY_DO[r.ly_do] ?? r.ly_do}</span>
              <div className="muted">{STAGE[r.stage] ?? r.stage} · {MODE[r.mode]}{r.trong_cua_so_24h ? "" : " · ngoài 24 giờ: gọi/Zalo"}{r.next_action ? ` · ${r.next_action}` : ""}</div></li>))}</ul>}
        </section>
        <section className="card">
          <h2>Hội thoại gần đây</h2>
          {d.recent.length === 0 ? <Empty>Chưa có hội thoại (đồng bộ Messenger chạy mỗi phút).</Empty> : <ul className="list">{d.recent.map((r) => (
            <li key={r.id}><Link href={`/sales?c=${r.id}`} className="item-title">{r.display_name ?? "Khách"}</Link> <span className="muted">{STAGE[r.stage]} · {MODE[r.mode]}</span> <When d={r.last_inbound_at} /></li>))}</ul>}
        </section>
      </div>

      {d.conv && d.conv.channel === "zalo" && d.zdet && (
        <section className="card" style={{ marginTop: 12 }} id="hoi-thoai">
          <h2>{d.conv.display_name ?? "Khách"} · Zalo · {STAGE[d.conv.stage]}</h2>
          {d.conv.lead_id ? <p><Link href={`/crm/leads/${d.conv.lead_id}`}>Hồ sơ cơ hội →</Link></p> : (
            <div className="stack">
              <p className="muted">Chưa gắn cơ hội CRM. KMC không tự gộp khách theo tên hiển thị: Sales chọn cơ hội trùng số điện thoại hoặc tạo mới.</p>
              {d.zleads.map((l) => <form key={l.id} action={setZaloLead}><Hidden name="c" value={d.conv.id} /><Hidden name="lead_id" value={l.id} /><button className="small ghost">Gắn vào: {l.label} · {l.stage}</button></form>)}
              <form action={createZaloLead} style={{ display: "flex", gap: 6 }}><Hidden name="c" value={d.conv.id} />
                <input name="need" placeholder="Nhu cầu / công trình (VD: cáp F120 dự án X)" /><button className="small">Tạo cơ hội</button></form>
            </div>)}
          <ZaloConvPanel conv={d.conv} back="/sales" canEdit={u.role === "ceo" || d.conv.owner_user_id === u.userId} leads={d.conv.lead_id ? d.zleads : []} currentLead={d.conv.lead_id} />
          <SalesChat conv={d.conv as ChatConv} msgs={d.zdet.msgs as ChatMsg[]} files={d.zdet.files as ChatFile[]} canSend={false} />
        </section>)}
      {d.conv && d.conv.channel !== "zalo" && (
        <section className="card" style={{ marginTop: 12 }} id="hoi-thoai">
          <h2>{d.conv.display_name ?? "Khách"} · {STAGE[d.conv.stage]} · {MODE[d.conv.mode]}</h2>
          <p className="muted">Kênh {d.conv.channel} · Giá: {ROUTE[d.conv.pricing_route]}{d.conv.opted_out ? " · KHÁCH XIN NGỪNG LIÊN HỆ" : ""}{d.conv.handover_reason ? ` · Lý do chuyển: ${d.conv.handover_reason}` : ""}</p>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
            {(["supervised", "human", "paused"] as const).filter((m) => m !== d.conv.mode).map((m) => (
              <form key={m} action={setSalesMode}><Hidden name="c" value={d.conv.id} /><Hidden name="mode" value={m} /><button className="small ghost">{m === "supervised" ? "Giao lại AI soạn" : m === "human" ? "Tôi tiếp quản" : "Tạm dừng"}</button></form>))}
            {u.role === "ceo" && <form action={setPilotSend}><Hidden name="c" value={d.conv.id} /><Hidden name="on" value={d.conv.pilot_send ? "0" : "1"} />
              <button className="small ghost">{d.conv.pilot_send ? "Tắt gửi thật hội thoại này" : "Cho gửi thật hội thoại này (thí điểm)"}</button></form>}
          </div>
          <table className="table"><tbody>{SLOTS.filter((s) => (d.conv.profile as Profile)[s]).map((s) => {
            const v = (d.conv.profile as Profile)[s]!;
            return <tr key={s}><td>{SLOT_VI[s]}</td><td>{v.v}</td><td><span className={`chip ${v.s === "confirmed" ? "ok" : "info"}`}>{v.s === "confirmed" ? "đã xác nhận" : "suy luận"}</span></td></tr>;
          })}</tbody></table>
          {d.conv.summary && <p className="muted">Tóm tắt: {d.conv.summary}</p>}
          <ul className="list">{d.msgs.map((m) => (
            <li key={m.id} style={{ marginLeft: m.direction === "out" ? 24 : 0 }}>
              <b>{m.direction === "in" ? "Khách" : m.author_kind === "sales_ai" ? "Sales AI" : m.author_kind === "system" ? (m.author_ref?.startsWith("meta:") ? "Meta (tự động)" : "Báo giá") : "Sales"}</b> <span className="muted">· {m.status}</span> <When d={m.platform_at} />
              <div style={{ whiteSpace: "pre-line" }}>{m.body}</div>
              {m.original_body && <div className="muted">Bản AI gốc: {m.original_body}</div>}
              {m.block_reason && <div className="muted">{m.block_reason}</div>}
            </li>))}</ul>
          {!d.conv.opted_out && <form action={sendHumanReply}>
            <Hidden name="c" value={d.conv.id} />
            <textarea name="body" rows={3} style={{ width: "100%" }} placeholder="Tự soạn tin gửi khách (CEO soạn = CEO duyệt)" />
            <button className="small">Gửi / trình duyệt</button>
          </form>}
        </section>
      )}
    </>
  );
}
