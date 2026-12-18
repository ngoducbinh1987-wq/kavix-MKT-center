/* CRM — hồ sơ khách 360°: thông tin, AI tóm tắt + đề xuất, chăm sóc (chế độ, lịch, kênh, Zalo), cập nhật bán hàng, báo giá, chat, lịch sử mọi kênh.
   Quyền kiểm ở server (assertLeadAccess): Sales chỉ mở khách được giao; quản lý/CEO mở mọi khách. */
import Link from "next/link";
import { canViewAllZalo } from "@/v41/zalo/access";
import { notFound, redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { AppError, fmtVnd, fmtDateTime } from "@/lib/util";
import { leadStageAction, confirmOrderAction } from "@/app/actions/domain";
import { crmUpdateProfile, crmSetCare, crmSetZalo, crmAssign, crmLogContact, crmFinishTask, crmRefreshSummary, crmMerge, crmUnmerge } from "@/app/actions/crm";
import { STAGE_LABEL } from "@/core/leads";
import { PROVINCES } from "@/core/dealer/provinces";
import { Flash, PageHead, BackLink, Hidden, When } from "@/components/ui";
import { findSharedCustomer } from "@/core/customers";
import { SharedCustomerBox } from "@/components/SharedCustomer";
import { SalesChat, type ChatConv, type ChatMsg, type ChatFile } from "@/components/SalesChat";
import { ZaloConvPanel } from "@/components/ZaloConvPanel";
import { convsForLead, quotesForLead, leadOptions, quoteLabel } from "@/v41/zalo/view";
import { uploadQuotePdf } from "@/app/actions/zalo";
import { assertLeadAccess } from "@/crm/access";
import { timeline, codeInsight, POTENTIAL_VI, CUSTOMER_TYPE_VI } from "@/crm/customers";
import { ScoreCard, GradeBadge } from "@/components/ScoreCard";
import { SEGMENT_VI, MODE_VI, ZALO_VI, TOPIC_VI, type CareMode, type ZaloState, type Topic } from "@/crm/care/policy";

type P = Promise<{ id: string }>;
type SP = Promise<Record<string, string | string[] | undefined>>;
const NEXT: Record<string, string[]> = {
  new: ["qualifying", "qualified", "lost", "opted_out"], qualifying: ["qualified", "rfq", "lost", "opted_out"], qualified: ["rfq", "quoted", "lost", "opted_out"],
  assigned: ["qualifying", "qualified", "rfq", "quoted", "lost", "opted_out"], rfq: ["quoted", "lost", "opted_out"], quoted: ["sample", "negotiating", "won", "lost", "opted_out"],
  sample: ["negotiating", "quoted", "won", "lost", "opted_out"], negotiating: ["won", "lost", "opted_out"], won: [], lost: ["qualifying"], opted_out: [],
};
const TASK_ST: Record<string, [string, string]> = { open: ["Đang chờ Sales", "warn"], pending_approval: ["Tin chờ duyệt", "info"], queued: ["Đang gửi", "info"], sent: ["Đã gửi", "ok"],
  done: ["Đã chăm sóc", "ok"], skipped: ["Bỏ qua", ""], blocked: ["Không gửi được", "bad"], cancelled: ["Đã hủy", ""] };
const ZALO_NEXT: Record<string, { to: ZaloState; label: string; verify?: boolean }[]> = {
  unknown: [{ to: "consented", label: "Đã xác minh đúng khách + khách đồng ý chuyển Zalo", verify: true }, { to: "connected", label: "Đã liên hệ được qua Zalo" }, { to: "declined", label: "Khách không muốn dùng Zalo" }, { to: "unreachable", label: "Không tìm thấy Zalo" }],
  consented: [{ to: "invite_pending", label: "Đã gửi lời mời kết bạn" }, { to: "connected", label: "Đã kết bạn / đã nhắn qua Zalo" }, { to: "unreachable", label: "Không liên hệ được Zalo" }],
  invite_pending: [{ to: "connected", label: "Khách đã chấp nhận kết bạn" }, { to: "unreachable", label: "Không liên hệ được Zalo" }, { to: "unknown", label: "Làm lại từ đầu" }],
  connected: [{ to: "unreachable", label: "Mất liên lạc Zalo" }], unreachable: [{ to: "unknown", label: "Thử lại" }, { to: "connected", label: "Đã liên hệ được qua Zalo" }],
  declined: [{ to: "unknown", label: "Khách đổi ý — thử lại" }],
};
const dtLocal = (d: Date | string | null) => (d ? new Date(new Date(d).getTime() + 7 * 3600_000).toISOString().slice(0, 16) : "");

export default async function LeadPage({ params, searchParams }: { params: P; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const v = { userId: u.userId, role: u.role, orgId: u.orgId };
  const d = await db(u, async (c) => {
    let acc;
    try { acc = await assertLeadAccess(c, v, id); } catch (e) { if (e instanceof AppError && e.status === 404) return null; if (e instanceof AppError) return { denied: e.message }; throw e; }
    if (acc.lead.merged_into) return { mergedInto: acc.lead.merged_into as string };
    const l = (await c.query("select l.*, u.full_name owner_name, co.legal_name company from kmc.leads l left join kmc.users u on u.id = l.sales_owner left join kmc.companies co on co.id = l.company_id where l.id = $1", [id])).rows[0];
    const orders = (await c.query("select * from kmc.orders where lead_id in (select id from kmc.leads where id = $1 or merged_into = $1) order by created_at desc", [id])).rows;
    const shared = await findSharedCustomer(c, { phone: l.contact_phone });
    const convs = await convsForLead(c, v, id);
    const quotes = await quotesForLead(c, id);
    const leads = await leadOptions(c, id);
    const tl = await timeline(c, id, canViewAllZalo({ role: u.role }) /* chat Zalo mọi nick: CEO, Quản trị */, u.userId);
    const ins = await codeInsight(c, id);
    const tasks = (await c.query("select * from kmc.care_tasks where lead_id = $1 order by created_at desc limit 8", [id])).rows;
    const children = (await c.query("select id, contact_name, contact_phone, created_at from kmc.leads where merged_into = $1", [id])).rows;
    const dupCands = acc.scope.mgr && (l.contact_phone || l.contact_email) ? (await c.query(
      `select id, contact_name, contact_phone, contact_email, stage, created_at from kmc.leads where id <> $1 and merged_into is null
         and ((contact_phone = $2 and $2 is not null) or (lower(contact_email) = lower($3) and $3 is not null)) limit 10`, [id, l.contact_phone, l.contact_email])).rows : [];
    const owners = acc.scope.mgr ? (await c.query("select id, full_name from kmc.users where status = 'active' and (role = 'sales' or is_sales_lead or role = 'ceo') order by full_name")).rows : [];
    const care = (await c.query("select value->>'care_ai' ai, value->>'care_auto_send' auto, value->>'drafting' drafting from kmc.org_settings where key = 'sales_ai'")).rows[0] ?? {};
    return { l, orders, shared, convs, quotes, leads, tl, ins, tasks, children, dupCands, owners, mgr: acc.scope.mgr, own: acc.own, care };
  });
  if (!d) notFound();
  if ("mergedInto" in d) redirect(`/crm/leads/${d.mergedInto}?ok=${encodeURIComponent("Hồ sơ này đã gộp vào hồ sơ chính")}`);
  if ("denied" in d) redirect(`/crm/leads?err=${encodeURIComponent(String(d.denied))}`);
  const { l, ins } = d;
  const canEdit = d.mgr || (u.role === "sales" && d.own) || u.role === "ceo";
  const canMove = can(u.role, "lead.stage") && (u.role === "ceo" || l.sales_owner === u.userId);
  const openTask = d.tasks.find((t) => ["open", "pending_approval", "queued"].includes(t.status));
  const nowMs = Date.now();
  const careDue = l.next_care_at && new Date(l.next_care_at).getTime() <= nowMs;

  return (
    <>
      <Flash sp={sp} />
      <BackLink href={`/crm/leads?open=${id}`}>Điều hành khách hàng</BackLink>
      <PageHead title={l.contact_name ?? l.company ?? "Khách hàng"} sub={<>{[l.contact_title, l.company].filter(Boolean).join(" · ")}{(l.contact_title || l.company) ? " · " : ""}nguồn {l.source} · tạo <When d={l.created_at} /></>}>
        <span className={`chip ${l.stage === "won" ? "ok" : "info"}`}>{STAGE_LABEL[l.stage] ?? l.stage}</span>
        <GradeBadge score={l.lead_score} />
        {l.segment && <span className="chip">{CUSTOMER_TYPE_VI[l.segment] ?? l.segment}</span>}
        {l.potential && <span className="chip">Tiềm năng {POTENTIAL_VI[l.potential]?.toLowerCase()}</span>}
        <span className="chip">{ins.segLabel}</span>
      </PageHead>
      {l.stage === "opted_out" && <div className="banner bad">Khách đã từ chối liên hệ — hệ thống chặn mọi tin gửi đi và dừng chăm sóc.</div>}

      <div className="grid two">
        <section className="card">
          <h2>Thông tin khách</h2>
          <dl className="kv">
            <dt>Người liên hệ</dt><dd>{l.contact_name ?? "—"}{l.contact_title && <span className="muted"> · {l.contact_title}</span>}</dd>
            <dt>Công ty</dt><dd>{l.company ? (l.company_id ? <Link href={`/crm/companies/${l.company_id}`}>{l.company}</Link> : l.company) : "—"}</dd>
            <dt>Điện thoại</dt><dd>{l.contact_phone ? <a href={`tel:${l.contact_phone}`}>{l.contact_phone}</a> : <span className="muted">Chưa có{l.phone_declined_at ? " · khách không muốn cho số" : l.phone_ask_count ? ` · đã xin ${l.phone_ask_count} lần` : ""}</span>}</dd>
            <dt>Email</dt><dd>{l.contact_email ?? "—"}</dd>
            <dt>Khu vực</dt><dd>{l.province ?? "—"}</dd>
            <dt>Nguồn</dt><dd>{l.source}{l.ad_platform ? ` · quảng cáo ${l.ad_platform}` : ""}</dd>
            <dt>Sản phẩm</dt><dd>{l.product_interest ?? "—"}</dd>
            <dt>Nhu cầu</dt><dd style={{ whiteSpace: "pre-line" }}>{l.need ?? "—"}</dd>
            <dt>Dự án</dt><dd>{l.project_name ?? "—"}</dd>
            <dt>Số lượng dự kiến</dt><dd>{l.qty_estimate ?? "—"}{l.need_by ? ` · cần ${l.need_by}` : ""}</dd>
            <dt>Giá trị dự kiến</dt><dd>{l.expected_value_vnd ? fmtVnd(l.expected_value_vnd) : "chưa xác định"}</dd>
            <dt>Sales phụ trách</dt><dd>{l.owner_name ?? <span className="chip warn">Chưa giao</span>}</dd>
            <dt>Liên hệ gần nhất</dt><dd>{l.last_contact_at ? <>{fmtDateTime(l.last_contact_at)} <span className="muted">· {l.last_contact_channel ?? ""}</span></> : "Chưa liên hệ"}</dd>
            <dt>Khách nhắn gần nhất</dt><dd>{l.last_customer_reply_at ? fmtDateTime(l.last_customer_reply_at) : "—"}</dd>
            <dt>Đồng ý liên hệ</dt><dd>{l.consent_state === "given" ? "Có" : l.consent_state === "withdrawn" ? "Đã rút" : "Chưa rõ"}</dd>
          </dl>
          {canEdit && (
            <details style={{ marginTop: 8 }}><summary>Sửa hồ sơ</summary>
              <form action={crmUpdateProfile} className="stack" style={{ marginTop: 8 }}>
                <Hidden name="id" value={id} />
                <div className="grid two">
                  <div className="field"><label htmlFor="cn">Người liên hệ</label><input id="cn" name="contact_name" defaultValue={l.contact_name ?? ""} /></div>
                  <div className="field"><label htmlFor="ct">Chức vụ</label><input id="ct" name="contact_title" defaultValue={l.contact_title ?? ""} /></div>
                  <div className="field"><label htmlFor="cp">Điện thoại</label><input id="cp" name="contact_phone" inputMode="tel" defaultValue={l.contact_phone ?? ""} /></div>
                  <div className="field"><label htmlFor="ce">Email</label><input id="ce" name="contact_email" type="email" defaultValue={l.contact_email ?? ""} /></div>
                  <div className="field"><label htmlFor="pv">Tỉnh</label><select id="pv" name="province" defaultValue={l.province ?? ""}><option value="">—</option>{PROVINCES.map((p) => <option key={p}>{p}</option>)}</select></div>
                  <div className="field"><label htmlFor="pi">Sản phẩm quan tâm</label><input id="pi" name="product_interest" defaultValue={l.product_interest ?? ""} /></div>
                  <div className="field"><label htmlFor="pj">Dự án</label><input id="pj" name="project_name" defaultValue={l.project_name ?? ""} /></div>
                  <div className="field"><label htmlFor="qe">Số lượng dự kiến</label><input id="qe" name="qty_estimate" defaultValue={l.qty_estimate ?? ""} /></div>
                  <div className="field"><label htmlFor="nb">Thời điểm cần hàng</label><input id="nb" name="need_by" defaultValue={l.need_by ?? ""} /></div>
                  <div className="field"><label htmlFor="sg">Loại khách</label><select id="sg" name="segment" defaultValue={l.segment ?? ""}><option value="">Chưa phân loại</option>{Object.entries(CUSTOMER_TYPE_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></div>
                  <div className="field"><label htmlFor="po">Mức tiềm năng</label><select id="po" name="potential" defaultValue={l.potential ?? ""}><option value="">Chưa đánh giá</option>{Object.entries(POTENTIAL_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></div>
                  <div className="field"><label htmlFor="ev">Giá trị dự kiến (đ)</label><input id="ev" name="expected_value_vnd" inputMode="numeric" defaultValue={l.expected_value_vnd ?? ""} /></div>
                </div>
                <div className="field"><label htmlFor="nd">Nhu cầu</label><textarea id="nd" name="need" defaultValue={l.need ?? ""} /></div>
                <button className="primary full">Lưu hồ sơ</button>
              </form>
            </details>)}
          <SharedCustomerBox s={d.shared} />
        </section>

        <section className="card">
          <h2>Tóm tắt & đề xuất</h2>
          {l.ai_summary ? (<>
            <p style={{ whiteSpace: "pre-line", marginTop: 0 }}>{l.ai_summary}</p>
            {l.ai_next_action && <p><b>AI đề xuất:</b> {l.ai_next_action}</p>}
            <p className="muted">AI tóm tắt lúc {fmtDateTime(l.ai_summary_at)}</p>
          </>) : <p className="muted" style={{ marginTop: 0 }}>Chưa có tóm tắt AI. Tóm tắt tự động (0 đ):</p>}
          <p>{ins.facts}</p>
          {ins.missing.length > 0 && <p className="muted">Còn thiếu: {ins.missing.join(", ")}</p>}
          <div className="banner info" style={{ margin: "6px 0" }}><b>Hành động nên làm:</b> {ins.action.reason}</div>
          {canEdit && <form action={crmRefreshSummary}><Hidden name="id" value={id} />
            <button className="small ghost">Phân tích lại bằng AI</button> <span className="muted">Chỉ gọi AI khi có trao đổi mới · trong trần chi phí CEO duyệt</span></form>}
          <ScoreCard score={l.lead_score} breakdown={l.score_breakdown} />
        </section>
      </div>

      <section className="card" id="cham-soc">
        <h2>Chăm sóc khách hàng</h2>
        <div className="grid two">
          <div>
            <dl className="kv">
              <dt>Chế độ</dt><dd>{MODE_VI[l.care_mode as CareMode]}</dd>
              <dt>Nhóm</dt><dd>{ins.segLabel}{l.care_segment ? " (chỉ định)" : " (tự động)"}</dd>
              <dt>Chu kỳ</dt><dd>{ins.cycle.days} ngày <span className="muted">· {ins.cycle.why}</span></dd>
              <dt>Lần chăm sóc tới</dt><dd>{l.care_mode === "paused" ? "Tạm dừng" : l.next_care_at ? <>{fmtDateTime(l.next_care_at)} {careDue && <span className="chip warn">Đến hạn</span>}</> : "Hệ thống sẽ lên lịch ở vòng tới"}</dd>
              <dt>Kênh</dt><dd>{ZALO_VI[l.zalo_state as ZaloState]}</dd>
              {l.care_note && <><dt>Ghi chú lịch</dt><dd className="muted">{l.care_note}</dd></>}
              {l.care_stop_reason && <><dt>Dừng</dt><dd className="muted">{l.care_stop_reason}</dd></>}
            </dl>
          </div>
          <div>
            {openTask ? (
              <div className="card attention" style={{ margin: 0 }}>
                <div className="item-title">{openTask.title} <span className={`chip ${TASK_ST[openTask.status]?.[1] ?? ""}`}>{TASK_ST[openTask.status]?.[0]}</span></div>
                <div className="muted">Hạn {fmtDateTime(openTask.due_at)} · {openTask.channel === "zalo" ? "Zalo (Sales gửi từ điện thoại)" : openTask.channel === "messenger" ? "Messenger" : openTask.channel === "phone" ? "Gọi điện" : "Chưa có kênh"}</div>
                {openTask.reason && <p className="muted" style={{ margin: "4px 0" }}>{openTask.reason}</p>}
                {openTask.body && <><div className="muted" style={{ fontSize: 12 }}>Nội dung soạn sẵn {openTask.ai_meta?.source === "ai" ? `(AI · ${Math.round(Number(openTask.ai_meta.cost_vnd ?? 0))} đ)` : "(mẫu, 0 đ)"} — Sales sửa cho phù hợp:</div>
                  <div className="copybox">{openTask.body}</div></>}
                {openTask.ai_meta?.template_note && <p className="muted">{openTask.ai_meta.template_note}</p>}
                {openTask.status === "pending_approval" && <p><Link href="/sales">Mở hàng duyệt tin →</Link></p>}
                {openTask.status === "open" && canEdit && (
                  <form action={crmFinishTask} className="stack" style={{ marginTop: 8 }}>
                    <Hidden name="lead" value={id} /><Hidden name="task" value={openTask.id} />
                    <input name="note" placeholder="Kết quả (VD: đã nhắn Zalo, khách hẹn tuần sau)" aria-label="Kết quả chăm sóc" />
                    <label className="check"><input type="checkbox" name="replied" value="1" /> Khách đã phản hồi</label>
                    <div className="row"><button className="small primary" name="outcome" value="done">Đã chăm sóc</button><button className="small ghost" name="outcome" value="skipped">Bỏ qua lần này</button></div>
                  </form>)}
              </div>) : <p className="muted">Không có việc chăm sóc đang mở.</p>}
          </div>
        </div>
        {canEdit && (
          <details style={{ marginTop: 10 }}><summary>Đổi cách chăm sóc</summary>
            <form action={crmSetCare} className="stack" style={{ marginTop: 8 }}>
              <Hidden name="id" value={id} />
              <div className="grid two">
                <div className="field"><label htmlFor="cm">Chế độ</label><select id="cm" name="mode" defaultValue={l.care_mode}>
                  {(Object.keys(MODE_VI) as CareMode[]).map((m) => <option key={m} value={m} disabled={m === "auto" && (u.role !== "ceo" || d.care.auto !== "true")}>{MODE_VI[m]}{m === "auto" && d.care.auto !== "true" ? " (CEO chưa bật)" : ""}</option>)}</select></div>
                <div className="field"><label htmlFor="cs">Nhóm khách</label><select id="cs" name="segment" defaultValue={l.care_segment ?? ""}><option value="">Tự động theo giai đoạn ({ins.segLabel})</option>
                  {Object.entries(SEGMENT_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></div>
                <div className="field"><label htmlFor="ci">Chu kỳ cố định (ngày, để trống = tự điều chỉnh)</label><input id="ci" name="interval" inputMode="numeric" defaultValue={l.care_interval_days ?? ""} /></div>
                <div className="field"><label htmlFor="cna">Lần chăm sóc tới</label><input id="cna" name="next_at" type="datetime-local" defaultValue={dtLocal(l.next_care_at)} /></div>
              </div>
              <p className="muted">AI chỉ soạn khi đến hạn và CEO đã bật AI chăm sóc{d.care.ai === "true" ? " (đang bật)" : " (đang tắt → dùng mẫu 0 đ)"}. Tin gửi khách luôn qua duyệt, kill switch và giới hạn 24 giờ Messenger. KMC không gửi Zalo — Sales gửi từ điện thoại.</p>
              <button className="full">Lưu cách chăm sóc</button>
            </form>
          </details>)}
        {canEdit && (ZALO_NEXT[l.zalo_state] ?? []).length > 0 && (
          <details style={{ marginTop: 8 }} open={!!l.contact_phone && l.zalo_state === "unknown"}><summary>Chuyển sang Zalo của Sales phụ trách</summary>
            {!l.contact_phone && <p className="muted">Cần số điện thoại của khách trước. AI sẽ khéo xin số khi khách đang trao đổi trên Messenger.</p>}
            <div className="stack" style={{ marginTop: 8 }}>{ZALO_NEXT[l.zalo_state].map((z) => (
              <form key={z.to} action={crmSetZalo} className="row">
                <Hidden name="id" value={id} /><Hidden name="to" value={z.to} />
                {z.verify && <label className="check"><input type="checkbox" name="verified" value="1" required /> Đã kiểm tra đúng khách (số khớp) và khách đồng ý</label>}
                <button className="small" disabled={z.to !== "declined" && z.to !== "unreachable" && z.to !== "unknown" && !l.contact_phone}>{z.label}</button>
              </form>))}</div>
          </details>)}
        {d.tasks.filter((t) => t !== openTask).length > 0 && (
          <details style={{ marginTop: 8 }}><summary>Nhật ký chăm sóc ({d.tasks.filter((t) => t !== openTask).length})</summary>
            <ul className="list">{d.tasks.filter((t) => t !== openTask).map((t) => (
              <li key={t.id}><b>{t.title}</b> <span className={`chip ${TASK_ST[t.status]?.[1] ?? ""}`}>{TASK_ST[t.status]?.[0]}</span> <span className="muted">{fmtDateTime(t.done_at ?? t.created_at)} · {t.channel}{t.topic ? ` · ${TOPIC_VI[t.topic as Topic] ?? t.topic}` : ""}</span>
                {t.result && <div className="muted">{t.result}</div>}</li>))}</ul>
          </details>)}
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Cập nhật bán hàng</h2>
          {canMove && NEXT[l.stage]?.length > 0 && (
            <form action={leadStageAction} className="stack">
              <Hidden name="id" value={id} />
              <select name="to" aria-label="Chuyển giai đoạn">{NEXT[l.stage].map((x) => <option key={x} value={x}>{STAGE_LABEL[x]}</option>)}</select>
              <input type="text" name="note" placeholder="Ghi chú (bắt buộc khi Thua/Từ chối)" />
              <button className="primary full">Chuyển giai đoạn</button>
            </form>)}
          {canEdit && (
            <form action={crmLogContact} className="stack" style={{ marginTop: 12 }}>
              <Hidden name="id" value={id} />
              <select name="channel" aria-label="Kênh liên hệ"><option>Gọi điện</option><option>Zalo (điện thoại)</option><option>Gặp trực tiếp</option><option>Email</option></select>
              <textarea name="note" placeholder="Nội dung trao đổi (ghi vào lịch sử, tính là đã liên hệ)" aria-label="Nội dung trao đổi" />
              <button className="full">Ghi nhận đã liên hệ</button>
            </form>)}
          {d.mgr && (
            <form action={crmAssign} className="row" style={{ marginTop: 12 }}>
              <Hidden name="id" value={id} />
              <select name="owner" defaultValue={l.sales_owner ?? ""} aria-label="Giao Sales" style={{ flex: "1 1 160px" }}><option value="" disabled>Chọn Sales</option>{d.owners.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}</select>
              <button className="small">Giao Sales</button>
            </form>)}
          {canMove && can(u.role, "order.confirm") && ["quoted", "won", "qualified", "negotiating", "sample", "rfq"].includes(l.stage) && (
            <details style={{ marginTop: 12 }}><summary>Xác nhận đơn hàng</summary>
              <form action={confirmOrderAction} className="stack">
                <Hidden name="lead_id" value={id} />
                <input type="text" name="order_ref" placeholder="Số đơn hàng / hợp đồng" required />
                <input type="text" name="revenue" inputMode="numeric" placeholder="Doanh thu thực tế (đ)" required />
                <input type="text" name="gross_profit" inputMode="numeric" placeholder="Lợi nhuận gộp (đ) — nếu kế toán đã xác nhận" />
                <button className="primary full">Xác nhận đơn</button>
              </form>
            </details>)}
          {!canEdit && <p className="muted">Chỉ Sales phụ trách hoặc quản lý kinh doanh được cập nhật khách này.</p>}
          {d.orders.length > 0 && <ul className="list" style={{ marginTop: 8 }}>{d.orders.map((o) => <li key={o.id}>Đơn {o.order_ref}: {fmtVnd(o.actual_revenue)} <span className="muted">{o.status === "confirmed" ? "đã xác nhận" : o.status}</span> {o.is_first_order && <span className="chip ok">Đơn đầu</span>}</li>)}</ul>}
        </section>

        <section className="card">
          <div className="row between"><h2>Báo giá</h2>
            {["ceo", "admin", "sales"].includes(u.role) && <div className="row">
              <Link className="btn small primary" href={`/sales/quotes/new?lead=${id}`}>Lập báo giá</Link>
              <Link className="btn small" href={`/sales/quotes/new?lead=${id}&ext=1`}>Ghi nhận báo giá đã gửi ngoài KMC</Link></div>}</div>
          {d.quotes.length === 0 ? <p className="muted">Chưa có báo giá.</p> : <ul className="list">{d.quotes.map((q) => (
            <li key={q.id}><Link href={`/sales/quotes/${q.id}`}><b>{q.quote_ref}</b></Link> · {quoteLabel(q)} · {fmtVnd(q.amount_vnd)}{q.valid_until && <> · hạn {String(q.valid_until instanceof Date ? q.valid_until.toISOString().slice(0, 10) : q.valid_until)}</>}
              {" "}· PDF bản duyệt: {q.pdfs > 0 ? `${q.pdfs} tệp` : "chưa có"}
              {["approved", "sent", "accepted"].includes(q.status) && can(u.role, "approval.decide.price_commit") && (
                <form action={uploadQuotePdf} style={{ display: "inline-flex", gap: 6, marginLeft: 6, flexWrap: "wrap" }}>
                  <Hidden name="quote_id" value={q.id} /><Hidden name="back" value={`/crm/leads/${id}`} />
                  <input type="file" name="pdf" accept="application/pdf" required aria-label="PDF báo giá đã duyệt" />
                  <button className="small ghost">Lưu PDF bản đã duyệt</button>
                </form>)}
            </li>))}</ul>}
          <p className="muted">Mọi báo giá gửi khách phải có ở đây, kể cả báo giá lập ngoài KMC. Sales giảm tối đa theo ngưỡng; quá ngưỡng cần CEO hoặc anh Giang duyệt.</p>
        </section>
      </div>

      {d.convs.map(({ conv, msgs, files }) => (
        <section className="card" key={conv.id} id="chat">
          <h2>Chat · {conv.channel === "messenger" ? "Messenger" : conv.channel === "zalo" ? `Zalo · ${conv.owner_name ?? "Sales"}` : conv.channel}</h2>
          <ZaloConvPanel conv={conv} back={`/crm/leads/${id}`} canEdit={u.role === "ceo" || u.role === "admin" || conv.owner_user_id === u.userId} leads={d.leads} currentLead={id} />
          <SalesChat conv={conv as ChatConv} msgs={msgs as ChatMsg[]} files={files as ChatFile[]} back={`/crm/leads/${id}`} canSend={u.role === "ceo" || (u.role === "sales" && (d.own || d.mgr))} />
        </section>))}

      {d.mgr && (d.dupCands.length > 0 || d.children.length > 0) && (
        <section className="card">
          <h2>Hồ sơ trùng</h2>
          {d.dupCands.length > 0 && (
            <form action={crmMerge} className="stack">
              <Hidden name="primary" value={id} />
              <p className="muted" style={{ margin: 0 }}>Cùng số điện thoại/email với khách này. Gộp = chuyển hội thoại về hồ sơ này, không xóa dữ liệu, bỏ gộp được.</p>
              {d.dupCands.map((x) => <label key={x.id} className="check"><input type="checkbox" name="secondary" value={x.id} /> <Link href={`/crm/leads/${x.id}`}>{x.contact_name ?? "(chưa rõ tên)"}</Link> <span className="muted">· {x.contact_phone ?? x.contact_email} · {STAGE_LABEL[x.stage]} · tạo {fmtDateTime(x.created_at)}</span></label>)}
              <button className="small">Gộp các hồ sơ đã chọn vào hồ sơ này</button>
            </form>)}
          {d.children.length > 0 && <ul className="list">{d.children.map((x) => (
            <li key={x.id}>Đã gộp: {x.contact_name ?? "(chưa rõ tên)"} <span className="muted">· {x.contact_phone ?? ""}</span>
              <form action={crmUnmerge} style={{ display: "inline" }}><Hidden name="id" value={x.id} /> <button className="small ghost">Bỏ gộp</button></form></li>))}</ul>}
        </section>)}

      <section className="card">
        <h2>Lịch sử trao đổi (mọi kênh)</h2>
        {d.tl.length === 0 ? <p className="muted">Chưa có.</p> : <ul className="tl">{d.tl.map((x, i) => (
          <li key={i} className={x.kind === "message" ? x.dir ?? "" : x.kind}>
            <div><b>{x.title}</b> <span className="muted">{fmtDateTime(x.at)}{x.status && x.kind !== "message" ? ` · ${x.statusVi ?? TASK_ST[x.status]?.[0] ?? x.status}` : x.status && x.status !== "sent" && x.status !== "received" ? ` · ${x.status === "pending_approval" ? "chờ duyệt" : x.status}` : ""}{x.who && x.kind === "event" ? ` · ${x.who}` : ""}</span></div>
            {x.body && <div className="body">{x.body.length > 600 ? x.body.slice(0, 600) + "…" : x.body}</div>}
          </li>))}</ul>}
      </section>
    </>
  );
}
