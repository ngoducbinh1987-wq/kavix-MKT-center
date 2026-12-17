/* Ngăn chi tiết khách (bên phải màn hình "Điều hành khách hàng"): Hồ sơ 360° · Lịch sử trao đổi · Chăm sóc · Cơ hội.
   Kiểm quyền ở server (assertLeadAccess). Mọi biểu mẫu gửi về đúng ngăn đang mở (trường back). Gửi tin Messenger/duyệt tin: trang đầy đủ. */
import Link from "next/link";
import { canViewAllZalo } from "@/v41/zalo/access";
import { db } from "@/lib/session";
import type { SessionUser } from "@/lib/auth-core";
import { can } from "@/lib/rbac";
import { AppError, fmtVnd, fmtDateTime } from "@/lib/util";
import { leadStageAction, leadNoteAction } from "@/app/actions/domain";
import { crmUpdateProfile, crmSetCare, crmSetZalo, crmAssign, crmLogContact, crmFinishTask, crmRefreshSummary } from "@/app/actions/crm";
import { STAGE_LABEL } from "@/core/leads";
import { PROVINCES } from "@/core/dealer/provinces";
import { Hidden } from "@/components/ui";
import { ScoreCard, GradeBadge } from "@/components/ScoreCard";
import { assertLeadAccess } from "@/crm/access";
import { timeline, codeInsight, POTENTIAL_VI, CUSTOMER_TYPE_VI } from "@/crm/customers";
import { MODE_VI, ZALO_VI, type CareMode, type ZaloState } from "@/crm/care/policy";
import { channelOf, CHANNEL_VI, sourceVi, stageGroup, stageDetail, handoverOf, interactionDays, dueDays } from "@/crm/screen";
import { DrawerKeys } from "./enhance";

const NEXT: Record<string, string[]> = {
  new: ["qualifying", "qualified", "lost", "opted_out"], qualifying: ["qualified", "rfq", "lost", "opted_out"], qualified: ["rfq", "quoted", "lost", "opted_out"],
  assigned: ["qualifying", "qualified", "rfq", "quoted", "lost", "opted_out"], rfq: ["quoted", "lost", "opted_out"], quoted: ["sample", "negotiating", "won", "lost", "opted_out"],
  sample: ["negotiating", "quoted", "won", "lost", "opted_out"], negotiating: ["won", "lost", "opted_out"], won: [], lost: ["qualifying"], opted_out: [],
};
const TASK_ST: Record<string, string> = { open: "Đang chờ Sales", pending_approval: "Tin chờ duyệt", queued: "Đang gửi", sent: "Đã gửi", done: "Đã chăm sóc", skipped: "Bỏ qua", blocked: "Không gửi được", cancelled: "Đã hủy" };
const ZALO_NEXT: Record<string, { to: ZaloState; label: string; verify?: boolean }[]> = {
  unknown: [{ to: "consented", label: "Đã xác minh đúng khách + khách đồng ý chuyển Zalo", verify: true }, { to: "connected", label: "Đã liên hệ được qua Zalo" }, { to: "declined", label: "Khách không muốn dùng Zalo" }, { to: "unreachable", label: "Không tìm thấy Zalo" }],
  consented: [{ to: "invite_pending", label: "Đã gửi lời mời kết bạn" }, { to: "connected", label: "Đã kết bạn / đã nhắn qua Zalo" }, { to: "unreachable", label: "Không liên hệ được Zalo" }],
  invite_pending: [{ to: "connected", label: "Khách đã chấp nhận kết bạn" }, { to: "unreachable", label: "Không liên hệ được Zalo" }, { to: "unknown", label: "Làm lại từ đầu" }],
  connected: [{ to: "unreachable", label: "Mất liên lạc Zalo" }], unreachable: [{ to: "unknown", label: "Thử lại" }, { to: "connected", label: "Đã liên hệ được qua Zalo" }],
  declined: [{ to: "unknown", label: "Khách đổi ý — thử lại" }],
};
const dtLocal = (d: Date | string | null) => (d ? new Date(new Date(d).getTime() + 7 * 3600_000).toISOString().slice(0, 16) : "");
const TABS: [string, string][] = [["profile", "Hồ sơ 360°"], ["history", "Lịch sử trao đổi"], ["care", "Chăm sóc"], ["opp", "Cơ hội"]];

export async function CustomerDrawer({ id, tab, ch, u, closeHref, self, initials }: {
  id: string; tab: string; ch: string; u: SessionUser; closeHref: string; self: (tab: string, extra?: Record<string, string>) => string; initials: (n: string | null) => string;
}) {
  const v = { userId: u.userId, role: u.role, orgId: u.orgId };
  const d = await db(u, async (c) => {
    let acc;
    try { acc = await assertLeadAccess(c, v, id); } catch (e) { if (e instanceof AppError) return { denied: e.message }; throw e; }
    const l = (await c.query(
      `select l.*, u.full_name owner_name, co.legal_name company,
              exists (select 1 from kmc.sales_conversations cv where cv.lead_id = l.id and cv.channel = 'messenger') has_fb,
              exists (select 1 from kmc.sales_conversations cv where cv.lead_id = l.id and cv.channel = 'zalo') has_zalo
         from kmc.leads l left join kmc.users u on u.id = l.sales_owner left join kmc.companies co on co.id = l.company_id where l.id = $1`, [id])).rows[0];
    const ins = await codeInsight(c, id);
    const tl = tab === "history" ? await timeline(c, id, canViewAllZalo({ role: u.role }) /* chat Zalo mọi nick: CEO, Quản trị */, u.userId, 120) : [];
    const tasks = (await c.query("select * from kmc.care_tasks where lead_id = $1 order by created_at desc limit 6", [id])).rows;
    const orders = (await c.query("select order_ref, actual_revenue, status, confirmed_at from kmc.orders where lead_id = $1 order by created_at desc limit 5", [id])).rows;
    const owners = acc.scope.mgr ? (await c.query("select id, full_name from kmc.users where status = 'active' and (role = 'sales' or is_sales_lead or role = 'ceo') order by full_name")).rows : [];
    const care = (await c.query("select value->>'care_ai' ai, value->>'care_auto_send' auto from kmc.org_settings where key = 'sales_ai'")).rows[0] ?? {};
    // Hội thoại để nhắn khách ở Bán hàng (/sales?c=): Zalo của nick khác chỉ CEO thấy (D41-18).
    const conv = (await c.query(
      `select id, channel from kmc.sales_conversations where lead_id = $1 and coalesce(work_scope, 'work') = 'work' and (channel <> 'zalo' or $2 or owner_user_id = $3::uuid)
        order by last_inbound_at desc nulls last limit 1`, [id, canViewAllZalo({ role: u.role }), u.userId])).rows[0] as { id: string; channel: string } | undefined;
    return { l, ins, tl, tasks, orders, owners, mgr: acc.scope.mgr, own: acc.own, care, conv };
  });
  const back = (t: string) => <Hidden name="back" value={self(t)} />;
  if ("denied" in d) return (<><Link className="cx-overlay" href={closeHref} aria-label="Đóng" scroll={false} />
    <aside className="cx-drawer" id="cx-drawer" tabIndex={-1} role="dialog" aria-modal="true" aria-label="Không xem được hồ sơ"><DrawerKeys closeHref={closeHref} leadId={id} />
      <div className="cx-dbody"><p className="banner bad">{d.denied}</p><Link href={closeHref} scroll={false}>Đóng</Link></div></aside></>);
  const { l, ins } = d;
  const now = Date.now();
  const canEdit = d.mgr || (u.role === "sales" && d.own) || u.role === "ceo";
  const canMove = can(u.role, "lead.stage") && (u.role === "ceo" || l.sales_owner === u.userId);
  const openTask = d.tasks.find((t) => ["open", "pending_approval", "queued"].includes(t.status));
  const chn = channelOf(l);
  const due = dueDays(l, now);
  const di = interactionDays(l, now);
  const name = l.contact_name ?? l.company ?? "(chưa rõ tên)";
  const tabOk = TABS.some(([k]) => k === tab) ? tab : "profile";

  return (<>
    <Link className="cx-overlay" href={closeHref} aria-label="Đóng chi tiết" scroll={false} />
    <aside className="cx-drawer" id="cx-drawer" tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Chi tiết khách hàng ${name}`}>
      <DrawerKeys closeHref={closeHref} leadId={id} />
      <div className="cx-dhead">
        <div className="cx-dtitle">
          <span className="cx-avatar">{initials(name)}</span>
          <div><h2>{name}</h2><div className="muted">{[l.company, l.contact_title].filter(Boolean).join(" · ") || sourceVi(l.source)}</div></div>
          <Link className="cx-close" href={closeHref} aria-label="Đóng" scroll={false}>×</Link>
        </div>
        <div className="cx-dbadges">
          <span className={`cx-b ${stageGroup(l.stage).tone}`} title="Giai đoạn cơ hội">{stageGroup(l.stage).label}{stageDetail(l.stage) ? ` · ${stageDetail(l.stage)}` : ""}</span>
          <span className={`cx-b ${handoverOf(l).tone}`} title="Người xử lý">{l.owner_name ? `${l.owner_name} · ${handoverOf(l).label}` : "Chưa giao Sales"}</span>
          <span className={`cx-b ${chn === "zalo" ? "blue" : chn === "fb" ? "purple" : chn === "pending" ? "amber" : ""}`}>{CHANNEL_VI[chn]}</span>
          <GradeBadge score={l.lead_score} />
          {l.segment && <span className="cx-b">{CUSTOMER_TYPE_VI[l.segment] ?? l.segment}</span>}
          {due !== null && due > 0 && <span className="cx-b red">Quá hạn chăm sóc {due} ngày</span>}
          {due === 0 && <span className="cx-b amber">Chăm sóc hôm nay</span>}
        </div>
        <div className="cx-dacts">
          {l.contact_phone && <a className="btn small" href={`tel:${l.contact_phone}`}>Gọi {l.contact_phone}</a>}
          <Link className="btn small" href={self("history")} scroll={false}>Hội thoại</Link>
          <Link className="btn small" href={self("care")} scroll={false}>Chăm sóc</Link>
          {d.conv && <Link className="btn small" href={`/sales?c=${d.conv.id}`} title="Nhắn khách và duyệt tin ở Bán hàng (theo quy trình duyệt gửi)">Nhắn ở Bán hàng ({d.conv.channel === "zalo" ? "Zalo" : "Messenger"})</Link>}
          <Link className="btn small" href={`/crm/leads/${id}#chat`}>Trang đầy đủ · nhắn khách</Link>
        </div>
        <nav className="cx-tabs">{TABS.map(([k, label]) => <Link key={k} href={self(k)} className={tabOk === k ? "on" : ""} scroll={false}>{label}</Link>)}</nav>
      </div>

      <div className="cx-dbody">
        {l.stage === "opted_out" && <div className="banner bad">Khách đã từ chối liên hệ — hệ thống chặn mọi tin gửi đi và dừng chăm sóc.</div>}

        {tabOk === "profile" && (<>
          <div className="cx-ai cx-next">
            <p className="nx"><b>Việc tiếp theo:</b> {openTask ? `${openTask.title} · hạn ${fmtDateTime(openTask.due_at)}` : l.ai_next_action ?? ins.action.reason}</p>
            <p className="sm" style={{ whiteSpace: "pre-line" }}>{l.ai_summary ?? ins.facts}</p>
            <p className="muted sm">{l.ai_summary ? `Tóm tắt do AI viết lúc ${fmtDateTime(l.ai_summary_at)} (suy luận — kiểm tra lại với khách)` : "Tóm tắt tự động bằng quy tắc từ dữ liệu đã ghi (0 đ)."}
              {ins.missing.length > 0 && ` · Còn thiếu: ${ins.missing.join(", ")}`}</p>
            {canEdit && <form action={crmRefreshSummary} className="row"><Hidden name="id" value={id} />{back("profile")}
              <button className="small ghost">Phân tích lại bằng AI</button><span className="muted">chỉ khi có trao đổi mới · trong trần CEO duyệt</span></form>}
          </div>
          <h3>Thông tin khách hàng</h3>
          <dl className="cx-kv">
            <dt>Họ tên</dt><dd>{l.contact_name ?? "—"}</dd>
            <dt>Doanh nghiệp</dt><dd>{l.company ? (l.company_id ? <Link href={`/crm/companies/${l.company_id}`}>{l.company}</Link> : l.company) : "—"}</dd>
            <dt>Chức vụ</dt><dd>{l.contact_title ?? "—"}</dd>
            <dt>Điện thoại</dt><dd>{l.contact_phone ?? <span className="muted">Chưa có{l.phone_declined_at ? " · khách không muốn cho số" : l.phone_ask_count ? ` · đã xin ${l.phone_ask_count} lần` : ""}</span>}</dd>
            <dt>Email</dt><dd>{l.contact_email ?? "—"}</dd>
            <dt>Địa bàn</dt><dd>{l.province ?? "—"}</dd>
            <dt>Loại khách</dt><dd>{l.segment ? CUSTOMER_TYPE_VI[l.segment] ?? l.segment : "Chưa phân loại"}</dd>
            <dt>Tiềm năng (Sales)</dt><dd>{l.potential ? POTENTIAL_VI[l.potential] : "Chưa đánh giá"}</dd>
            <dt>Nguồn</dt><dd>{sourceVi(l.source)}{l.ad_platform ? ` · quảng cáo ${l.ad_platform}` : ""}</dd>
            <dt>Sales phụ trách</dt><dd>{l.owner_name ? `${l.owner_name} · ${handoverOf(l).label}` : <span className="cx-b amber">Chưa giao</span>}</dd>
            <dt>Tương tác cuối</dt><dd>{di === null ? "Chưa tương tác" : di === 0 ? "Hôm nay" : `${di} ngày trước`}{l.last_customer_reply_at ? ` · khách nhắn ${fmtDateTime(l.last_customer_reply_at)}` : ""}</dd>
          </dl>
          <h3>Sản phẩm và cơ hội</h3>
          <dl className="cx-kv">
            <dt>Sản phẩm</dt><dd>{l.product_interest ?? "Chưa xác định"}</dd>
            <dt>Nhu cầu</dt><dd style={{ whiteSpace: "pre-line" }}>{l.need ?? "Chưa xác định"}</dd>
            <dt>Số lượng</dt><dd>{l.qty_estimate ?? "Chưa xác định"}{l.need_by ? ` · cần ${l.need_by}` : ""}</dd>
            <dt>Dự án</dt><dd>{l.project_name ?? "Chưa xác định"}</dd>
            <dt>Giai đoạn</dt><dd>{stageGroup(l.stage).label}{stageDetail(l.stage) ? ` · ${stageDetail(l.stage)}` : ""}</dd>
            <dt>Giá trị dự kiến</dt><dd>{l.expected_value_vnd ? fmtVnd(l.expected_value_vnd) : "Chưa xác định"}</dd>
            <dt>Đơn đã xác nhận</dt><dd>{d.orders.filter((o) => o.status === "confirmed").length ? d.orders.filter((o) => o.status === "confirmed").map((o) => `${o.order_ref}: ${fmtVnd(o.actual_revenue)}`).join(" · ") : "Chưa có"}</dd>
          </dl>
          <h3>Điểm khách</h3>
          <ScoreCard score={l.lead_score} breakdown={l.score_breakdown} />
          {canEdit && (
            <details style={{ marginTop: 12 }}><summary>Sửa thông tin khách</summary>
              <form action={crmUpdateProfile} className="cx-form" style={{ marginTop: 8 }}>
                <Hidden name="id" value={id} />{back("profile")}
                <div><label htmlFor="dn">Họ tên</label><input id="dn" name="contact_name" defaultValue={l.contact_name ?? ""} /></div>
                <div><label htmlFor="dt">Chức vụ</label><input id="dt" name="contact_title" defaultValue={l.contact_title ?? ""} /></div>
                <div><label htmlFor="dp">Điện thoại</label><input id="dp" name="contact_phone" inputMode="tel" defaultValue={l.contact_phone ?? ""} /></div>
                <div><label htmlFor="de">Email</label><input id="de" name="contact_email" type="email" defaultValue={l.contact_email ?? ""} /></div>
                <div><label htmlFor="dv">Tỉnh</label><select id="dv" name="province" defaultValue={l.province ?? ""}><option value="">—</option>{PROVINCES.map((p) => <option key={p}>{p}</option>)}</select></div>
                <div><label htmlFor="dpi">Sản phẩm quan tâm</label><input id="dpi" name="product_interest" defaultValue={l.product_interest ?? ""} /></div>
                <div className="full"><label htmlFor="dnd">Nhu cầu</label><textarea id="dnd" name="need" defaultValue={l.need ?? ""} /></div>
                <button className="primary full">Lưu thông tin</button>
              </form>
            </details>)}
        </>)}

        {tabOk === "history" && (<>
          <div className="cx-chips">{[["", "Tất cả"], ["zalo", "Zalo"], ["messenger", "Messenger"], ["other", "Ghi chú, báo giá, đơn"]].map(([k, label]) => (
            <Link key={k} href={self("history", k ? { ch: k } : {})} className={ch === k ? "on" : ""} scroll={false}>{label}</Link>))}</div>
          <div className="cx-chat">
            {(() => {
              const items = d.tl.filter((x) => !ch || (ch === "other" ? x.kind !== "message" : x.kind === "message" && x.channel === ch)).slice().reverse();
              if (!items.length) return <p className="muted">Chưa có trao đổi trên kênh này.</p>;
              return items.map((x, i) => (
                <div key={i} className={`cx-msg ${x.kind === "message" ? (x.dir === "out" ? "out" : "in") : "ev"}`}>
                  <small>{x.title} · {fmtDateTime(x.at)}{x.status && x.kind !== "message" ? ` · ${x.statusVi ?? TASK_ST[x.status] ?? "đã cập nhật"}` : x.status === "pending_approval" ? " · chờ duyệt" : ""}{x.kind === "event" && x.who ? ` · ${x.who}` : ""}</small>
                  {x.body ? <div className="bub">{x.body.length > 700 ? x.body.slice(0, 700) + "…" : x.body}</div> : null}
                </div>));
            })()}
          </div>
          <p className="muted">Lịch sử đồng bộ nguyên văn từ Messenger, Zalo (Sales gửi từ điện thoại), báo giá, đơn hàng, ghi chú. Nhắn khách: <Link href={`/crm/leads/${id}#chat`}>trang đầy đủ</Link>.</p>
          {canEdit && (
            <form action={crmLogContact} className="cx-form" style={{ marginTop: 10 }}>
              <Hidden name="id" value={id} />{back("history")}
              <div><label htmlFor="hc">Kênh</label><select id="hc" name="channel"><option>Gọi điện</option><option>Zalo (điện thoại)</option><option>Gặp trực tiếp</option><option>Email</option></select></div>
              <div className="full"><label htmlFor="hn">Nội dung trao đổi</label><textarea id="hn" name="note" placeholder="Ghi vào lịch sử, tính là đã liên hệ" /></div>
              <button className="full">Ghi nhận đã liên hệ</button>
            </form>)}
          {canMove && (
            <form action={leadNoteAction} className="cx-form" style={{ marginTop: 10 }}>
              <Hidden name="id" value={id} />{back("history")}
              <div className="full"><label htmlFor="hno">Ghi chú nội bộ (không tính là liên hệ)</label><input id="hno" name="note" /></div>
              <button className="small full">Lưu ghi chú</button>
            </form>)}
        </>)}

        {tabOk === "care" && (<>
          {openTask ? (
            <div className="cx-ai">
              <h3>✦ {openTask.title}</h3>
              <p className="muted">{TASK_ST[openTask.status]} · hạn {fmtDateTime(openTask.due_at)} · {openTask.channel === "zalo" ? "Zalo (Sales gửi từ điện thoại)" : openTask.channel === "messenger" ? "Messenger" : openTask.channel === "phone" ? "Gọi điện" : "Sales xem lại"}</p>
              {openTask.reason && <p>{openTask.reason}</p>}
              {openTask.body && <><div className="muted" style={{ fontSize: 12 }}>Nội dung gợi ý {openTask.ai_meta?.source === "ai" ? `(AI · ${Math.round(Number(openTask.ai_meta.cost_vnd ?? 0))} đ)` : "(mẫu, 0 đ)"} — Sales sửa cho phù hợp:</div><div className="copybox">{openTask.body}</div></>}
              {openTask.status === "pending_approval" && <p><Link href="/sales">Mở hàng duyệt tin →</Link></p>}
              {openTask.status === "open" && canEdit && (
                <form action={crmFinishTask} className="cx-form" style={{ marginTop: 8 }}>
                  <Hidden name="lead" value={id} /><Hidden name="task" value={openTask.id} />{back("care")}
                  <div className="full"><input name="note" placeholder="Kết quả (VD: đã nhắn Zalo, khách hẹn tuần sau)" aria-label="Kết quả chăm sóc" /></div>
                  <label className="check full"><input type="checkbox" name="replied" value="1" /> Khách đã phản hồi</label>
                  <button className="small primary" name="outcome" value="done">Đã chăm sóc</button><button className="small ghost" name="outcome" value="skipped">Bỏ qua lần này</button>
                </form>)}
            </div>) : <p className="muted">Không có việc chăm sóc đang mở.</p>}
          <h3>Trạng thái chăm sóc</h3>
          <dl className="cx-kv">
            <dt>Kênh ưu tiên</dt><dd>{CHANNEL_VI[chn]} · {ZALO_VI[l.zalo_state as ZaloState]}</dd>
            <dt>Chế độ</dt><dd>{MODE_VI[l.care_mode as CareMode]}</dd>
            <dt>Nhóm · chu kỳ</dt><dd>{ins.segLabel} · {ins.cycle.days} ngày <span className="muted">({ins.cycle.why})</span></dd>
            <dt>Lần chăm sóc tới</dt><dd>{l.care_mode === "paused" ? "Tạm dừng" : l.next_care_at ? fmtDateTime(l.next_care_at) : "Hệ thống lên lịch ở vòng tới"}</dd>
            <dt>Tương tác cuối</dt><dd>{di === null ? "Chưa tương tác" : di === 0 ? "Hôm nay" : `${di} ngày trước`}</dd>
            {l.care_note && <><dt>Ghi chú lịch</dt><dd className="muted">{l.care_note}</dd></>}
            {l.care_stop_reason && <><dt>Dừng</dt><dd className="muted">{l.care_stop_reason}</dd></>}
          </dl>
          {chn === "pending" && <p className="banner info">Có số điện thoại: xác minh đúng người và hỏi khách đồng ý chuyển Zalo. Sales gửi lời mời kết bạn từ điện thoại (KMC không gửi Zalo).</p>}
          {chn === "fb" && <p className="banner info">Messenger: chỉ nhắn trong 24 giờ kể từ tin cuối của khách (chính sách Meta). Ngoài cửa sổ → gọi điện / chờ khách nhắn lại.</p>}
          {canEdit && (ZALO_NEXT[l.zalo_state] ?? []).length > 0 && (<>
            <h3>Chuyển sang Zalo của Sales phụ trách</h3>
            {!l.contact_phone && <p className="muted">Cần số điện thoại của khách trước. AI sẽ khéo xin số khi khách đang trao đổi trên Messenger.</p>}
            <div className="stack">{ZALO_NEXT[l.zalo_state].map((z) => (
              <form key={z.to} action={crmSetZalo} className="row">
                <Hidden name="id" value={id} /><Hidden name="to" value={z.to} />{back("care")}
                {z.verify && <label className="check"><input type="checkbox" name="verified" value="1" required /> Đã kiểm tra đúng khách (số khớp) và khách đồng ý</label>}
                <button className="small" disabled={!["declined", "unreachable", "unknown"].includes(z.to) && !l.contact_phone}>{z.label}</button>
              </form>))}</div>
          </>)}
          {canEdit && (<>
            <h3>Cập nhật kế hoạch chăm sóc</h3>
            <form action={crmSetCare} className="cx-form">
              <Hidden name="id" value={id} />{back("care")}
              <div><label htmlFor="cm">Chế độ</label><select id="cm" name="mode" defaultValue={l.care_mode}>
                {(Object.keys(MODE_VI) as CareMode[]).map((m) => <option key={m} value={m} disabled={m === "auto" && (u.role !== "ceo" || d.care.auto !== "true")}>{MODE_VI[m]}{m === "auto" && d.care.auto !== "true" ? " (CEO chưa bật)" : ""}</option>)}</select></div>
              <div><label htmlFor="ci">Nhắc lại sau (ngày, trống = tự điều chỉnh)</label><input id="ci" name="interval" inputMode="numeric" defaultValue={l.care_interval_days ?? ""} /></div>
              <div><label htmlFor="cna">Lần chăm sóc tới</label><input id="cna" name="next_at" type="datetime-local" defaultValue={dtLocal(l.next_care_at)} /></div>
              <input type="hidden" name="segment" value={l.care_segment ?? ""} />
              <p className="muted full" style={{ margin: 0 }}>AI soạn khi đến hạn ở chế độ "AI soạn" {d.care.ai === "true" ? "(CEO đã bật)" : "(CEO chưa bật → mẫu 0 đ)"}. Tin gửi khách luôn qua duyệt, kill switch, giới hạn 24 giờ Messenger.</p>
              <button className="primary full">Lưu lịch chăm sóc</button>
            </form>
          </>)}
        </>)}

        {tabOk === "opp" && (<>
          {canMove && NEXT[l.stage]?.length > 0 && (<>
            <h3 style={{ marginTop: 0 }}>Giai đoạn</h3>
            <form action={leadStageAction} className="cx-form">
              <Hidden name="id" value={id} />{back("opp")}
              <div><label htmlFor="st">Chuyển từ "{STAGE_LABEL[l.stage]}" sang</label><select id="st" name="to">{NEXT[l.stage].map((x) => <option key={x} value={x}>{STAGE_LABEL[x]}</option>)}</select></div>
              <div><label htmlFor="sn">Ghi chú (bắt buộc khi Thua/Từ chối)</label><input id="sn" name="note" /></div>
              <button className="primary full">Chuyển giai đoạn</button>
            </form></>)}
          {canEdit && (<>
            <h3>Xếp loại và cơ hội</h3>
            <form action={crmUpdateProfile} className="cx-form">
              <Hidden name="id" value={id} />{back("opp")}
              <div><label htmlFor="sg">Loại khách</label><select id="sg" name="segment" defaultValue={l.segment ?? ""}><option value="">Chưa phân loại</option>{Object.entries(CUSTOMER_TYPE_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></div>
              <div><label htmlFor="po">Tiềm năng (Sales đánh giá)</label><select id="po" name="potential" defaultValue={l.potential ?? ""}><option value="">Chưa đánh giá</option>{Object.entries(POTENTIAL_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></div>
              <div><label htmlFor="pj">Tên dự án</label><input id="pj" name="project_name" defaultValue={l.project_name ?? ""} /></div>
              <div><label htmlFor="qe">Số lượng dự kiến</label><input id="qe" name="qty_estimate" defaultValue={l.qty_estimate ?? ""} placeholder="VD: 2.000 m" /></div>
              <div><label htmlFor="nb">Thời điểm cần hàng</label><input id="nb" name="need_by" defaultValue={l.need_by ?? ""} /></div>
              <div><label htmlFor="ev">Giá trị dự kiến (đ)</label><input id="ev" name="expected_value_vnd" inputMode="numeric" defaultValue={l.expected_value_vnd ?? ""} /></div>
              <p className="muted full" style={{ margin: 0 }}>Lưu xong hệ thống chấm lại điểm khách ngay. Doanh số thật lấy từ đơn hàng đã xác nhận, không lấy từ giá trị dự kiến.</p>
              <button className="primary full">Lưu thông tin cơ hội</button>
            </form></>)}
          {d.mgr && (<>
            <h3>Sales phụ trách</h3>
            <form action={crmAssign} className="row">
              <Hidden name="id" value={id} />{back("opp")}
              <select name="owner" defaultValue={l.sales_owner ?? ""} aria-label="Giao Sales" style={{ flex: "1 1 160px" }}><option value="" disabled>Chọn Sales</option>{d.owners.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}</select>
              <button className="small">Giao Sales</button>
            </form></>)}
          <h3>Đơn hàng</h3>
          {d.orders.length ? <ul className="list">{d.orders.map((o, i) => <li key={i}>{o.order_ref}: {fmtVnd(o.actual_revenue)} <span className="muted">{o.status === "confirmed" ? "đã xác nhận" : o.status}</span></li>)}</ul> : <p className="muted">Chưa có đơn.</p>}
          <p className="muted">Xác nhận đơn hàng, báo giá: <Link href={`/crm/leads/${id}`}>trang đầy đủ</Link>.</p>
          {!canEdit && <p className="muted">Chỉ Sales phụ trách hoặc quản lý kinh doanh được cập nhật khách này.</p>}
        </>)}
      </div>
    </aside>
  </>);
}
