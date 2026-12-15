/* CRM — "Điều hành khách hàng" một màn hình (theo bản mẫu CEO 15/12/2026): tổng quan cơ hội + xếp hạng, tổng hợp theo Sales,
   lọc nhanh, bảng khách có điểm, ngăn chi tiết 4 tab (?open=<id>&tab=). Không cần JS phía trình duyệt: mọi lọc/mở là đường dẫn.
   Phạm vi: Sales chỉ khách được giao; quản lý kinh doanh/CEO thấy toàn bộ (kiểm ở server). */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { createLeadAction } from "@/app/actions/domain";
import { STAGE_LABEL } from "@/core/leads";
import { PROVINCES } from "@/core/dealer/provinces";
import { Flash, Empty, Hidden } from "@/components/ui";
import { GradeBadge } from "@/components/ScoreCard";
import { fmtVnd } from "@/lib/util";
import { CUSTOMER_TYPE_VI } from "@/crm/customers";
import {
  loadRows, applyFilters, summarize, matchQuick, channelOf, interactionDays, dueDays, stageGroup, sourceVi, isOpen,
  QUICK, STAGE_GROUPS, CHANNEL_VI, type Filters, type Row,
} from "@/crm/screen";
import { CustomerDrawer } from "./drawer";

type SP = Promise<Record<string, string | string[] | undefined>>;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const KEYS = ["q", "quick", "owner", "group", "type", "grade", "channel", "mode", "age", "sort", "page", "size"] as const;
const MODE_TAG: Record<string, [string, string]> = { auto: ["AI tự gửi", "ai"], approve: ["AI soạn · duyệt", "ai"], remind: ["AI nhắc lịch", ""], paused: ["Tạm dừng", "pause"] };
const CH_TONE: Record<string, string> = { zalo: "blue", fb: "purple", pending: "amber", none: "" };
const tr = (n: number) => (n >= 1e9 ? `${(n / 1e9).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tỷ` : n >= 1e6 ? `${Math.round(n / 1e6).toLocaleString("vi-VN")} tr` : fmtVnd(n));

function ageText(r: Row, now: number) {
  const d = interactionDays(r, now);
  return d === null ? "Chưa tương tác" : d === 0 ? "Hôm nay" : d === 1 ? "Hôm qua" : `${d} ngày trước`;
}
function dueBadge(r: Row, now: number) {
  if (r.stage === "opted_out") return <span className="cx-b">Từ chối liên hệ</span>;
  if (r.care_mode === "paused") return <span className="cx-b">Tạm dừng</span>;
  const d = dueDays(r, now);
  if (d === null) return <span className="cx-b">{r.care_stop_reason ? "Dừng" : "Chưa lên lịch"}</span>;
  if (d > 0) return <span className="cx-b red">Quá hạn {d} ngày</span>;
  if (d === 0) return <span className="cx-b amber">Hôm nay</span>;
  return <span className="cx-b">Còn {-d} ngày</span>;
}
const initials = (n: string | null) => (n ?? "?").replace(/\(.*?\)/g, "").trim().split(/\s+/).filter((w) => /^\p{L}/u.test(w)).slice(-2).map((w) => w[0]).join("").toUpperCase() || "?";

export default async function CustomersPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  const v = { userId: u.userId, role: u.role, orgId: u.orgId };
  const f: Filters = {
    q: s(sp.q).slice(0, 80), quick: s(sp.quick) || "all", owner: s(sp.owner), group: s(sp.group), type: s(sp.type), grade: s(sp.grade), channel: s(sp.channel),
    mode: s(sp.mode), age: s(sp.age), sort: s(sp.sort), page: Math.max(1, Number(s(sp.page)) || 1), size: [12, 24, 50, 100].includes(Number(s(sp.size))) ? Number(s(sp.size)) : 24,
  };
  const d = await db(u, (c) => loadRows(c, v));
  if (!d.scope.mgr) f.owner = "";
  const now = Date.now();
  const sum = summarize(d.rows, now);
  const list = applyFilters(d.rows, f, now);
  const pages = Math.max(1, Math.ceil(list.length / f.size));
  const page = Math.min(f.page, pages);
  const shown = list.slice((page - 1) * f.size, page * f.size);
  const quick = QUICK.filter((x) => !x.mgrOnly || d.scope.mgr);

  // Đường dẫn giữ bộ lọc hiện tại; over = đổi vài khóa (""/undefined = bỏ).
  const cur: Record<string, string> = {};
  for (const k of KEYS) { const val = k === "page" ? (page > 1 ? String(page) : "") : k === "size" ? (f.size !== 24 ? String(f.size) : "") : String((f as unknown as Record<string, unknown>)[k] ?? ""); if (val && !(k === "quick" && val === "all")) cur[k] = val; }
  const href = (over: Record<string, string | undefined> = {}, keepOpen = false) => {
    const p = new URLSearchParams();
    const m = { ...cur, ...(keepOpen ? { open: s(sp.open), tab: s(sp.tab), ch: s(sp.ch) } : {}), ...over };
    for (const [k, val] of Object.entries(m)) if (val) p.set(k, val);
    const qs = p.toString();
    return `/crm/leads${qs ? "?" + qs : ""}`;
  };
  const reset = (over: Record<string, string>) => { const p = new URLSearchParams(over); return `/crm/leads?${p.toString()}`; };
  const openId = /^[0-9a-f-]{36}$/.test(s(sp.open)) ? s(sp.open) : "";
  const filtered = KEYS.some((k) => k !== "page" && k !== "size" && k !== "sort" && cur[k]);
  const salesOwner = d.scope.salesOnly ? d.rows[0]?.owner_name ?? u.fullName : null;

  return (
    <div className="cx">
      <Flash sp={sp} />
      <div className="cx-head">
        <div><h1>Điều hành khách hàng</h1>
          <p>{d.scope.mgr ? "Toàn bộ đội Sales" : `Khách được giao cho ${salesOwner}`} · {d.rows.length} khách · điểm khách tự chấm bằng quy tắc (0 đ AI)</p></div>
        <div className="acts">
          <Link className="btn small" href="/crm/care">Chăm sóc & hiệu quả</Link>
          <a className="btn small" href={href({ page: undefined }).replace("/crm/leads", "/crm/leads/export")}>Xuất danh sách</a>
          {can(u.role, "lead.create") && <Link className="btn small primary" href={href({ add: "1" })}>＋ Thêm khách</Link>}
        </div>
      </div>

      {s(sp.add) === "1" && can(u.role, "lead.create") && (
        <section className="cx-panel" style={{ marginBottom: 12 }}>
          <div className="cx-ptop"><h2>Thêm khách (Sales nhập / khách gọi điện)</h2><Link href={href()}>Đóng</Link></div>
          <form action={createLeadAction} className="cx-form">
            <div><label htmlFor="ln">Người liên hệ</label><input id="ln" name="contact_name" type="text" /></div>
            <div><label htmlFor="lp">Điện thoại</label><input id="lp" name="phone" type="text" inputMode="tel" /></div>
            <div><label htmlFor="le">Email</label><input id="le" name="email" type="email" /></div>
            <div><label htmlFor="lpv">Tỉnh</label><select id="lpv" name="province"><option value="">—</option>{PROVINCES.map((p) => <option key={p}>{p}</option>)}</select></div>
            <div><label htmlFor="lt">Loại yêu cầu</label><select id="lt" name="lead_type"><option value="rfq">Yêu cầu báo giá</option><option value="dealer_application">Đăng ký đại lý</option><option value="project">Dự án</option><option value="manual">Khác</option></select></div>
            <div><label htmlFor="lpi">Sản phẩm quan tâm</label><input id="lpi" name="product_interest" type="text" /></div>
            <div className="full"><label htmlFor="lneed">Nhu cầu</label><textarea id="lneed" name="need" /></div>
            <label className="check full"><input type="checkbox" name="consent" value="given" /> Khách đồng ý để KAVIX liên hệ lại</label>
            <p className="muted full" style={{ margin: 0 }}>Trùng số điện thoại với khách đã có → mở hồ sơ cũ, không tạo trùng.</p>
            <button className="primary full">Lưu khách</button>
          </form>
        </section>)}

      <div className="cx-summary">
        <section className="cx-panel">
          <div className="cx-ptop"><h2>Tổng quan cơ hội</h2><span><span className="cx-big">{sum.open}</span> <span className="muted">cơ hội mở</span></span></div>
          <div className="cx-phases">{sum.groups.map((g) => (
            <Link key={g.key} className={`cx-phase${f.group === g.key ? " active" : ""}`} href={f.group === g.key ? href({ group: undefined, page: undefined }) : href({ group: g.key, page: undefined })}>
              <span>{g.label}</span><b className={`cx-b ${g.tone}`} style={{ fontSize: 18, background: "none" }}>{g.n}</b></Link>))}</div>
          <div className="cx-grades">Xếp hạng khách:
            {(["A", "B", "C"] as const).map((g) => (
              <Link key={g} href={f.grade === g ? href({ grade: undefined, page: undefined }) : href({ grade: g, page: undefined })} className={`cx-grade g${g}`} style={f.grade === g ? { outline: "2px solid var(--brand)" } : undefined}>
                <i>{g}</i>{sum.grades[g]}</Link>))}
            {sum.grades.none > 0 && <span className="cx-grade gN"><i>–</i>{sum.grades.none} chưa chấm</span>}
            {sum.avgScore !== null && <span>· điểm TB {sum.avgScore}</span>}
          </div>
          <div className="cx-pnote">
            <span>Giá trị cơ hội mở: <b>{sum.openValue !== null ? tr(sum.openValue) : "chưa xác định"}</b>{sum.openValue !== null && <span className="muted"> ({sum.valuedCount}/{sum.open} khách có giá trị)</span>}</span>
            <Link href={reset({ quick: "open" })}>Lọc cơ hội đang mở ›</Link>
          </div>
        </section>

        <section className="cx-panel">
          <div className="cx-ptop"><h2>{d.scope.mgr ? "Tổng hợp nhanh theo Sales" : "Kết quả của bạn"}</h2><span className="muted">Doanh số = đơn đã xác nhận tháng này</span></div>
          <div className="cx-stable-wrap"><table className="cx-stable">
            <thead><tr><th>Sales phụ trách</th><th className="num">Khách</th><th className="num">Cơ hội mở</th><th className="num">Hạng A</th><th className="num">Chờ trả lời</th><th className="num">Quá hạn</th><th className="num">Đã chốt</th><th className="num">Doanh số</th></tr></thead>
            <tbody>
              {sum.sales.map((x) => {
                const key = x.owner ?? "none";
                return (
                  <tr key={key} className={f.owner === key ? "sel" : ""}>
                    <td>{d.scope.mgr ? <Link href={f.owner === key ? href({ owner: undefined, page: undefined }) : href({ owner: key, page: undefined })}>{x.name}</Link> : x.name}</td>
                    <td className="num">{x.total}</td><td className="num">{x.open}</td><td className="num">{x.gradeA}</td>
                    <td className="num">{x.waiting ? <span className="cx-alert">{x.waiting}</span> : 0}</td><td className="num">{x.late ? <span className="cx-alert">{x.late}</span> : 0}</td>
                    <td className="num">{x.won}</td><td className="num">{x.revenue ? tr(x.revenue) : "0"}</td>
                  </tr>);
              })}
              {sum.sales.length > 1 && (
                <tr className="total"><td>Tổng</td><td className="num">{d.rows.length}</td><td className="num">{sum.open}</td><td className="num">{sum.grades.A}</td>
                  <td className="num">{d.rows.filter((r) => matchQuick(r, "waiting", now)).length}</td><td className="num">{d.rows.filter((r) => matchQuick(r, "late", now)).length}</td>
                  <td className="num">{d.rows.filter((r) => r.stage === "won").length}</td><td className="num">{sum.revenueMonth ? tr(sum.revenueMonth) : "0"}</td></tr>)}
            </tbody>
          </table></div>
        </section>
      </div>

      <section className="cx-list">
        <div className="cx-lhead">
          <h2>Danh sách khách hàng<small className="muted">{list.length} / {d.rows.length} hồ sơ · {list.filter(isOpen).length} cơ hội mở</small></h2>
          <nav className="cx-quick" aria-label="Lọc nhanh">{quick.map((x) => (
            <Link key={x.key} href={reset(x.key === "all" ? {} : { quick: x.key })} className={`${f.quick === x.key ? "active " : ""}${x.urgent ? "urgent" : ""}`}>
              {x.label} <b>{d.rows.filter((r) => matchQuick(r, x.key, now)).length}</b></Link>))}</nav>
        </div>
        <form className="cx-tools" action="/crm/leads">
          {f.quick !== "all" && <Hidden name="quick" value={f.quick} />}
          <input type="search" name="q" defaultValue={f.q} placeholder="Tìm tên, công ty, SĐT, sản phẩm, dự án…" aria-label="Tìm khách hàng" />
          {d.scope.mgr && <select name="owner" defaultValue={f.owner} aria-label="Sales"><option value="">Mọi Sales</option><option value="none">Chưa giao</option>{d.owners.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}</select>}
          <select name="group" defaultValue={f.group} aria-label="Giai đoạn"><option value="">Giai đoạn</option>{STAGE_GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}</select>
          <select name="type" defaultValue={f.type} aria-label="Loại khách"><option value="">Loại khách</option>{Object.entries(CUSTOMER_TYPE_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select>
          <select name="grade" defaultValue={f.grade} aria-label="Xếp hạng"><option value="">Xếp hạng</option><option value="A">A · Ưu tiên (≥70)</option><option value="B">B · Tiềm năng (45–69)</option><option value="C">C · Theo dõi (&lt;45)</option><option value="none">Chưa chấm</option></select>
          <select name="channel" defaultValue={f.channel} aria-label="Kênh chăm sóc"><option value="">Kênh chăm sóc</option>{Object.entries(CHANNEL_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select>
          <select name="mode" defaultValue={f.mode} aria-label="Chế độ"><option value="">Chế độ</option>{Object.entries(MODE_TAG).map(([k, x]) => <option key={k} value={k}>{x[0]}</option>)}</select>
          <select name="age" defaultValue={f.age} aria-label="Tương tác cuối"><option value="">Tương tác cuối</option><option value="today">Hôm nay</option><option value="7">≥ 7 ngày</option><option value="14">≥ 14 ngày</option><option value="30">≥ 30 ngày</option><option value="never">Chưa tương tác</option></select>
          <select name="sort" defaultValue={f.sort} aria-label="Sắp xếp"><option value="">Cần xử lý trước</option><option value="score">Điểm cao trước</option><option value="oldest">Lâu chưa tương tác</option><option value="value">Giá trị lớn</option><option value="name">Tên A–Z</option></select>
          <button className="small primary">Lọc</button>
          {filtered && <Link className="btn small ghost" href="/crm/leads">Bỏ lọc</Link>}
        </form>

        {shown.length === 0 ? <div style={{ padding: 16 }}><Empty>{filtered ? "Không có khách khớp bộ lọc." : "Chưa có khách. Lead từ Messenger, form website, quảng cáo và Zalo sẽ tự vào đây."}</Empty></div> : (<>
          <div className="cx-tablewrap table-wrap" style={{ margin: 0, border: 0, borderRadius: 0 }}><table className="cx-table">
            <thead><tr>
              <th><Link href={href({ sort: f.sort === "name" ? undefined : "name", page: undefined })}>Khách hàng ↕</Link></th>
              <th><Link href={href({ sort: f.sort === "score" ? undefined : "score", page: undefined })}>Điểm · loại khách ↕</Link></th>
              <th>Sản phẩm / nhu cầu</th><th><Link href={href({ sort: f.sort === "value" ? undefined : "value", page: undefined })}>Giai đoạn / giá trị ↕</Link></th>
              {d.scope.mgr && <th>Sales</th>}<th>Kênh / nguồn</th>
              <th><Link href={href({ sort: f.sort === "oldest" ? undefined : "oldest", page: undefined })}>Tương tác cuối ↕</Link></th>
              <th>Việc chăm sóc · chế độ</th><th></th>
            </tr></thead>
            <tbody>{shown.map((r) => {
              const ch = channelOf(r);
              const g = stageGroup(r.stage);
              const di = interactionDays(r, now);
              return (
                <tr key={r.id} className={openId === r.id ? "sel" : ""}>
                  <td style={{ minWidth: 140 }}><Link className="cx-name" href={href({ open: r.id, tab: "profile" })} scroll={false}>{r.contact_name ?? r.company ?? "(chưa rõ tên)"}</Link>
                    <span className="cx-sub cx-clip" title={[r.company, r.contact_title].filter(Boolean).join(" · ")}>{[r.company, r.contact_title].filter(Boolean).join(" · ") || "—"}</span>
                    <span className="cx-sub">{r.contact_phone ?? "Chưa có SĐT"}</span>
                    {r.contact_email && <span className="cx-sub cx-clip">{r.contact_email}</span>}</td>
                  <td><GradeBadge score={r.lead_score} /><span className="cx-sub">{r.segment ? CUSTOMER_TYPE_VI[r.segment] ?? r.segment : "Chưa phân loại"}</span></td>
                  <td style={{ maxWidth: 175 }}><b className="cx-clip" style={{ display: "block" }} title={r.product_interest ?? r.need ?? ""}>{r.product_interest ?? (r.need ? r.need.slice(0, 60) : "Chưa xác định")}</b>
                    <span className="cx-sub">{[r.qty_estimate, r.project_name].filter(Boolean).join(" · ") || "Chưa có số lượng"}</span></td>
                  <td><span className={`cx-b ${g.tone}`} title={STAGE_LABEL[r.stage]}>{STAGE_LABEL[r.stage] ?? r.stage}</span>
                    <span className="cx-sub">{r.stage === "won" && r.revenue_total ? `DS ${tr(r.revenue_total)}` : r.expected_value_vnd ? `${tr(r.expected_value_vnd)} dự kiến` : "Chưa có giá trị"}</span></td>
                  {d.scope.mgr && <td>{r.owner_name ? <b>{r.owner_name}</b> : <span className="cx-b amber">Chưa giao</span>}</td>}
                  <td><Link href={href({ open: r.id, tab: "history" })} scroll={false}><span className={`cx-b ${CH_TONE[ch]}`}>{CHANNEL_VI[ch]}</span></Link><span className="cx-sub">{sourceVi(r.source)}</span></td>
                  <td style={{ minWidth: 92 }}>{ageText(r, now)}
                    {matchQuick(r, "waiting", now) ? <span className="cx-sub danger">Chờ trả lời</span> : di === null ? <span className="cx-sub danger">Cần tiếp cận</span> : null}</td>
                  <td style={{ maxWidth: 175 }}>{dueBadge(r, now)}<span className="cx-sub cx-clip" title={r.task_title ?? r.next_action ?? ""}>{r.task_title ?? r.next_action ?? "—"}</span>
                    <span className={`cx-mode ${MODE_TAG[r.care_mode]?.[1] ?? ""}`}>{MODE_TAG[r.care_mode]?.[0] ?? r.care_mode}</span></td>
                  <td><Link className="cx-act" href={href({ open: r.id, tab: "history" })} scroll={false}>Trao đổi ›</Link></td>
                </tr>);
            })}</tbody>
          </table></div>
          <div className="cx-cards">{shown.map((r) => {
            const ch = channelOf(r);
            return (
              <Link key={r.id} className="cx-card" href={href({ open: r.id, tab: "profile" })} scroll={false}>
                <div className="top"><div><b className="cx-name">{r.contact_name ?? r.company ?? "(chưa rõ tên)"}</b>
                  <span className="cx-sub">{[r.company, r.contact_phone ?? "Chưa có SĐT"].filter(Boolean).join(" · ")}</span></div><GradeBadge score={r.lead_score} /></div>
                <div className="meta"><span className={`cx-b ${stageGroup(r.stage).tone}`}>{STAGE_LABEL[r.stage] ?? r.stage}</span><span className={`cx-b ${CH_TONE[ch]}`}>{CHANNEL_VI[ch]}</span>{dueBadge(r, now)}
                  {matchQuick(r, "waiting", now) && <span className="cx-b red">Chờ trả lời</span>}</div>
                <span className="cx-sub">{ageText(r, now)} · {d.scope.mgr ? (r.owner_name ?? "Chưa giao") + " · " : ""}{r.task_title ?? r.next_action ?? r.product_interest ?? ""}</span>
              </Link>);
          })}</div>
        </>)}
        <div className="cx-foot">
          <span>Hiển thị {list.length ? (page - 1) * f.size + 1 : 0}–{Math.min(page * f.size, list.length)} / {list.length} khách</span>
          <div className="cx-pages">
            {[12, 24, 50, 100].map((n) => n === f.size ? <span key={n} className="cur">{n}</span> : <Link key={n} href={href({ size: n === 24 ? undefined : String(n), page: undefined })}>{n}</Link>)}
            <span style={{ border: 0 }}>dòng</span>
            {page > 1 && <Link href={href({ page: String(page - 1) })}>‹</Link>}
            {Array.from({ length: pages }, (_, i) => i + 1).filter((p) => p === 1 || p === pages || Math.abs(p - page) <= 2).map((p) =>
              p === page ? <span key={p} className="cur">{p}</span> : <Link key={p} href={href({ page: p === 1 ? undefined : String(p) })}>{p}</Link>)}
            {page < pages && <Link href={href({ page: String(page + 1) })}>›</Link>}
          </div>
        </div>
      </section>

      {openId && <CustomerDrawer id={openId} tab={s(sp.tab) || "profile"} ch={s(sp.ch)} u={u} closeHref={href()} self={(tab: string, extra: Record<string, string> = {}) => href({ open: openId, tab, ...extra })} initials={initials} />}
    </div>
  );
}
