/* Sales Workspace (17/12/2026) — các vùng giao diện của /sales: KPI, tóm tắt, hàng đợi, hội thoại, hồ sơ khách.
   Server components: chỉ hiển thị dữ liệu đã tải + form gọi server action có sẵn (duyệt/từ chối/gửi/đổi chế độ/duyệt báo giá).
   Nút bị chặn luôn kèm lời giải thích; cổng thật nằm ở server + DB. */
import Link from "next/link";
import type { ReactNode } from "react";
import { Hidden } from "@/components/ui";
import { fmtVnd, fmtDateTime } from "@/lib/util";
import { gradeOf } from "@/core/crm/score";
import { CUSTOMER_TYPE_VI } from "@/crm/customers";
import { STAGE_LABEL } from "@/core/leads";
import { SLOT_VI, SLOTS, type Profile, type Slot } from "@/v41/profile";
import { draftBlockers, composerBlockers, type RuleCtx } from "@/v41/workspace_rules";
import { TABS, SORTS, filterQuery, type QueueFilters, type QueueRow, type TabCounts, type SalesKpis } from "@/v41/workspace";
import { approveSalesMessage, rejectSalesMessage, setSalesMode, setPilotSend, sendHumanReply, approveSalesQuote } from "@/app/actions/sales";
import { ZaloConvPanel, type PanelConv } from "@/components/ZaloConvPanel";
import { createZaloLead, setZaloLead } from "@/app/actions/zalo";
import { QueueSearch, RowPending, ChatScroll, ComposerField, FillComposerButton, ProfileToggle, ProfileClose, KeepSelectedVisible } from "./client";
import { MODE, MODE_SHORT, STAGE, ROUTE, CHANNEL, LOAI_KHACH_VI, MSG_STATUS, LY_DO, ago, hm, dayKey } from "./labels";

/* eslint-disable @typescript-eslint/no-explicit-any -- hàng DB động (pg), kiểu chi tiết ở src/v41/workspace.ts */
type Row = Record<string, any>;

// ---------------------------------------------------------------- KPI
function Kpi({ label, value, sub, how, href, tone, current }: { label: string; value: ReactNode; sub: ReactNode; how: string; href?: string; tone?: "bad" | "warn" | "na"; current?: boolean }) {
  const body = <><span className="sw-kpi-label">{label}</span><strong className={tone ? `t-${tone}` : ""}>{value}</strong><small>{sub}</small></>;
  return href
    ? <Link href={href} scroll={false} prefetch={false} className={`sw-kpi link${current ? " on" : ""}`} aria-current={current ? "true" : undefined} title={how}>{body}</Link>
    : <div className="sw-kpi" title={how}>{body}</div>;
}

export function KpiStrip({ k, f }: { k: SalesKpis; f: QueueFilters }) {
  const tab = (t: string) => `/sales${filterQuery({ ...f, tab: t as QueueFilters["tab"], limit: 60 })}`;
  return (
    <section className="sw-kpis" aria-label="Chỉ số bán hàng">
      <Kpi label="Hội thoại mới · 7 ngày" value={k.new7} sub="Mọi kênh" how="Số hội thoại tạo trong 7 ngày qua (mọi kênh, trong phạm vi bạn được xem)." href={`/sales${filterQuery({ ...f, tab: "all", sort: "recent", limit: 60 })}`} />
      <Kpi label="Cần Sales nhận" value={k.need_sales} sub={`Sales đang giữ ${k.held_by_sales}`} how="AI đã chuyển người (chế độ Sales tiếp quản) nhưng chưa có Sales nhận. 'Đang giữ' = mọi hội thoại Sales tiếp quản còn mở." href={tab("need_sales")} current={f.tab === "need_sales"} tone={k.need_sales > 0 ? "warn" : undefined} />
      <Kpi label="Quá hạn" value={k.late} sub="Việc + hạn chăm sóc" how="Hội thoại còn mở có việc tiếp theo đã quá hạn, hoặc hạn chăm sóc CRM trước hôm nay (cùng cách CRM đếm)." href={tab("late")} current={f.tab === "late"} tone={k.late > 0 ? "bad" : undefined} />
      <Kpi label="Tin chờ duyệt" value={k.drafts_pending} sub={k.drafts_blocked > 0 ? `${k.drafts_blocked} tin bị chặn` : "Không tin bị chặn"} how="Tin trả lời khách (nháp AI hoặc Sales soạn) đang chờ người có thẩm quyền duyệt; tin bị chặn cần sửa hoặc bỏ." href={tab("approval")} current={f.tab === "approval"} tone={k.drafts_pending > 0 ? "warn" : undefined} />
      <Kpi label="Báo giá gửi · 30 ngày" value={k.quotes_sent_30d} sub={`${k.quotes_pending} chờ duyệt`} how="Báo giá trạng thái đã gửi hoặc khách đồng ý, gửi trong 30 ngày qua." />
      <Kpi label="Doanh số tháng" value={k.revenue_month === null ? "Chưa xác định" : fmtVnd(k.revenue_month)} tone={k.revenue_month === null ? "na" : undefined}
        sub={k.revenue_month === null ? "Chưa có đơn xác nhận" : "Đơn xác nhận, tháng này"} how="Tổng doanh thu đơn hàng đã xác nhận trong CRM, tháng hiện tại (giờ Việt Nam). Chưa có đơn nào trong hệ thống → chưa xác định." href="/crm/leads" />
    </section>
  );
}

// ---------------------------------------------------------------- Hàng đợi
const rowHref = (f: QueueFilters, id: string) => `/sales${filterQuery(f, { c: id })}`;

function RowChips({ r }: { r: QueueRow }) {
  const chips: ReactNode[] = [];
  if (r.waiting) chips.push(<span key="w" className="sw-st amber">Chờ trả lời</span>);
  if (r.late) chips.push(<span key="l" className="sw-st red">Quá hạn</span>);
  if (r.need_sales) chips.push(<span key="n" className="sw-st blue">Cần Sales nhận</span>);
  if (r.drafts_pending + r.quotes_pending > 0) chips.push(<span key="a" className="sw-st amber">Chờ duyệt{r.drafts_pending + r.quotes_pending > 1 ? ` ${r.drafts_pending + r.quotes_pending}` : ""}</span>);
  if (r.drafts_blocked > 0) chips.push(<span key="b" className="sw-st red">Nháp bị chặn</span>);
  if (r.waiting && r.out_window) chips.push(<span key="w24" className="sw-st gray" title="Quá 24 giờ từ tin cuối của khách: Messenger không cho nhắn, gọi điện hoặc Zalo">Ngoài 24h</span>);
  if (r.ly_do && !["can_sales_nhan", "den_han", "thieu_thong_tin"].includes(r.ly_do)) chips.push(<span key="ly" className={`sw-st ${r.ly_do === "nguy_co_mat" ? "red" : "gray"}`}>{LY_DO[r.ly_do] ?? r.ly_do}</span>);
  if (r.opted_out) chips.push(<span key="o" className="sw-st red">Ngừng liên hệ</span>);
  if (r.work_scope === "excluded") chips.push(<span key="x" className="sw-st gray">Ngoài công việc</span>);
  if (["won", "lost"].includes(r.stage)) chips.push(<span key="s" className={`sw-st ${r.stage === "won" ? "green" : "gray"}`}>{STAGE[r.stage]}</span>);
  return <>{chips.slice(0, 2)}{chips.length > 2 && <span className="sw-st gray" title="Còn trạng thái khác — mở hội thoại để xem">+{chips.length - 2}</span>}</>;
}

export function QueuePane({ rows, counts, f, selected, selectedLead, owners, mgr }: { rows: QueueRow[]; counts: TabCounts; f: QueueFilters; selected: string | null; selectedLead?: string | null; owners: { id: string; full_name: string }[]; mgr: boolean }) {
  // Khách nhiều kênh chỉ có 1 dòng: đang xem kênh khác của cùng khách thì vẫn đánh dấu dòng đó.
  const isSel = (r: QueueRow) => r.id === selected || (!!selectedLead && r.lead_id === selectedLead);
  const selRow = rows.find(isSel)?.id ?? selected;
  const total = counts[f.tab];
  const advanced = [f.owner, f.mode, f.stage].filter(Boolean).length + (f.sort !== "priority" ? 1 : 0);
  const now = Date.now();
  return (
    <section className="sw-queue" aria-label="Hàng đợi xử lý">
      <h2 className="sr-only">Hàng đợi xử lý</h2>
      <nav className="sw-tabs" aria-label="Lọc theo việc">
        {TABS.map((t) => (
          <Link key={t.key} href={`/sales${filterQuery({ ...f, tab: t.key, limit: 60 }, { c: selected })}`} scroll={false} prefetch={false} title={t.label}
            className={f.tab === t.key ? "on" : ""} aria-current={f.tab === t.key ? "page" : undefined}>
            {t.short ?? t.label} <b className={t.key !== "all" && counts[t.key] > 0 ? (t.key === "late" ? "red" : "amber") : ""}>{counts[t.key]}</b>
          </Link>))}
      </nav>
      <div className="sw-filters">
        <QueueSearch q={f.q} channel={f.channel} />
        <details className="sw-adv">
          <summary aria-label="Bộ lọc nâng cao">Lọc{advanced ? ` (${advanced})` : ""}</summary>
          <form className="sw-adv-panel" action="/sales" method="get">
            {f.tab !== "all" && <Hidden name="tab" value={f.tab} />}{f.q && <Hidden name="q" value={f.q} />}{f.channel && <Hidden name="ch" value={f.channel} />}
            {selected && <Hidden name="c" value={selected} />}
            <label>Người phụ trách<select name="owner" defaultValue={f.owner}>
              <option value="">Tất cả</option><option value="me">Của tôi</option><option value="none">Chưa giao</option>
              {mgr && owners.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}
            </select></label>
            <label>Chế độ<select name="mode" defaultValue={f.mode}><option value="">Tất cả</option>{Object.entries(MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Giai đoạn<select name="stage" defaultValue={f.stage}><option value="">Tất cả</option>{Object.entries(STAGE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Sắp xếp<select name="sort" defaultValue={f.sort}>{SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
            <div className="sw-adv-acts"><Link href={`/sales${filterQuery({ ...f, owner: "", mode: "", stage: "", sort: "priority" }, { c: selected })}`} prefetch={false}>Bỏ lọc</Link><button className="small primary" type="submit">Áp dụng</button></div>
          </form>
        </details>
      </div>
      <ul className="sw-results" aria-label="Danh sách khách">
        {rows.length === 0 && <li className="sw-empty">
          {f.q || f.channel || advanced ? <>Không có hội thoại khớp bộ lọc. <Link href={`/sales${filterQuery({ ...f, q: "", channel: "", owner: "", mode: "", stage: "" })}`} prefetch={false}>Bỏ lọc</Link></>
            : f.tab === "all" ? "Chưa có hội thoại. Messenger đồng bộ mỗi phút; Zalo cần nick đã kết nối."
            : `Không có hội thoại ở mục “${TABS.find((t) => t.key === f.tab)?.label}”. Tốt!`}
        </li>}
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={rowHref(f, r.id)} scroll={false} prefetch={false} className={`sw-item${isSel(r) ? " sel" : ""}`} aria-current={isSel(r) ? "true" : undefined} data-row={r.id}>
              <span className="sw-item-top"><span className="sw-item-name">{r.display_name ?? r.company ?? "Khách"}</span><span className="sw-item-time" title={fmtDateTime(r.last_at ?? r.last_inbound_at)}>{ago(r.last_at ?? r.last_inbound_at, now)}</span></span>
              <span className="sw-item-sub"><span className="sw-ch">{CHANNEL[r.channel] ?? r.channel}{r.other_channels?.length ? ` + ${r.other_channels.map((x) => CHANNEL[x] ?? x).join(" + ")}` : r.other_convs > 0 ? ` +${r.other_convs}` : ""}</span><RowChips r={r} /><span className="sw-mode">{MODE_SHORT[r.mode]}</span></span>
              <span className="sw-preview">{r.last_body ? <>{r.last_dir === "in" ? "Khách: " : r.last_author === "system" ? "Hệ thống: " : "Đã gửi: "}{r.last_body}</> : r.need ?? r.next_action ?? "Chưa có tin"}</span>
              {(r.owner_name || r.care_open > 0) && <span className="sw-item-foot">{r.owner_name ? `Phụ trách: ${r.owner_name}` : ""}{r.care_open > 0 ? `${r.owner_name ? " · " : ""}${r.care_open} việc chăm sóc` : ""}</span>}
              <RowPending />
            </Link>
          </li>))}
      </ul>
      <KeepSelectedVisible id={selRow} />
      <div className="sw-queue-foot">
        <span>Hiển thị {rows.length}/{total}</span>
        {rows.length < total && <Link href={`/sales${filterQuery({ ...f, limit: Math.min(300, f.limit + 60) }, { c: selected })}`} scroll={false} prefetch={false}>Xem thêm</Link>}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- Hội thoại
export interface Perm { role: string; isApprover: boolean; isCeo: boolean; canWrite: boolean; canPrice: boolean; showAiMeta: boolean; canMode: boolean; canEditZalo: boolean }

const authorOf = (m: Row, channel: string) =>
  m.direction === "in" ? "Khách" : m.author_ref?.startsWith("meta:") ? "Meta (tự động)" : m.author_kind === "sales_ai" ? "Sales AI"
    : m.author_kind === "system" ? "Báo giá" : channel === "zalo" ? "Sales (Zalo điện thoại)" : m.author_ref === "page:inbox" ? "Nhân viên (trên trang)" : "Kavix";

function Bubble({ m, channel, files, showCh }: { m: Row; channel: string; files: Row[]; showCh?: boolean }) {
  const out = m.direction === "out";
  const ch = showCh ? <span className={`sw-chtag ch-${channel}`}>{CHANNEL[channel] ?? channel}</span> : null;
  const cls = !out ? "in" : m.author_ref?.startsWith("meta:") ? "meta" : m.status === "sent" ? "sent" : ["failed", "blocked"].includes(m.status) ? "fail" : "wait";
  if (cls === "meta") return <div className="sw-sys" id={`m-${m.id}`}>{ch}{authorOf(m, channel)} · {hm(m.platform_at)}: {m.body}</div>;
  return (
    <div className={`sw-b ${cls}${m.author_kind === "sales_ai" ? " ai" : ""}`} id={`m-${m.id}`}>
      <div className="sw-b-meta">{ch}{authorOf(m, channel)} · {hm(m.platform_at)}{MSG_STATUS[m.status] ? <> · <span className="sw-b-st">{MSG_STATUS[m.status]}</span></> : null}</div>
      <div className="sw-b-body">{m.body}</div>
      {files.filter((x) => x.message_id === m.id).map((x) => (
        <div key={x.id} className="sw-b-file">
          {x.fetch_status === "stored" ? <a href={`/api/sales/files/${x.id}`} target="_blank" rel="noopener">{x.kind === "image" ? "Xem ảnh" : `Mở ${x.file_name ?? "tệp"}`}</a> : <span>{x.file_name ?? x.kind}: {x.fetch_status}</span>}
          {x.kind === "pdf" && x.version_check !== "none" && <b> · {x.version_check === "verified" ? "Đúng bản báo giá đã duyệt" : x.version_check === "mismatch" ? "KHÁC bản báo giá đã duyệt" : "Chưa xác minh phiên bản"}{x.quote_ref ? ` (${x.quote_ref})` : ""}</b>}
        </div>))}
      {m.original_body && <details className="sw-b-more"><summary>Bản AI gốc (trước khi sửa)</summary><div>{m.original_body}</div></details>}
      {m.block_reason && m.status !== "sent" && <div className="sw-b-why">{m.block_reason}</div>}
    </div>
  );
}

function Blockers({ list, id, tone }: { list: string[]; id?: string; tone: "bad" | "warn" }) {
  if (!list.length) return null;
  return <div className={`sw-note ${tone}`} id={id} role={tone === "bad" ? "alert" : "note"}>{list.map((x, i) => <div key={i}>{x}</div>)}</div>;
}

export function ConversationPane({ d, p, rc, back, mobileBack, drafting, hrefFor }: {
  d: { conv: Row; msgs: Row[]; files: Row[]; quotes: Row[]; others: Row[]; hiddenOthers: Row[]; merged: boolean };
  p: Perm; rc: RuleCtx; back: string; mobileBack: string; drafting: boolean; hrefFor: (convId: string, kv?: "one" | "all") => string;
}) {
  const { conv, msgs, files, quotes, merged } = d;
  const own = (m: Row) => !m.conversation_id || m.conversation_id === conv.id;
  const pending = msgs.filter((m) => own(m) && m.direction === "out" && ["pending_approval", "blocked"].includes(m.status)).reverse();
  const history = msgs.filter((m) => !(own(m) && m.direction === "out" && ["pending_approval", "blocked"].includes(m.status)));
  const multi = d.others.length > 0 || d.hiddenOthers.length > 0;
  // "Tất cả kênh" mở trên hội thoại Messenger (kênh KMC trả lời được, có nháp chờ duyệt) nếu khách có; Zalo chỉ đọc trong KMC.
  const allId = conv.channel === "messenger" ? conv.id : (d.others.find((o) => o.channel === "messenger")?.id ?? conv.id);
  const comp = composerBlockers(conv as never, { ...rc, canWrite: p.canWrite });
  let lastDay = "";
  return (
    <section className="sw-chat" aria-label="Hội thoại">
      <header className="sw-chat-head">
        <Link href={mobileBack} className="sw-back" scroll={false} prefetch={false} aria-label="Quay lại hàng đợi">←</Link>
        <div className="sw-chat-title">
          <h2>{conv.display_name ?? "Khách"}</h2>
          <div className="sw-chat-sub">
            <span>{CHANNEL[conv.channel] ?? conv.channel}</span><span>{STAGE[conv.stage] ?? conv.stage}</span>
            <span className={`sw-st ${conv.mode === "human" ? "blue" : conv.mode === "paused" ? "gray" : "green"}`}>{MODE[conv.mode]}</span>
            <span>Phụ trách: {conv.owner_name ?? "chưa giao"}</span>
          </div>
        </div>
        <div className="sw-chat-acts">
          {p.canMode && (["human", "supervised", "paused"] as const).filter((m) => m !== conv.mode).map((m) => (
            <form key={m} action={setSalesMode}><Hidden name="c" value={conv.id} /><Hidden name="mode" value={m} /><Hidden name="back" value={back} />
              <button className={`small${m === "human" ? "" : " ghost"}`}>{m === "supervised" ? "Giao lại AI soạn" : m === "human" ? "Tôi tiếp quản" : "Tạm dừng"}</button></form>))}
          <ProfileToggle target="sw-main" />
        </div>
      </header>
      {multi && (
        <nav className="sw-chtabs" aria-label="Kênh của cùng khách">
          {d.others.length > 0 && <Link href={hrefFor(allId, "all")} prefetch={false} scroll={false} className={merged ? "on" : ""} aria-current={merged ? "page" : undefined}>Tất cả kênh</Link>}
          <Link href={hrefFor(conv.id, "one")} prefetch={false} scroll={false} className={merged ? "" : "on"} aria-current={merged ? undefined : "page"}>{CHANNEL[conv.channel] ?? conv.channel}</Link>
          {d.others.map((o) => <Link key={o.id} href={hrefFor(o.id, "one")} prefetch={false} scroll={false}>{CHANNEL[o.channel] ?? o.channel}</Link>)}
          {d.hiddenOthers.map((o, i) => <span key={i} className="off" title="Chat Zalo của nick người khác: chỉ CEO, Quản trị hoặc người giữ nick xem được">{CHANNEL[o.channel] ?? o.channel} · nick {o.owner_name ?? "Sales khác"}</span>)}
        </nav>)}
      {conv.mode === "human" && conv.handover_reason && !conv.opted_out && <div className="sw-banner warn"><b>Sales tiếp quản:</b> {conv.handover_reason}</div>}
      {rc.killSwitch && <div className="sw-banner bad" role="alert">Kill switch đang bật: không gửi tin ra ngoài.</div>}
      <ChatScroll convId={conv.id} count={msgs.length}>
        {history.length === 0 ? <p className="sw-empty">Chưa có tin nhắn.</p> : history.map((m) => {
          const day = dayKey(m.platform_at);
          const sep = day !== lastDay ? <div className="sw-day" key={`d-${m.id}`}><span>{day}</span></div> : null;
          lastDay = day;
          if (m.author_kind === "sales_ai" && ["superseded", "rejected"].includes(m.status)) return [sep,
            <details key={m.id} className="sw-old" id={`m-${m.id}`}><summary>Nháp AI · {MSG_STATUS[m.status]} · {hm(m.platform_at)}</summary><div className="sw-b-body">{m.body}</div>{m.block_reason && <div className="sw-b-why">{m.block_reason}</div>}</details>];
          return [sep, <Bubble key={m.id} m={m} channel={m.channel ?? conv.channel} files={files} showCh={merged} />];
        })}
      </ChatScroll>

      {(pending.length > 0 || quotes.length > 0) && (
        <div className="sw-review" aria-label="Chờ duyệt">
          {pending.map((m) => {
            const b = draftBlockers(conv as never, m as never, rc);
            const hid = `blk-${m.id}`;
            const fid = `ap-${m.id}`;
            const humanOwns = m.author_kind === "sales_ai" && conv.mode === "human";
            return (
              <div key={m.id} className="sw-draft">
                <div className="sw-draft-head">
                  <b>{m.author_kind === "sales_ai" ? "Nháp AI" : "Tin Sales chờ CEO duyệt"}</b>
                  <span className={`sw-st ${m.status === "blocked" ? "red" : b.hard.length ? "gray" : "amber"}`}>{m.status === "blocked" ? "Bị chặn bởi kiểm tra" : b.hard.length ? "Không duyệt được" : "Chờ duyệt"}</span>
                  <span className="sw-muted">{ago(m.created_at, rc.now)} trước</span>
                  {p.showAiMeta && m.ai_meta?.model && <span className="sw-muted sw-aimeta" title="Hiệu quả AI (chỉ CEO/quản trị thấy)">{m.ai_meta.model}{m.ai_meta.cost_vnd != null ? ` · ${Math.round(Number(m.ai_meta.cost_vnd))} đ` : ""}</span>}
                </div>
                {m.cau_khach && <div className="sw-draft-q" title={m.cau_khach}>Trả lời: “{m.cau_khach}”</div>}
                {m.block_reason && <div className="sw-note bad">{m.block_reason}</div>}
                {(m.ai_meta?.guard?.warnings ?? []).length > 0 && <div className="sw-note warn">Lưu ý: {m.ai_meta.guard.warnings.join("; ")}</div>}
                <Blockers list={b.hard} id={hid} tone="bad" />
                <Blockers list={b.soft} tone="warn" />
                {b.hard.length === 0 ? (
                  <form action={approveSalesMessage} className="sw-draft-form" id={fid}>
                    <Hidden name="id" value={m.id} /><Hidden name="c" value={conv.id} /><Hidden name="back" value={back} />
                    <textarea name="body" defaultValue={m.body} rows={2} aria-label="Nội dung gửi khách (sửa được trước khi duyệt)" />
                  </form>
                ) : <div className="sw-draft-body">{m.body}</div>}
                <div className="sw-draft-acts">
                  {b.hard.length === 0
                    ? <button className="small primary" type="submit" form={fid}>{b.soft.length ? "Duyệt (lưu, chưa gửi)" : "Duyệt & gửi"}</button>
                    : humanOwns && comp.hard.length === 0 ? <FillComposerButton text={m.body} />
                    : <button className="small" type="button" disabled aria-describedby={hid}>Không duyệt được</button>}
                  {p.isApprover && (
                    <form action={rejectSalesMessage} className="sw-reject">
                      <Hidden name="id" value={m.id} /><Hidden name="c" value={conv.id} /><Hidden name="back" value={back} />
                      <input name="note" required maxLength={500} placeholder="Lý do bỏ (để AI học)" aria-label="Lý do từ chối bản nháp"
                        defaultValue={humanOwns ? "Sales đã tiếp quản, tự trả lời" : ""} />
                      <button className="small ghost" type="submit">{humanOwns ? "Bỏ nháp" : "Từ chối"}</button>
                    </form>)}
                </div>
              </div>);
          })}
          {quotes.map((q) => (
            <div key={q.id} className="sw-draft quote">
              <div className="sw-draft-head"><b>Báo giá {q.quote_ref}</b><span className="sw-st amber">Báo giá chờ duyệt</span><span className="sw-muted">cần {q.required_role} duyệt</span></div>
              <div className="sw-draft-q">{(q.items as { sku: string; qty: number; unit_price: number }[]).map((x) => `${x.sku} × ${x.qty} @ ${fmtVnd(x.unit_price)}`).join("; ")}</div>
              <div className="sw-draft-acts">
                <b>{fmtVnd(q.amount_vnd)}</b><span className="sw-muted">hạn {String(q.valid_until ?? "").slice(0, 10) || "chưa xác định"} · {q.computed_by === "policy_engine" ? "tính theo chính sách" : "Sales định giá"}</span>
                {p.canPrice
                  ? <form action={approveSalesQuote}><Hidden name="id" value={q.id} /><Hidden name="c" value={conv.id} /><Hidden name="back" value={back} /><button className="small primary">Duyệt báo giá</button></form>
                  : <span className="sw-muted">Bạn không có quyền duyệt báo giá</span>}
              </div>
            </div>))}
        </div>)}

      {comp.hard.length > 0 ? (
        <div className="sw-composer locked" id="composer-why" role="note">
          <b>Không nhắn khách trong KMC:</b> {comp.hard.join(" ")}
          {d.others.filter((o) => o.channel === "messenger").slice(0, 1).map((o) => <> <Link key={o.id} href={hrefFor(o.id, merged ? "all" : "one")} prefetch={false} scroll={false}>Trả lời qua Messenger →</Link></>)}
        </div>
      ) : (
        <form action={sendHumanReply} className="sw-composer">
          <Hidden name="c" value={conv.id} /><Hidden name="back" value={back} />
          <div className="sw-composer-row">
            <ComposerField convId={conv.id} disabled={false} placeholder={`${multi ? `Trả lời qua ${CHANNEL[conv.channel] ?? conv.channel} — ` : "Nhập trả lời khách — "}${p.isApprover ? "bạn soạn = bạn duyệt (Ctrl+Enter để gửi)" : "tin sẽ chờ CEO duyệt"}`} />
            <button className="primary" type="submit">{p.isApprover ? "Gửi" : "Trình duyệt"}</button>
          </div>
          {(comp.soft.length > 0 || (drafting && conv.mode !== "human")) && <div className="sw-composer-hint">{[...comp.soft, ...(drafting && conv.mode !== "human" ? ["AI đang soạn nháp cho hội thoại này."] : [])].join(" ")}</div>}
        </form>
      )}
    </section>
  );
}

export function NoConversation({ msg }: { msg: string }) {
  return <section className="sw-chat sw-chat-empty" aria-label="Hội thoại"><div className="sw-empty"><b>{msg}</b><div>Chọn một khách ở hàng đợi bên trái để xem hội thoại, hồ sơ và việc cần duyệt.</div></div></section>;
}

// ---------------------------------------------------------------- Hồ sơ khách
const NA = <span className="sw-na">Chưa xác định</span>;
function Val({ p, k, fallback }: { p: Profile; k: Slot; fallback?: string | null }) {
  const v = p[k];
  if (v) return <>{k === "loai_khach" ? LOAI_KHACH_VI[v.v] ?? v.v : v.v}{v.s !== "confirmed" && <span className="sw-guess" title="AI suy luận từ hội thoại, chưa được khách xác nhận"> suy luận</span>}</>;
  return fallback ? <>{fallback}</> : NA;
}
function F({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <div className={`sw-f${wide ? " wide" : ""}`}><dt>{label}</dt><dd>{children}</dd></div>;
}

export function ProfilePane({ d, p, rc, back, ai, chSend, zleads, lk, lkRes }: { d: { conv: Row; care: Row[]; others: Row[]; zaloSame: Row[] }; p: Perm; rc: RuleCtx; back: string; ai: Row; chSend: boolean; zleads: Row[]; lk: string; lkRes: Row[] }) {
  const c = d.conv;
  const pr = (c.profile ?? {}) as Profile;
  const grade = gradeOf(c.lead_score);
  const careLate = c.next_care_at && c.care_mode !== "paused" && new Date(c.next_care_at).getTime() < rc.now;
  const actLate = c.next_action_at && new Date(c.next_action_at).getTime() < rc.now;
  return (
    <aside className="sw-profile" id="sw-profile" aria-label="Thông tin khách hàng">
      <div className="sw-pane-head"><h2>Thông tin khách hàng</h2><ProfileClose /></div>
      <div className="sw-profile-body">
        <div className="sw-chips">
          {grade ? <span className={`sw-st ${grade === "A" ? "green" : grade === "B" ? "amber" : "gray"}`}>Hạng {grade} · {c.lead_score} điểm</span> : <span className="sw-st gray">Chưa chấm điểm</span>}
          <span className="sw-st blue">{STAGE[c.stage] ?? c.stage}</span>
          {c.lead_stage && <span className="sw-st gray" title="Giai đoạn cơ hội trong CRM">CRM: {STAGE_LABEL[c.lead_stage] ?? c.lead_stage}</span>}
        </div>
        <dl className="sw-kv">
          <F label="Người liên hệ"><Val p={pr} k="ten_khach" fallback={c.lead_contact ?? c.display_name} /></F>
          <F label="Sales phụ trách">{c.owner_name ?? c.crm_owner_name ?? NA}</F>
          <F label="Công ty"><Val p={pr} k="ten_cong_ty" fallback={c.company} /></F>
          <F label="Điện thoại"><Val p={pr} k="so_dien_thoai" fallback={c.lead_phone} /></F>
          <F label="Loại khách">{pr.loai_khach ? <Val p={pr} k="loai_khach" /> : c.lead_segment ? CUSTOMER_TYPE_VI[c.lead_segment] ?? c.lead_segment : NA}</F>
          <F label="Kênh">{CHANNEL[c.channel] ?? c.channel}{d.others.length > 0 && <> · {d.others.map((o) => <Link key={o.id} href={`/sales?c=${o.id}`} prefetch={false}>{CHANNEL[o.channel] ?? o.channel}</Link>).reduce((a: ReactNode[], x, i) => (i ? [...a, ", ", x] : [x]), [])}</>}</F>
          <F label="Chế độ">{MODE[c.mode]}</F>
          <F label="Tương tác cuối">{c.last_inbound_at ? `${ago(c.last_inbound_at, rc.now)} trước` : NA}</F>
        </dl>

        <h3>Nhu cầu</h3>
        <dl className="sw-kv">
          <F label="Chủng loại" wide><Val p={pr} k="san_pham" fallback={c.product_interest ?? c.lead_need} /></F>
          <F label="Quy cách"><Val p={pr} k="quy_cach" /></F>
          <F label="Số lượng"><Val p={pr} k="so_luong" fallback={c.qty_estimate} /></F>
          <F label="Thời điểm lấy hàng"><Val p={pr} k="thoi_diem_lay_hang" /></F>
          <F label="Dự án"><Val p={pr} k="du_an" fallback={c.project_name} /></F>
          <F label="Đối chiếu giá" wide>{ROUTE[c.pricing_route] ?? NA}</F>
        </dl>
        {c.summary && <div className="sw-summary"><span className="sw-guess">AI tóm tắt · suy luận</span> {c.summary}</div>}

        <h3>Việc tiếp theo</h3>
        <div className="sw-next">
          {c.next_action ? <div>{c.next_action}{c.next_action_at && <> · <span className={actLate ? "t-bad" : ""}>hạn {fmtDateTime(c.next_action_at)}</span></>}{actLate && <span className="sw-st red">Quá hạn</span>}</div> : <div className="sw-na">Chưa có việc tiếp theo</div>}
          {c.next_care_at && <div>Hạn chăm sóc CRM: <span className={careLate ? "t-bad" : ""}>{fmtDateTime(c.next_care_at)}</span>{careLate && <span className="sw-st red">Quá hạn chăm sóc</span>}</div>}
          {d.care.map((t) => <div key={t.id} className="sw-muted">Việc chăm sóc: {t.title} · hạn {fmtDateTime(t.due_at)}</div>)}
          {c.lead_id && <Link className="btn small" href={`/crm/leads/${c.lead_id}`} prefetch={false}>Mở hồ sơ CRM</Link>}
        </div>

        {d.zaloSame.length > 0 && (
          <div className="stack">
            <h3>Khách có Zalo chưa gắn</h3>
            <p className="sw-muted">Cuộc chat Zalo có số điện thoại trùng khách này. KMC không tự gộp: kiểm tra rồi bấm gắn.</p>
            {d.zaloSame.map((z) => z.can_open ? (
              <div key={z.id} className="sw-inline">
                <Link href={`/sales?c=${z.id}`} prefetch={false}>Zalo: {z.display_name ?? "Khách Zalo"}</Link>
                <form action={setZaloLead}><Hidden name="c" value={z.id} /><Hidden name="lead_id" value={c.lead_id} /><Hidden name="back" value={back} /><button className="small">Gắn cùng khách</button></form>
              </div>
            ) : <p key={z.id} className="sw-muted">Khách có Zalo với nick của {z.owner_name ?? "Sales khác"} (chưa gắn). Chỉ CEO, Quản trị hoặc người giữ nick xem và gắn được.</p>)}
          </div>)}

        {c.channel === "zalo" && (
          <>
            <h3>Zalo</h3>
            <ZaloConvPanel conv={c as PanelConv} back={back} canEdit={p.canEditZalo} leads={c.lead_id ? zleads as { id: string; label: string; stage: string }[] : []} currentLead={c.lead_id} insightsOnly />
            {!c.lead_id && (
              <div className="stack">
                <p className="sw-muted">Chưa gắn cơ hội CRM. KMC không tự gộp khách theo tên hiển thị: chọn cơ hội trùng số điện thoại hoặc tạo mới.</p>
                {zleads.map((l) => <form key={l.id} action={setZaloLead}><Hidden name="c" value={c.id} /><Hidden name="lead_id" value={l.id} /><Hidden name="back" value={back} /><button className="small ghost">Gắn vào: {l.label} · {l.stage}</button></form>)}
                {p.canEditZalo && (
                  <form method="get" action="/sales" className="sw-inline" role="search">
                    {[...new URLSearchParams(back.split("?")[1] ?? "")].filter(([k]) => k !== "lk").map(([k, val]) => <input key={k} type="hidden" name={k} value={val} />)}
                    <input name="lk" defaultValue={lk} placeholder="Tìm khách CRM: tên, công ty, SĐT" aria-label="Tìm khách CRM để gắn" maxLength={60} />
                    <button className="small ghost">Tìm</button>
                  </form>)}
                {p.canEditZalo && lk && lkRes.length === 0 && <p className="sw-muted">Không thấy khách CRM khớp “{lk}”.</p>}
                {p.canEditZalo && lkRes.map((l) => (
                  <form key={l.id} action={setZaloLead}><Hidden name="c" value={c.id} /><Hidden name="lead_id" value={l.id} /><Hidden name="back" value={back} />
                    <button className="small ghost">Gắn vào: {l.contact}{l.company && l.company !== l.contact ? ` · ${l.company}` : ""}{l.phone ? ` · ${l.phone}` : ""} · {(STAGE_LABEL as Record<string, string>)[l.stage] ?? l.stage}</button></form>))}
                <form action={createZaloLead} className="sw-inline"><Hidden name="c" value={c.id} /><input name="need" placeholder="Nhu cầu / công trình" aria-label="Nhu cầu" /><button className="small">Tạo cơ hội</button></form>
              </div>)}
          </>)}

        <h3>Chính sách AI</h3>
        <ul className="sw-policy">
          <li>AI soạn nháp: <b>{ai?.drafting === true ? "đang bật" : "đang tắt"}</b>{c.mode === "human" ? " · hội thoại do Sales giữ, AI không soạn" : ""}</li>
          <li>Gửi khách: {c.channel === "zalo" ? "Sales gửi trên Zalo điện thoại (KMC chỉ ghi nhận)" : chSend ? "kênh đã bật gửi; mỗi tin vẫn cần duyệt" : c.pilot_send ? "hội thoại thí điểm gửi thật; mỗi tin vẫn cần duyệt" : "chỉ tin CEO duyệt/CEO tự gõ được gửi"}</li>
          <li>Giá: AI không tự báo giá; nội dung có giá phải gắn báo giá đã duyệt.</li>
        </ul>
        {p.isCeo && c.channel !== "zalo" && (
          <form action={setPilotSend}><Hidden name="c" value={c.id} /><Hidden name="on" value={c.pilot_send ? "0" : "1"} /><Hidden name="back" value={back} />
            <button className="small ghost">{c.pilot_send ? "Tắt gửi thật hội thoại này" : "Cho gửi thật hội thoại này (thí điểm)"}</button></form>)}

        <details className="sw-more">
          <summary>Toàn bộ hồ sơ từ hội thoại</summary>
          <dl className="sw-kv">{SLOTS.filter((s) => pr[s]).map((s) => <F key={s} label={SLOT_VI[s]}><Val p={pr} k={s} /></F>)}</dl>
          {!SLOTS.some((s) => pr[s]) && <p className="sw-na">Chưa có thông tin trích từ hội thoại.</p>}
          {c.handover_reason && <p className="sw-muted">Lý do chuyển Sales: {c.handover_reason}</p>}
        </details>
      </div>
    </aside>
  );
}
