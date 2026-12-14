import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { PageHead, Empty, When, Chip } from "@/components/ui";
import { loadPerformance, METRIC_LABEL, SCORE_METRICS, LESSON_WINDOW, MIN_UNITS, type Channel, type PerfUnitRow } from "@/core/performance";

type SP = Promise<Record<string, string | string[] | undefined>>;
const LESSON_STATUS: Record<string, { label: string; cls: string }> = { candidate: { label: "Ứng viên", cls: "" }, active: { label: "Đang áp dụng", cls: "ok" }, retired: { label: "Đã thu hồi", cls: "warn" } };
const CH: Record<Channel, string> = { website: "Web kavix.vn", facebook: "Facebook Kavix Việt Nam" };
const fmt = (v: number | undefined) => (typeof v === "number" ? v.toLocaleString("vi-VN") : "—");
const scoreCls = (s: number | null) => (s === null ? "" : s >= 130 ? "ok" : s <= 77 ? "warn" : "");

function Units({ rows, ch }: { rows: PerfUnitRow[]; ch: Channel }) {
  const keys = SCORE_METRICS[ch];
  if (!rows.length) return <Empty>Chưa có bài nào.</Empty>;
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Bài</th><th>Ngày đăng</th><th className="num">Điểm 7 ngày</th><th className="num">Điểm 28 ngày</th>{keys.map((k) => <th key={k} className="num">{METRIC_LABEL[k] ?? k} (28 ngày, hoặc 7)</th>)}</tr></thead>
      <tbody>{rows.map((u) => { const m = u.m28 ?? u.m7 ?? {}; return (
        <tr key={u.id}>
          <td>{u.url ? <a href={u.url} target="_blank" rel="noopener noreferrer">{u.title}</a> : u.title}{u.kmc && <span className="muted"> · KMC viết</span>}</td>
          <td><When d={u.published_at} /></td>
          <td className="num"><span className={`chip ${scoreCls(u.s7)}`}>{u.s7 ?? "—"}</span></td>
          <td className="num"><span className={`chip ${scoreCls(u.s28)}`}>{u.s28 ?? "—"}</span></td>
          {keys.map((k) => <td key={k} className="num">{fmt(m[k])}</td>)}
        </tr>); })}</tbody>
    </table></div>
  );
}

/** Hiệu quả từng bài đăng + bài học rút từ số liệu (CEO 14/12/2026). Số thật từ Search Console, GA4, Facebook; 0 đ AI. */
export default async function ContentPerformancePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("report.read");
  const bc = typeof sp.bc === "string" && /^[0-9a-f-]{36}$/.test(sp.bc) ? sp.bc : null;
  const d = await db(u, async (c) => ({
    perf: await loadPerformance(c),
    archive: (await c.query("select id, report_date, body->'period' period from kmc.reports where report_type = 'content_monthly' order by report_date desc limit 12")).rows as { id: string; report_date: Date; period: { from: string; to: string } }[],
    saved: bc ? (await c.query("select report_date, body from kmc.reports where id = $1 and report_type = 'content_monthly'", [bc])).rows[0] ?? null : null,
  }));
  const st = d.perf.status as { last_sync_at?: string; web?: string; facebook?: string } | null;
  return (
    <>
      <PageHead title="Hiệu quả bài đăng" sub="Điểm mỗi bài so với trung vị các bài cùng kênh (100 = ngang trung vị). Bài tốt và kém được so theo đặc điểm để rút bài học cho bài sau." >
        <Link className="btn small" href="/content">← Content Studio</Link>
      </PageHead>
      <section className="card">
        <h2>Nguồn số liệu</h2>
        {st ? <ul className="list">
          <li>Lần đọc gần nhất: <When d={st.last_sync_at ?? null} /></li>
          <li>Web: {st.web ?? "—"}</li>
          <li>Facebook: {st.facebook ?? "—"}</li>
        </ul> : <Empty>Chưa đọc số lần nào. KMC đọc ngày 1 lần sau 06:00.</Empty>}
        <p className="muted">Web: Search Console và GA4 theo từng trang (GA4 chỉ có số từ ngày tạo tài sản). Facebook: người xem, lượt bấm, tương tác của từng bài. Bài cần đủ {LESSON_WINDOW.facebook} ngày (Facebook) hoặc {LESSON_WINDOW.website} ngày (web) mới vào so sánh; cần ít nhất {MIN_UNITS} bài có điểm mỗi kênh mới rút bài học.</p>
      </section>
      {d.saved && (
        <section className="card"><h2>Báo cáo tháng {String((d.saved.body as { period: { from: string } }).period.from).slice(5, 7)}/{String((d.saved.body as { period: { from: string } }).period.from).slice(0, 4)}</h2>
          {(["website", "facebook"] as Channel[]).map((ch) => { const b = (d.saved!.body as Record<string, { posts: number; scored: number; top: PerfUnitRow[]; bottom: PerfUnitRow[] }>)[ch]; return (
            <div key={ch}><h3>{CH[ch]}: {b.posts} bài, {b.scored} bài có điểm</h3>
              {b.top.length > 0 && <p>Tốt nhất: {b.top.map((x) => `${x.title} (${x.s28 ?? x.s7})`).join("; ")}</p>}
              {b.bottom.length > 0 && <p>Kém nhất: {b.bottom.map((x) => `${x.title} (${x.s28 ?? x.s7})`).join("; ")}</p>}
            </div>); })}
        </section>
      )}
      {(["website", "facebook"] as Channel[]).map((ch) => (
        <section className="card" key={ch}><h2>{CH[ch]}</h2><Units ch={ch} rows={d.perf.units.filter((x) => x.channel === ch)} /></section>
      ))}
      <section className="card">
        <h2>Bài học từ số liệu</h2>
        {d.perf.lessons.length === 0 ? <Empty>Chưa có bài học: cần đủ bài có điểm và chênh lệch rõ giữa các nhóm bài.</Empty> : (
          <ul className="list">{d.perf.lessons.map((l) => { const e = (l.effect ?? {}) as Record<string, unknown> & { after_effect?: { verdict: string; before: { n: number; median: number | null }; after: { n: number; median: number | null } } }; return (
            <li key={l.id}>
              <div className="row between"><span>{l.lesson}</span><Chip map={LESSON_STATUS} value={l.status} /></div>
              <div className="muted">
                {String(e.label ?? "")}: điểm trung vị có {String(e.med_with ?? "—")} ({String(e.n_with ?? "—")} bài) / không có {String(e.med_without ?? "—")} ({String(e.n_without ?? "—")} bài), cửa sổ {String(e.window ?? "—")} ngày
                {e.actionable ? " · đưa vào lệnh viết bài" : " · chỉ báo cáo (người quyết)"}
                {e.after_effect && ` · sau khi áp dụng: ${e.after_effect.after.n} bài, trung vị ${e.after_effect.after.median ?? "—"} (trước ${e.after_effect.before.median ?? "—"}) — ${e.after_effect.verdict === "effective" ? "hiệu quả" : e.after_effect.verdict === "ineffective" ? "không hiệu quả" : e.after_effect.verdict === "no_change" ? "chưa thấy khác" : "đang đo"}`}
                {" · "}<When d={l.updated_at} />
              </div>
            </li>); })}</ul>
        )}
      </section>
      {d.archive.length > 0 && (
        <section className="card"><h2>Báo cáo tháng</h2>
          <ul className="list">{d.archive.map((a) => <li key={a.id}><Link href={`/content/hieu-qua?bc=${a.id}`}>Tháng {a.period.from.slice(5, 7)}/{a.period.from.slice(0, 4)}</Link></li>)}</ul>
        </section>
      )}
    </>
  );
}
