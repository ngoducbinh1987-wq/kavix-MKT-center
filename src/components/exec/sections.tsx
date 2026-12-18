/* Tổng quan điều hành V2 (CEO Executive Dashboard, 17/12/2026) — các khối hiển thị phía server. Dữ liệu từ ceoView + executive.ts; không gọi AI. */
import Link from "next/link";
import type { ReactNode } from "react";
import type { CeoView } from "@/v3/ceo";
import { fmtVndShort, type AiCost, type CrmCare, type GoalView } from "@/v3/executive";
import { fmtVnd, fmtDateTime } from "@/lib/util";
import { SIGNAL_KIND } from "@/components/v3";
import { positionOf } from "@/v3/positions";
import { ExecDrawer } from "./client";
import { vnDayMonth } from "@/v3/exec-format";

const num = (n: number) => Math.round(n).toLocaleString("vi-VN");
const pctOf = (a: number, b: number | null | undefined) => (b && b > 0 ? Math.round((a / b) * 100) : null);
const ddmm = (d: Date | string) => vnDayMonth(d);

/** Thanh tiến độ: độ dài cắt ở 100% nhưng nhãn luôn là % thật. tone: good = càng đầy càng tốt; spend = càng đầy càng phải để ý. */
export function Bar({ pct, tone, label }: { pct: number | null; tone: "good" | "spend"; label: string }) {
  const w = pct === null ? 0 : Math.max(0, Math.min(100, pct));
  const cls = pct === null ? "" : tone === "good" ? (pct >= 100 ? "ok" : pct >= 50 ? "mid" : "low") : pct >= 100 ? "bad" : pct >= 80 ? "warn" : "ok";
  return <span className={`ex-bar ${cls}`} role="img" aria-label={label}><i style={{ width: `${w}%` }} /></span>;
}

type Tone = "" | "bad" | "warn" | "ok" | "na";
function Kpi({ href, label, value, unit, tone = "", sub, bar, title }: { href?: string; label: string; value: ReactNode; unit?: ReactNode; tone?: Tone; sub: ReactNode; bar?: ReactNode; title?: string }) {
  const body = <>
    <span className="lb">{label}</span>
    <b className={tone}>{value}{unit && <small>{unit}</small>}</b>
    {bar}
    <span className="sb">{sub}</span>
  </>;
  return href ? <Link href={href} className="ex-kpi" title={title}>{body}</Link> : <div className="ex-kpi" title={title}>{body}</div>;
}

/** Dải 6 KPI ưu tiên: kết quả kinh doanh trước, rồi việc điều hành và chi phí. */
export function ExecutiveKpiStrip({ d, crm, ai, isCeo }: { d: CeoView; crm: CrmCare | null; ai: AiCost; isCeo: boolean }) {
  const s = d.stats;
  const crmPct = crm ? pctOf(crm.late, crm.total) : null;
  const extraPct = pctOf(ai.extra.month, ai.extra.month_cap), creditPct = pctOf(ai.claude.month, ai.claude.credit_vnd);
  const soonest = d.decisions.reduce<Date | null>((a, x) => (!a || new Date(x.expires_at) < a ? new Date(x.expires_at) : a), null);
  const hLeft = soonest ? Math.max(0, Math.round((soonest.getTime() - Date.now()) / 3600_000)) : null;
  return (
    <section className="ex-kpis" aria-label="Chỉ số chính">
      <Kpi href="/crm/leads" label="Lead thật · tháng" value={num(s.leads)} sub="Mọi nguồn · không tính lead thử" title="Khách tạo trong tháng (giờ VN), không tính lead thử và khách từ chối liên hệ" />
      <Kpi href="/pipeline" label="Lead đủ điều kiện · tháng" value={num(s.qualified)} tone={s.leads > 0 && s.qualified === 0 ? "warn" : ""} sub={`${num(s.rfq)} lead yêu cầu báo giá`}
        title="Khách chuyển sang giai đoạn Đủ điều kiện trong tháng (theo lịch sử giai đoạn)" />
      {s.revenue === null
        ? <Kpi href="/pipeline" label="Doanh thu Marketing · tháng" value="Chưa xác định" tone="na" sub="Chưa có đơn nào được xác nhận" />
        : <Kpi href="/pipeline" label="Doanh thu Marketing · tháng" value={fmtVndShort(s.revenue)} tone={s.revenue > 0 ? "ok" : ""} sub="Đơn Sales đã xác nhận trong tháng" />}
      {crm
        ? <Kpi href="/crm/leads?quick=late" label="CRM · quá hạn chăm sóc" value={num(crm.late)} unit={` / ${num(crm.total)}`} tone={crm.late > 0 ? "bad" : "ok"}
            bar={<Bar pct={crmPct} tone="spend" label={`${crmPct ?? 0}% hồ sơ CRM quá hạn`} />} sub={<>{crmPct ?? 0}% hồ sơ CRM · <em>{num(crm.waiting)}</em> chờ trả lời</>}
            title="Hạn chăm sóc trước hôm nay (giờ VN), không tạm dừng; cùng số với CRM → Quá hạn" />
        : <Kpi label="CRM · quá hạn chăm sóc" value="Không có quyền xem" tone="na" sub="Vai trò này không xem CRM" />}
      <Kpi href="/approvals" label={isCeo ? "Chờ CEO quyết định" : "Đề xuất chờ duyệt"} value={num(d.decisions_total)} tone={d.decisions_total > 0 ? "warn" : "ok"}
        sub={hLeft === null ? "Không có đề xuất chờ" : `Gần hạn nhất còn ${hLeft >= 48 ? `${Math.floor(hLeft / 24)} ngày` : `${hLeft} giờ`}`} />
      <Kpi href="/analytics/cost" label="AI phát sinh tiền · tháng" value={fmtVndShort(ai.extra.month)} tone={extraPct !== null && extraPct >= 100 ? "bad" : extraPct !== null && extraPct >= 80 ? "warn" : ""}
        bar={ai.extra.month_cap ? <Bar pct={extraPct} tone="spend" label={`${extraPct}% trần tháng AI ngoài gói`} /> : undefined}
        sub={ai.extra.month_cap ? `${extraPct}% / trần ${fmtVndShort(ai.extra.month_cap)}` : "Chưa có trần tháng"}
        title={`GPT API + Gemini/API ảnh (có thể phát sinh tiền): ${fmtVnd(ai.extra.month)}. Claude dùng credits cố định của gói Max (${fmtVnd(ai.claude.month)}${creditPct === null ? "" : `, ~${creditPct}% credits`} tháng này), không phát sinh tiền.`} />
    </section>
  );
}

/** Chỉ số bổ sung (một dòng gọn). */
export function SecondaryStrip({ d, crm }: { d: CeoView; crm: CrmCare | null }) {
  const s = d.stats, m = d.money;
  return (
    <nav className="ex-sub" aria-label="Chỉ số bổ sung">
      {crm && <Link href="/crm/leads?quick=open">CRM: <b>{num(crm.open)} cơ hội mở</b> · {num(crm.waiting)} chờ trả lời</Link>}
      <Link href="/pipeline">DN xác minh: <b>{num(s.verified)}/{num(s.companies)}</b></Link>
      <Link href="/analytics">Google: <b>{s.clicks === null ? "N/A" : `${num(s.clicks)} lượt nhấp`}</b>/30 ngày</Link>
      <Link href="/content">Nội dung: <b>{num(s.articles)} bài</b>/tháng</Link>
      <Link href="/analytics/cost">AI hôm nay: <b>{m.tracked.day ? fmtVndShort(m.day) : "Chưa xác định"}</b>{m.tracked.day && m.day_cap ? ` / ${fmtVndShort(m.day_cap)}` : ""}</Link>
    </nav>
  );
}

/** Mục tiêu tuần: tên, thực hiện/mục tiêu, % thật, thanh tiến độ; chưa đạt xếp trước. */
export function WeeklyGoals({ goals, weekEnd }: { goals: GoalView[]; weekEnd: Date }) {
  const done = goals.filter((g) => g.state === "done").length;
  const daysLeft = Math.max(0, Math.ceil((weekEnd.getTime() - Date.now()) / 86_400_000));
  return (
    <section className="ex-panel ex-goals" aria-labelledby="ex-goals-h">
      <div className="ex-phead"><h2 id="ex-goals-h">Mục tiêu tuần này</h2><span className="ex-hint">Hạn CN {ddmm(new Date(weekEnd.getTime() - 1))} · còn {daysLeft} ngày</span><Link href="/goals" className="ex-more">Chi tiết ›</Link></div>
      <ul className="ex-goal-list">
        {goals.map((g) => (
          <li key={g.key} className={`ex-goal st-${g.state}`}>
            <span className="ex-goal-main"><Link href={g.link} className="nm" title={g.label}>{g.label}</Link><span className="sb">{g.note ?? (g.state === "done" ? "Đã đạt mục tiêu tuần" : g.state === "unset" ? "Chưa đặt mục tiêu" : "Chưa đạt")}</span></span>
            <span className="ex-goal-bar"><span className="pc">{g.pct === null ? "—" : `${g.pct}%`}</span><Bar pct={g.pct} tone="good" label={g.pct === null ? "Chưa đặt mục tiêu" : `Đạt ${g.pct}%`} /></span>
            <span className="ex-goal-v"><b>{num(g.actual)}</b> / {g.target > 0 ? num(g.target) : "—"}</span>
          </li>
        ))}
      </ul>
      <div className="ex-pfoot"><span>{done}/{goals.length} mục tiêu đạt hoặc vượt · số liệu tuần hiện tại</span><Link href="/goals">Xem kế hoạch ›</Link></div>
    </section>
  );
}

const SIG_STATUS: Record<string, string> = { new: "Mới", in_progress: "Đang xử lý" };
/** Tín hiệu thị trường (chưa xác minh, khác cơ hội trong CRM): dòng gọn, bấm mở ngăn chi tiết có nguồn, hạn, người phụ trách. */
export function MarketSignals({ items }: { items: CeoView["opportunities"] }) {
  return (
    <section className="ex-panel ex-signals" aria-labelledby="ex-sig-h">
      <div className="ex-phead"><h2 id="ex-sig-h">Tín hiệu cơ hội kinh doanh</h2><span className="ex-tag">Chưa xác minh</span><Link href="/director#signals" className="ex-more">Danh sách đầy đủ ›</Link></div>
      {items.length ? (
        <ul className="ex-sig-list">
          {items.map((o) => {
            const owner = positionOf(o.route_agent)?.name ?? o.route_agent;
            return (
              <li key={o.id}>
                <ExecDrawer triggerClass="ex-sig" kicker={`Tín hiệu thị trường · ${SIGNAL_KIND[o.kind] ?? o.kind}`} title={o.title} triggerLabel={`${o.title}. Mở chi tiết`}
                  trigger={<>
                    <span className="ex-sig-main"><b title={o.title}><span className="ex-kind">{SIGNAL_KIND[o.kind] ?? o.kind}</span> {o.title}</b><small title={o.action}>{o.action}</small></span>
                    <span className="ex-sig-meta"><span>{o.province ?? "Chưa rõ tỉnh"}</span><span>{owner} · hạn {ddmm(o.due_at)}</span></span>
                    <span className="ex-sig-score" title="Độ tin cậy do KMC chấm theo quy tắc, không phải xác suất chốt đơn">{Math.round(o.confidence * 100)}%</span>
                  </>}>
                  <dl className="ex-dl">
                    <dt>Trạng thái</dt><dd>{SIG_STATUS[o.status] ?? o.status} · chưa phải cơ hội trong CRM</dd>
                    <dt>Khu vực</dt><dd>{o.province ?? "Chưa xác định"}</dd>
                    <dt>Độ tin cậy</dt><dd>{Math.round(o.confidence * 100)}% (KMC chấm theo quy tắc nguồn, không phải xác suất chốt đơn)</dd>
                    <dt>Tóm tắt</dt><dd>{o.summary}</dd>
                    <dt>Bước tiếp theo</dt><dd>{o.action}</dd>
                    <dt>Phụ trách</dt><dd>{owner} · hạn {fmtDateTime(o.due_at)}</dd>
                    <dt>Nguồn</dt><dd><a href={o.source_url} target="_blank" rel="noopener noreferrer">{o.source_url.replace(/^https?:\/\//, "").slice(0, 80)}</a></dd>
                  </dl>
                  <p className="ex-note">Hành động thực tế (liên hệ, báo giá) đi qua Phễu khách hàng / CRM theo phân quyền. Xác minh chủ đầu tư và phạm vi trước khi tiếp cận.</p>
                  <div className="ex-drawer-acts"><Link className="btn small" href="/director#signals">Xem trong danh sách tín hiệu</Link><Link className="btn small" href="/pipeline">Mở Phễu khách hàng</Link></div>
                </ExecDrawer>
              </li>
            );
          })}
        </ul>
      ) : <p className="ex-empty">Chưa có tín hiệu mới đủ tin cậy (từ 50%).</p>}
      <div className="ex-pfoot"><span>Độ tin cậy do KMC chấm theo quy tắc; cần xác minh trước khi tiếp cận</span><Link href="/pipeline">Mở Phễu khách hàng ›</Link></div>
    </section>
  );
}

/** Hiệu quả & ngân sách AI: chỉ số chính + vị trí cần chú ý; bảng đủ 7 vị trí và chi phí đơn vị trong ngăn chi tiết. */
export function AIResourceSummary({ d, ai, wastePct }: { d: CeoView; ai: AiCost; wastePct: number | null }) {
  const un = d.money.units;
  const pos = ai.positions.map((t) => ({ ...t, pct: pctOf(t.used, t.cap) })).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  const top = pos[0];
  const stuck = d.team.reduce((s, t) => s + t.stuck_30d, 0);
  const creditPct = pctOf(ai.claude.month, ai.claude.credit_vnd);
  const usd = (v: number) => (ai.claude.usd_vnd ? `≈ ${Math.round(v / ai.claude.usd_vnd)} USD` : "");
  const pctLabel = (p: number | null) => (p === null ? "Không đặt" : `${p}%`);
  const dayCell = (l: AiCost["extra"]["lines"][number]) => {
    if (l.img_max !== null) { const p = pctOf(l.img_today ?? 0, l.img_max); return <span className="ex-cap"><Bar pct={p} tone="spend" label={`${l.img_today}/${l.img_max} lượt ảnh hôm nay`} /><span className={`pc ${p !== null && p >= 100 ? "bad" : ""}`}>{l.img_today}/{l.img_max} lượt</span></span>; }
    const p = pctOf(l.today, l.day_cap);
    return l.day_cap === null ? <span className="muted">Không đặt trần ngày</span>
      : <span className="ex-cap" title={`${fmtVnd(l.today)} / ${fmtVnd(l.day_cap)} hôm nay`}><Bar pct={p} tone="spend" label={`${pctLabel(p)} trần ngày`} /><span className={`pc ${p !== null && p >= 100 ? "bad" : ""}`}>{pctLabel(p)}</span></span>;
  };
  return (
    <section className="ex-panel ex-ai" aria-labelledby="ex-ai-h">
      <div className="ex-phead"><h2 id="ex-ai-h">Hiệu quả & chi phí AI</h2><span className="ex-hint">tháng này · tỷ lệ 30 ngày</span><Link href="/ai-resources" className="ex-more">Nguồn lực AI ›</Link></div>
      <div className="ex-ai-stats">
        <div><span>Việc xong hôm nay</span><b>{num(d.today_count)}</b></div>
        <div title="30 ngày: chi phí lượt lỗi + lượt tự kiểm tra / tổng chi AI"><span>Không ra kết quả</span><b className={wastePct !== null && wastePct > 20 ? "warn" : ""}>{wastePct === null ? "N/A" : `${wastePct}%`}</b></div>
        <div title="30 ngày: tổng chi AI / số lead đủ điều kiện hoặc yêu cầu báo giá"><span>Chi phí / lead đủ ĐK</span><b className={un.per_qualified_lead === null ? "na" : ""}>{un.per_qualified_lead === null ? "N/A" : fmtVndShort(un.per_qualified_lead)}</b></div>
        <div title="30 ngày: việc AI thất bại hoặc bị chặn"><span>Việc đang vướng</span><b className={stuck > 0 ? "warn" : ""}>{num(stuck)}</b></div>
      </div>
      <table className="ex-ai-rows">
        <caption className="sr-only">Chi phí AI tháng: phần có thể phát sinh tiền và phần trong gói Claude Max</caption>
        <thead><tr><th>Có thể phát sinh tiền</th><th className="num">Tháng</th><th>Hôm nay / trần ngày</th></tr></thead>
        <tbody>{ai.extra.lines.map((l) => (
          <tr key={l.key}><td>{l.label}</td><td className="num">{fmtVnd(l.month)}</td><td>{dayCell(l)}</td></tr>
        ))}</tbody>
        <tbody className="ex-ai-in">
          <tr><th scope="rowgroup" colSpan={3}>Trong gói Claude Max · không phát sinh tiền</th></tr>
          <tr><td title={ai.claude.locked ? "Auto-reload đã tắt: hết credits thì AI Claude dừng, không tính thêm tiền" : "Chưa xác nhận tắt auto-reload"}>Credits API {ai.claude.credit_usd ?? "?"} USD</td><td className="num">{fmtVnd(ai.claude.month)}</td>
            <td><span className="ex-cap"><Bar pct={creditPct} tone="spend" label={`${pctLabel(creditPct)} credits`} /><span className={`pc ${creditPct !== null && creditPct >= 100 ? "bad" : ""}`}>{creditPct === null ? "N/A" : `~${creditPct}%`}</span></span></td></tr>
          {top && <tr><td><Link href={`/team#${top.position_id}`}>{top.name}</Link> <span className="muted">(cao nhất)</span></td><td className="num">{fmtVnd(top.used)}</td>
            <td><span className="ex-cap"><Bar pct={top.pct} tone="spend" label={`${pctLabel(top.pct)} trần vị trí`} /><span className={`pc ${top.pct !== null && top.pct >= 100 ? "bad" : ""}`}>{pctLabel(top.pct)}</span></span></td></tr>}
        </tbody>
      </table>
      <div className="ex-pfoot">
        <span>{ai.extra.month_cap ? `Ngoài gói: ${fmtVnd(ai.extra.month)} / trần ${fmtVnd(ai.extra.month_cap)}` : "Ngoài gói: chưa có trần tháng, chỉ trần ngày"}</span>
        <ExecDrawer trigger={<>Chi tiết chi phí ›</>} title="Chi phí AI: ngoài gói và trong gói" kicker="Nguồn lực AI">
          <h3 className="ex-h3">Có thể phát sinh tiền (GPT API, Gemini/API ảnh)</h3>
          <div className="table-wrap"><table>
            <thead><tr><th>Tác tử</th><th className="num">Tháng</th><th className="num">Hôm nay</th><th className="num">Trần ngày</th></tr></thead>
            <tbody>{ai.extra.lines.map((l) => (
              <tr key={l.key}><td><b>{l.label}</b></td><td className="num">{fmtVnd(l.month)}</td><td className="num">{fmtVnd(l.today)}{l.img_today !== null ? ` · ${l.img_today} lượt ảnh` : ""}</td>
                <td className="num">{l.img_max !== null ? `${l.img_max} lượt ảnh` : l.day_cap === null ? "Không đặt" : fmtVnd(l.day_cap)}</td></tr>
            ))}</tbody>
          </table></div>
          <p className="ex-note">Trần tháng ngoài gói: {ai.extra.month_cap ? fmtVnd(ai.extra.month_cap) : "chưa đặt (hết trần sẽ tự dừng GPT API và tạo ảnh khi CEO duyệt mức)"}.</p>
          <h3 className="ex-h3">Trong gói Claude Max (credits {ai.claude.credit_usd ?? "?"} USD, {ai.claude.locked ? "đã tắt tự nạp" : "chưa xác nhận tắt tự nạp"})</h3>
          <dl className="ex-dl">
            <dt>Đã dùng tháng này</dt><dd>{fmtVnd(ai.claude.month)} {usd(ai.claude.month)}{creditPct !== null ? ` · ~${creditPct}% credits` : ""}</dd>
          </dl>
          <div className="table-wrap"><table>
            <thead><tr><th>Vị trí</th><th className="num">Việc xong (30 ngày)</th><th className="num">Đang vướng</th><th className="num">Chi tháng tính trần</th><th className="num">Trần vị trí</th></tr></thead>
            <tbody>{pos.map((t) => { const tm = d.team.find((x) => x.position_id === t.position_id); return (
              <tr key={t.position_id}><td><Link href={`/team#${t.position_id}`}><b>{t.name}</b></Link></td><td className="num">{tm?.done_30d ?? "N/A"}</td><td className="num">{tm?.stuck_30d ?? "N/A"}</td><td className="num">{fmtVnd(t.used)}</td>
                <td className="num">{t.cap > 0 ? `${pctLabel(t.pct)} / ${fmtVnd(t.cap)}` : "Không đặt"}</td></tr>); })}</tbody>
          </table></div>
          <p className="ex-note">Chi tháng tính trần = đúng số cổng chặn dùng, không tính việc tự đánh giá (đề thi, chấm, benchmark có trần riêng). Chạm trần thì việc của vị trí bị chặn; đây là chia credits Claude, không phải tiền phát sinh.</p>
          <h3 className="ex-h3">Chi phí trên mỗi kết quả (30 ngày, mọi nguồn)</h3>
          <dl className="ex-dl">
            <dt>Tổng chi AI 30 ngày</dt><dd>{fmtVnd(un.total)}</dd>
            <dt>Mỗi lead đủ điều kiện</dt><dd>{un.per_qualified_lead === null ? "N/A (chưa có lead đủ điều kiện)" : fmtVnd(un.per_qualified_lead)}</dd>
            <dt>Mỗi bài đã đăng</dt><dd>{un.per_article === null ? "N/A" : fmtVnd(un.per_article)}</dd>
            <dt>Mỗi việc hoàn thành</dt><dd>{un.per_task === null ? "N/A" : fmtVnd(un.per_task)}</dd>
            <dt>Không ra kết quả</dt><dd>{wastePct === null ? "N/A" : `${wastePct}% (lỗi ${fmtVnd(un.waste)} + tự kiểm tra ${fmtVnd(un.evals)})`}</dd>
          </dl>
          <div className="ex-drawer-acts"><Link className="btn small" href="/ai-resources">Nguồn lực AI</Link><Link className="btn small" href="/team">Nhân sự AI</Link><Link className="btn small" href="/analytics/cost">Ngân sách & chi phí</Link></div>
        </ExecDrawer>
      </div>
    </section>
  );
}

/** Hoạt động hôm nay + điều hành CMO AI: tóm tắt một dòng, chi tiết trong ngăn. Mở ngăn không chạy AI; giao việc chỉ khi bấm gửi. */
export function DailyActivityStrip({ d, quickTask }: { d: CeoView; quickTask: ReactNode | null }) {
  return (
    <nav className="ex-bottom" aria-label="Hoạt động và điều hành">
      <ExecDrawer trigger={<>Hôm nay: <b>{num(d.today_count)} việc đã xong</b></>} title={`Hôm nay đã xong (${d.today_count})`} kicker="Hoạt động hôm nay">
        {d.today.length ? <ul className="list">{d.today.map((t, i) => (
          <li key={i}><Link href={`/tasks/${t.root_id}`} className="item-title">{t.title}</Link><div className="muted">{positionOf(t.agent_id)?.name ?? t.agent_id}{t.summary ? ` · ${t.summary.slice(0, 160)}` : ""}</div></li>
        ))}</ul> : <p className="ex-empty">Hôm nay chưa có việc nào hoàn thành.</p>}
        <div className="ex-drawer-acts"><Link className="btn small" href="/tasks">Xem tất cả việc</Link></div>
      </ExecDrawer>
      <ExecDrawer trigger={<>Tiếp theo{d.next_label ? ` (${d.next_label})` : ""}: <b>{d.next.length} việc</b></>} title={`Kế hoạch tiếp theo${d.next_label ? ` (${d.next_label})` : ""}`} kicker="Kế hoạch CMO AI">
        {d.next.length ? <ul className="list">{d.next.map((p, i) => (
          <li key={i}>{p.task}<div className="muted">{p.role === "ceo" ? <b>Anh</b> : p.agent}{p.due ? ` · hạn ${p.due.slice(8, 10)}/${p.due.slice(5, 7)}` : ""}{p.auto ? " · AI tự làm" : ""}</div></li>
        ))}</ul> : <p className="ex-empty">CMO AI lập kế hoạch ngày sau 06:00.</p>}
      </ExecDrawer>
      {quickTask && <ExecDrawer trigger={<>+ Giao việc CMO AI</>} triggerClass="ex-linkbtn strong" title="Giao việc cho đội AI" kicker="CMO AI">{quickTask}</ExecDrawer>}
      <Link href="/chat">Trao đổi CMO AI</Link>
      <Link href="/system">Tình trạng hệ thống</Link>
      <Link href="/reports">Báo cáo</Link>
    </nav>
  );
}
