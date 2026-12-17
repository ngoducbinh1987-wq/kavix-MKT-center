/* CRM — "Điều hành khách hàng" One-Screen V2 (CEO 17/12/2026, thay bản 15/12): 5 KPI gọn, giai đoạn cơ hội + hiệu quả theo Sales,
   lọc nhanh + hàng lọc chính + "Bộ lọc" nâng cao, bảng 9 cột tiêu đề cố định cuộn trong vùng bảng, ngăn chi tiết 4 tab (?open=<id>&tab=).
   Mọi lọc/mở là đường dẫn (giữ deep link cũ); JS chỉ để tự lọc khi đổi ô chọn + Escape đóng ngăn. Không gọi AI khi mở/lọc/xem.
   Phạm vi: Sales chỉ khách được giao; quản lý kinh doanh/CEO thấy toàn bộ (kiểm ở server). Số tổng quan = toàn phạm vi quyền, không theo bộ lọc. */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { createLeadAction } from "@/app/actions/domain";
import { PROVINCES } from "@/core/dealer/provinces";
import { Flash, Empty, Hidden } from "@/components/ui";
import { GradeBadge } from "@/components/ScoreCard";
import { fmtVnd } from "@/lib/util";
import { CUSTOMER_TYPE_VI } from "@/crm/customers";
import {
  loadRows, applyFilters, summarize, matchQuick, channelOf, interactionDays, dueDays, stageGroup, stageDetail, handoverOf, sourceVi, isOpen,
  QUICK, STAGE_GROUPS, CHANNEL_VI, type Filters, type Row,
} from "@/crm/screen";
import { CustomerDrawer } from "./drawer";
import { AutoSubmit } from "./enhance";

type SP = Promise<Record<string, string | string[] | undefined>>;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const KEYS = ["q", "quick", "owner", "group", "type", "grade", "channel", "mode", "age", "sort", "page", "size", "view"] as const;
const MODE_TAG: Record<string, [string, string]> = { auto: ["AI tự gửi", "ai"], approve: ["AI soạn · chờ duyệt", "ai"], remind: ["AI nhắc lịch", ""], paused: ["Tạm dừng", "pause"] };
const CH_TONE: Record<string, string> = { zalo: "blue", fb: "purple", pending: "amber", none: "" };
const AGE_VI: Record<string, string> = { today: "Hôm nay", "7": "≥ 7 ngày", "14": "≥ 14 ngày", "30": "≥ 30 ngày", never: "Chưa tương tác" };
const SORT_VI: Record<string, string> = { "": "Cần xử lý trước", score: "Điểm cao trước", stage: "Giai đoạn xa nhất", oldest: "Lâu chưa tương tác", value: "Giá trị lớn", name: "Tên A–Z" };
const GRADE_VI: Record<string, string> = { A: "A · Ưu tiên (≥70)", B: "B · Tiềm năng (45–69)", C: "C · Theo dõi (<45)", none: "Chưa chấm" };
const tr = (n: number) => (n >= 1e9 ? `${(n / 1e9).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tỷ` : n >= 1e6 ? `${Math.round(n / 1e6).toLocaleString("vi-VN")} tr` : fmtVnd(n));
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%` : "—");

function ageText(r: Row, now: number) {
  const d = interactionDays(r, now);
  return d === null ? "Chưa tương tác" : d === 0 ? "Hôm nay" : d === 1 ? "Hôm qua" : `${d} ngày trước`;
}
function dueBadge(r: Row, now: number) {
  if (r.stage === "opted_out") return <span className="cx-b">Từ chối liên hệ</span>;
  if (r.care_mode === "paused") return <span className="cx-b">Tạm dừng</span>;
  const d = dueDays(r, now);
  if (d === null) return <span className="cx-b">{r.care_stop_reason ? "Dừng chăm sóc" : "Chưa lên lịch"}</span>;
  if (d > 0) return <span className="cx-b red">Quá hạn {d} ngày</span>;
  if (d === 0) return <span className="cx-b amber">Đến hạn hôm nay</span>;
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
  const comfy = s(sp.view) === "comfy";
  const d = await db(u, (c) => loadRows(c, v));
  if (!d.scope.mgr) f.owner = "";
  const now = Date.now();
  const sum = summarize(d.rows, now);
  const list = applyFilters(d.rows, f, now);
  const pages = Math.max(1, Math.ceil(list.length / f.size));
  const page = Math.min(f.page, pages);
  const shown = list.slice((page - 1) * f.size, page * f.size);
  const quick = QUICK.filter((x) => !x.mgrOnly || d.scope.mgr);
  const mgr = d.scope.mgr;

  // Đường dẫn giữ bộ lọc hiện tại; over = đổi vài khóa (""/undefined = bỏ).
  const cur: Record<string, string> = {};
  for (const k of KEYS) {
    const val = k === "page" ? (page > 1 ? String(page) : "") : k === "size" ? (f.size !== 24 ? String(f.size) : "") : k === "view" ? (comfy ? "comfy" : "") : String((f as unknown as Record<string, unknown>)[k] ?? "");
    if (val && !(k === "quick" && val === "all")) cur[k] = val;
  }
  const href = (over: Record<string, string | undefined> = {}, keepOpen = false) => {
    const p = new URLSearchParams();
    const m = { ...cur, ...(keepOpen ? { open: s(sp.open), tab: s(sp.tab), ch: s(sp.ch) } : {}), ...over };
    for (const [k, val] of Object.entries(m)) if (val) p.set(k, val);
    const qs = p.toString();
    return `/crm/leads${qs ? "?" + qs : ""}`;
  };
  /** Bấm số liệu tổng quan: lọc đúng tập đó, giữ Sales + mật độ, bỏ các lọc khác để số khớp. */
  const focus = (over: Record<string, string>) => { const p = new URLSearchParams({ ...(cur.owner ? { owner: cur.owner } : {}), ...(comfy ? { view: "comfy" } : {}), ...over }); return `/crm/leads${p.toString() ? "?" + p.toString() : ""}`; };
  const openId = /^[0-9a-f-]{36}$/.test(s(sp.open)) ? s(sp.open) : "";
  const salesOwner = d.scope.salesOnly ? d.rows[0]?.owner_name ?? u.fullName : null;
  const ownerName = (id: string) => (id === "none" ? "Chưa giao" : d.owners.find((o) => o.id === id)?.full_name ?? sum.sales.find((x) => x.owner === id)?.name ?? "Sales");

  // Bộ lọc đang bật (hiện dạng chip, bấm × để bỏ từng cái).
  const active: [string, string][] = [];
  if (f.q) active.push(["q", `“${f.q}”`]);
  if (f.quick !== "all") active.push(["quick", QUICK.find((x) => x.key === f.quick)?.label ?? (f.quick === "open" ? "Cơ hội đang mở" : f.quick)]);
  if (f.owner) active.push(["owner", ownerName(f.owner)]);
  if (f.group) active.push(["group", STAGE_GROUPS.find((g) => g.key === f.group)?.label ?? f.group]);
  if (f.grade) active.push(["grade", `Hạng ${f.grade === "none" ? "chưa chấm" : f.grade}`]);
  if (f.type) active.push(["type", CUSTOMER_TYPE_VI[f.type] ?? f.type]);
  if (f.channel) active.push(["channel", CHANNEL_VI[f.channel as keyof typeof CHANNEL_VI] ?? f.channel]);
  if (f.mode) active.push(["mode", MODE_TAG[f.mode]?.[0] ?? f.mode]);
  if (f.age) active.push(["age", `Tương tác: ${AGE_VI[f.age] ?? f.age}`]);
  const advCount = [f.type, f.channel, f.mode, f.age].filter(Boolean).length;
  const sortTh = (key: string, label: string) => (
    <Link href={href({ sort: f.sort === key ? undefined : key, page: undefined })} title={f.sort === key ? "Đang sắp xếp theo cột này — bấm để bỏ" : `Bấm để sắp xếp theo ${label.toLowerCase()}`}
      className={f.sort === key ? "on" : ""}>{label}{f.sort === key && <span aria-hidden> ↓</span>}</Link>);
  const lateN = sum.quick.late ?? 0;

  return (
    <div className={`cx cx2${comfy ? " cx-comfy" : ""}`}>
      <Flash sp={sp} />
      <div className="cx-head">
        <div><h1>Điều hành khách hàng</h1>
          <p>{mgr ? "Toàn bộ đội Sales" : `Khách được giao cho ${salesOwner}`} · {sum.total} khách · điểm khách chấm bằng quy tắc (0 đ AI)</p></div>
        <div className="acts">
          <Link className="btn small" href="/crm/care">Chăm sóc &amp; hiệu quả</Link>
          <a className="btn small" href={href({ page: undefined, view: undefined }).replace("/crm/leads", "/crm/leads/export")}>Xuất danh sách</a>
          {can(u.role, "lead.create") && <Link className="btn small primary" href={href({ add: "1" })}>＋ Thêm khách</Link>}
        </div>
      </div>

      {s(sp.add) === "1" && can(u.role, "lead.create") && (
        <section className="cx-panel cx-addpanel">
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

      {/* 5 KPI: bấm để lọc đúng tập khách (trừ doanh số). Mẫu số = toàn bộ khách trong phạm vi quyền. */}
      <div className="cx-kpis">
        <Link className={`cx-kpi${f.quick === "open" ? " on" : ""}`} href={focus({ quick: "open" })}>
          <span className="lb">Cơ hội đang mở</span><b className="ok">{sum.open}</b>
          <span className="sb">{sum.total} hồ sơ · {sum.won} đã chốt</span></Link>
        <Link className={`cx-kpi${f.quick === "late" ? " on" : ""}`} href={focus({ quick: "late" })}>
          <span className="lb">Quá hạn chăm sóc</span><b className={lateN ? "bad" : ""}>{lateN}<small>/{sum.total}</small></b>
          <span className="sb"><em>{pct(lateN, sum.total)}</em> tổng khách</span>
          <i className="cx-meter" aria-hidden><i style={{ width: sum.total ? `${Math.min(100, (lateN / sum.total) * 100)}%` : 0 }} /></i></Link>
        <Link className={`cx-kpi${f.quick === "waiting" ? " on" : ""}`} href={focus({ quick: "waiting" })}>
          <span className="lb">Khách chờ trả lời</span><b className={sum.quick.waiting ? "warn" : ""}>{sum.quick.waiting ?? 0}</b>
          <span className="sb">Khách nhắn, Sales chưa trả lời</span></Link>
        <Link className={`cx-kpi${f.quick === "pending" ? " on" : ""}`} href={focus({ quick: "pending" })}>
          <span className="lb">Chờ kết nối Zalo</span><b>{sum.quick.pending ?? 0}</b>
          <span className="sb">Có SĐT, chưa kết nối Zalo</span></Link>
        <div className="cx-kpi static" title="Tổng đơn đã xác nhận trong tháng (giờ Việt Nam). Giá trị cơ hội dự kiến không tính là doanh số.">
          <span className="lb">Doanh số tháng</span><b className={sum.ordersMonth ? "ok" : "na"}>{sum.ordersMonth ? tr(sum.revenueMonth) : "Chưa xác định"}</b>
          <span className="sb">{sum.ordersMonth ? `${sum.ordersMonth} đơn đã xác nhận` : "Chưa có đơn xác nhận tháng này"}</span></div>
      </div>

      <div className="cx-overview">
        <section className="cx-panel" aria-label="Giai đoạn cơ hội">
          <div className="cx-ptop"><h2>Giai đoạn cơ hội</h2>
            <span className="hint">Giá trị mở: <b>{sum.openValue !== null ? tr(sum.openValue) : "chưa xác định"}</b>{sum.openValue !== null && ` (${sum.valuedCount}/${sum.open} khách có giá trị)`}</span></div>
          <div className="cx-stages">{sum.groups.map((g) => (
            <Link key={g.key} className={`cx-stage t-${g.tone}${f.group === g.key ? " on" : ""}`} href={f.group === g.key ? href({ group: undefined, page: undefined }) : href({ group: g.key, page: undefined })}
              aria-label={`${g.label}: ${g.n} khách — bấm để lọc`}><b>{g.n}</b><span>{g.label}</span></Link>))}</div>
          <div className="cx-grades">Hạng khách:
            {(["A", "B", "C"] as const).map((g) => (
              <Link key={g} href={f.grade === g ? href({ grade: undefined, page: undefined }) : href({ grade: g, page: undefined })} className={`cx-grade g${g}${f.grade === g ? " on" : ""}`} aria-label={`Hạng ${g}: ${sum.grades[g]} khách`}>
                <i>{g}</i>{sum.grades[g]}</Link>))}
            {sum.grades.none > 0 && <Link className="cx-grade gN" href={href({ grade: "none", page: undefined })}><i>–</i>{sum.grades.none} chưa chấm</Link>}
            {sum.avgScore !== null && <span>· điểm TB {sum.avgScore}/100</span>}
          </div>
        </section>

        <section className="cx-panel" aria-label="Hiệu quả theo Sales">
          <div className="cx-ptop"><h2>{mgr ? "Hiệu quả theo Sales" : "Kết quả của bạn"}</h2><span className="hint">Toàn phạm vi, không theo bộ lọc · doanh số = đơn xác nhận tháng này</span></div>
          <div className="cx-stable-wrap"><table className="cx-stable">
            <thead><tr><th>Sales phụ trách</th><th className="num">Khách</th><th className="num" title="Cơ hội đang mở">Cơ hội</th><th className="num">Hạng A</th><th className="num">Chờ trả lời</th><th className="num">Quá hạn</th><th className="num">Đã chốt</th><th className="num">Doanh số</th></tr></thead>
            <tbody>
              {sum.sales.map((x) => {
                const key = x.owner ?? "none";
                const sel = f.owner === key;
                return (
                  <tr key={key} className={sel ? "sel" : ""}>
                    <td className="nm" title={x.name}>{mgr ? <Link href={sel ? href({ owner: undefined, page: undefined }) : href({ owner: key, page: undefined })}>{x.name}</Link> : x.name}</td>
                    <td className="num">{x.total}</td><td className="num">{x.open}</td><td className="num">{x.gradeA}</td>
                    <td className="num">{x.waiting ? (mgr ? <Link className="cx-alert warn" href={focus({ owner: key, quick: "waiting" })}>{x.waiting}</Link> : <span className="cx-alert warn">{x.waiting}</span>) : 0}</td>
                    <td className="num">{x.late ? (mgr ? <Link className="cx-alert" href={focus({ owner: key, quick: "late" })}>{x.late}</Link> : <span className="cx-alert">{x.late}</span>) : 0}</td>
                    <td className="num">{x.won}</td><td className="num">{x.revenue ? tr(x.revenue) : sum.ordersMonth ? "0" : <span title="Chưa có đơn xác nhận tháng này">—</span>}</td>
                  </tr>);
              })}
            </tbody>
            {sum.sales.length > 1 && (
              <tfoot><tr><td>Tổng</td><td className="num">{sum.total}</td><td className="num">{sum.open}</td><td className="num">{sum.grades.A}</td>
                <td className="num">{sum.quick.waiting ?? 0}</td><td className="num">{lateN}</td><td className="num">{sum.won}</td><td className="num">{sum.ordersMonth ? tr(sum.revenueMonth) : <span title="Chưa có đơn xác nhận tháng này">—</span>}</td></tr></tfoot>)}
          </table></div>
        </section>
      </div>

      <section className="cx-list" aria-label="Danh sách khách hàng">
        <div className="cx-lhead">
          <h2>Danh sách khách hàng <small title={`${list.filter(isOpen).length} cơ hội mở trong danh sách`}>{list.length}/{sum.total} hồ sơ</small></h2>
          <nav className="cx-quick" aria-label="Lọc nhanh (số đếm trên toàn phạm vi)">{quick.map((x) => (
            <Link key={x.key} href={focus(x.key === "all" ? {} : { quick: x.key })} className={`${f.quick === x.key ? "active " : ""}${x.urgent ? "urgent" : ""}`} aria-current={f.quick === x.key ? "true" : undefined} title={x.label}>
              {x.short ?? x.label} <b>{sum.quick[x.key] ?? 0}</b></Link>))}</nav>
        </div>
        <form id="cx-filter" className="cx-tools" action="/crm/leads">
          {f.quick !== "all" && <Hidden name="quick" value={f.quick} />}
          {comfy && <Hidden name="view" value="comfy" />}
          {f.size !== 24 && <Hidden name="size" value={String(f.size)} />}
          <input type="search" name="q" defaultValue={f.q} placeholder="Tìm tên, công ty, SĐT, sản phẩm, dự án…" aria-label="Tìm khách hàng" />
          {mgr && <select name="owner" defaultValue={f.owner} aria-label="Sales phụ trách"><option value="">Mọi Sales</option><option value="none">Chưa giao</option>{d.owners.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}</select>}
          <select name="group" defaultValue={f.group} aria-label="Giai đoạn"><option value="">Mọi giai đoạn</option>{STAGE_GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}</select>
          <select name="grade" defaultValue={f.grade} aria-label="Xếp hạng" className="sm"><option value="">Mọi hạng</option>{Object.entries(GRADE_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select>
          <details className="cx-adv">
            <summary className="btn small">＋ Bộ lọc{advCount ? ` (${advCount})` : ""}</summary>
            <div className="cx-advbox" role="group" aria-label="Bộ lọc nâng cao">
              <label>Loại khách<select name="type" defaultValue={f.type}><option value="">Tất cả</option>{Object.entries(CUSTOMER_TYPE_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></label>
              <label>Kênh chăm sóc<select name="channel" defaultValue={f.channel}><option value="">Tất cả</option>{Object.entries(CHANNEL_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></label>
              <label>Chế độ chăm sóc<select name="mode" defaultValue={f.mode}><option value="">Tất cả</option>{Object.entries(MODE_TAG).map(([k, x]) => <option key={k} value={k}>{x[0]}</option>)}</select></label>
              <label>Tương tác cuối<select name="age" defaultValue={f.age}><option value="">Tất cả</option>{Object.entries(AGE_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select></label>
            </div>
          </details>
          <select name="sort" defaultValue={f.sort} aria-label="Sắp xếp">{Object.entries(SORT_VI).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select>
          <button className="small primary">Lọc</button>
        </form>
        <AutoSubmit formId="cx-filter" />
        {active.length > 0 && (
          <div className="cx-active" aria-label="Bộ lọc đang bật">
            <span>Đang lọc:</span>
            {active.map(([k, label]) => <Link key={k} href={href({ [k]: undefined, page: undefined })} className="cx-chip" aria-label={`Bỏ lọc ${label}`}>{label} <span aria-hidden>×</span></Link>)}
            <Link href={comfy ? "/crm/leads?view=comfy" : "/crm/leads"} className="cx-clear">Bỏ lọc</Link>
          </div>)}

        {shown.length === 0 ? <div className="cx-empty"><Empty>{active.length ? "Không có khách khớp bộ lọc. Bấm “Bỏ lọc” để xem lại toàn bộ." : "Chưa có khách. Lead từ Messenger, form website, quảng cáo và Zalo sẽ tự vào đây."}</Empty></div> : (<>
          <div className="cx-tablewrap" tabIndex={0} aria-label="Bảng khách hàng (cuộn trong bảng)"><table className="cx-table">
            <colgroup><col className="c-name" /><col className="c-grade" /><col className="c-need" /><col className="c-stage" />{mgr && <col className="c-sales" />}<col className="c-ch" /><col className="c-age" /><col className="c-care" /><col className="c-act" /></colgroup>
            <thead><tr>
              <th scope="col">{sortTh("name", "Khách hàng")}</th>
              <th scope="col">{sortTh("score", "Hạng · loại")}</th>
              <th scope="col">Sản phẩm · nhu cầu</th>
              <th scope="col">{sortTh("stage", "Giai đoạn")} · {sortTh("value", "giá trị")}</th>
              {mgr && <th scope="col">Sales</th>}
              <th scope="col">Kênh · nguồn</th>
              <th scope="col">{sortTh("oldest", "Tương tác cuối")}</th>
              <th scope="col">Chăm sóc · chế độ</th>
              <th scope="col"><span className="sr">Trao đổi</span></th>
            </tr></thead>
            <tbody>{shown.map((r) => {
              const ch = channelOf(r);
              const g = stageGroup(r.stage);
              const det = stageDetail(r.stage);
              const di = interactionDays(r, now);
              const due = dueDays(r, now);
              const ho = handoverOf(r);
              const name = r.contact_name ?? r.company ?? "(chưa rõ tên)";
              const org = [r.company, r.contact_title].filter(Boolean).join(" · ");
              const need = r.product_interest ?? (r.need ? r.need.slice(0, 80) : null);
              const task = r.task_title ?? r.next_action;
              const waiting = matchQuick(r, "waiting", now);
              return (
                <tr key={r.id} data-lead={r.id} className={`${openId === r.id ? "sel " : ""}${due !== null && due > 0 ? "late" : ""}`}>
                  <td><Link className="cx-name" href={href({ open: r.id, tab: "profile" })} scroll={false} title={name}>{name}</Link>
                    <span className="cx-sub" title={[org, r.contact_phone].filter(Boolean).join(" · ")}>{org ? `${org} · ` : ""}{r.contact_phone ?? <em>Chưa có SĐT</em>}</span></td>
                  <td><GradeBadge score={r.lead_score} /><span className="cx-sub" title={r.segment ? CUSTOMER_TYPE_VI[r.segment] ?? r.segment : ""}>{r.segment ? CUSTOMER_TYPE_VI[r.segment] ?? r.segment : "Chưa phân loại"}</span></td>
                  <td><span className="cx-main" title={r.need ?? need ?? ""}>{need ?? "Chưa xác định"}</span>
                    <span className="cx-sub" title={[r.qty_estimate, r.project_name].filter(Boolean).join(" · ")}>{[r.qty_estimate, r.project_name].filter(Boolean).join(" · ") || "Chưa có số lượng"}</span></td>
                  <td><span className={`cx-b ${g.tone}`} title={det ? `${g.label} · ${det}` : g.label}>{g.label}</span>
                    <span className="cx-sub">{det ? `${det} · ` : ""}{r.stage === "won" && r.revenue_total ? `DS ${tr(r.revenue_total)}` : r.expected_value_vnd ? `${tr(r.expected_value_vnd)} dự kiến` : "Chưa có giá trị"}</span></td>
                  {mgr && <td>{r.owner_name ? <span className="cx-main" title={r.owner_name}>{r.owner_name}</span> : <span className="cx-b amber">Chưa giao</span>}
                    {r.owner_name && <span className="cx-sub">{ho.label}</span>}</td>}
                  <td><Link href={href({ open: r.id, tab: "history" })} scroll={false} className={`cx-b ${CH_TONE[ch]}`} title="Xem lịch sử trao đổi">{CHANNEL_VI[ch]}</Link><span className="cx-sub" title={sourceVi(r.source)}>{sourceVi(r.source)}</span></td>
                  <td><span className="cx-main">{ageText(r, now)}</span>
                    {waiting ? <span className="cx-sub danger">Chờ trả lời</span> : di === null ? <span className="cx-sub danger">Cần tiếp cận</span> : <span className="cx-sub">{r.last_customer_reply_at ? "Chờ khách phản hồi" : "Khách chưa nhắn"}</span>}</td>
                  <td><span className="cx-careline" title={task ?? ""}>{dueBadge(r, now)}<span className="cx-task">{task ?? "Chưa có việc"}</span></span>
                    <span className={`cx-mode ${MODE_TAG[r.care_mode]?.[1] ?? ""}`}>{MODE_TAG[r.care_mode]?.[0] ?? r.care_mode}</span></td>
                  <td className="act"><Link className="cx-act" href={href({ open: r.id, tab: "history" })} scroll={false} aria-label={`Xem trao đổi với ${name}`}>Xem</Link></td>
                </tr>);
            })}</tbody>
          </table></div>
          <div className="cx-cards">{shown.map((r) => {
            const ch = channelOf(r);
            return (
              <Link key={r.id} data-lead={r.id} className="cx-card" href={href({ open: r.id, tab: "profile" })} scroll={false}>
                <div className="top"><div className="who"><b className="cx-name">{r.contact_name ?? r.company ?? "(chưa rõ tên)"}</b>
                  <span className="cx-sub">{[r.company, r.contact_phone ?? "Chưa có SĐT"].filter(Boolean).join(" · ")}</span></div><GradeBadge score={r.lead_score} /></div>
                <div className="meta"><span className={`cx-b ${stageGroup(r.stage).tone}`}>{stageGroup(r.stage).label}</span><span className={`cx-b ${CH_TONE[ch]}`}>{CHANNEL_VI[ch]}</span>{dueBadge(r, now)}
                  {matchQuick(r, "waiting", now) && <span className="cx-b red">Chờ trả lời</span>}</div>
                <span className="cx-sub">{ageText(r, now)} · {mgr ? (r.owner_name ?? "Chưa giao") + " · " : ""}{r.task_title ?? r.next_action ?? r.product_interest ?? ""}</span>
              </Link>);
          })}</div>
        </>)}
        <div className="cx-foot">
          <span className="left"><span className="cx-view"><Link href={href({ view: comfy ? undefined : "comfy" }, true)} scroll={false} className="btn small ghost" title="Đổi mật độ bảng (gọn: 1 dòng mỗi ý, thoáng: xuống dòng đủ chữ)">Mật độ: {comfy ? "Thoáng" : "Gọn"}</Link></span><span>Hiển thị <b>{list.length ? (page - 1) * f.size + 1 : 0}–{Math.min(page * f.size, list.length)}</b> / {list.length} khách{list.length !== sum.total ? ` (đang lọc trong ${sum.total})` : ""}</span></span>
          <div className="cx-pages" aria-label="Phân trang">
            {[12, 24, 50, 100].map((n) => n === f.size ? <span key={n} className="cur">{n}</span> : <Link key={n} href={href({ size: n === 24 ? undefined : String(n), page: undefined })}>{n}</Link>)}
            <span className="lbl">dòng/trang</span>
            {page > 1 && <Link href={href({ page: String(page - 1) })} aria-label="Trang trước">‹</Link>}
            {Array.from({ length: pages }, (_, i) => i + 1).filter((p) => p === 1 || p === pages || Math.abs(p - page) <= 2).map((p) =>
              p === page ? <span key={p} className="cur" aria-current="page">{p}</span> : <Link key={p} href={href({ page: p === 1 ? undefined : String(p) })}>{p}</Link>)}
            {page < pages && <Link href={href({ page: String(page + 1) })} aria-label="Trang sau">›</Link>}
          </div>
        </div>
      </section>

      {openId && <CustomerDrawer id={openId} tab={s(sp.tab) || "profile"} ch={s(sp.ch)} u={u} closeHref={href()} self={(tab: string, extra: Record<string, string> = {}) => href({ open: openId, tab, ...extra })} initials={initials} />}
    </div>
  );
}
