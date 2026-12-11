import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { PageHead, Empty, When } from "@/components/ui";
import { periodOf, loadAdsReport, checkGoogleTargets, derive, PLATFORMS, PLATFORM_LABEL, STATUS_LABEL, isLive, viDate, ZERO_FUNNEL, type AdsReport, type Platform } from "@/v31/ads/report";
import { AdsTabs, PeriodBar, DailyBars, Notes, TargetTable, vnd, int, pct, ratio, one, type SP } from "../parts";
import { PrintButton } from "../PrintButton";

const KIND: Record<string, string> = { ads_weekly: "Tuần", ads_monthly: "Tháng" };

/** Báo cáo quảng cáo tổng hợp: Google + Facebook + tổng, theo kỳ; báo cáo định kỳ tuần/tháng KMC tự lập. CEO 11/12/2026. */
export default async function AdsReportPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("report.read");
  const saved = one(sp.bc);
  const custom = { from: one(sp.tu), to: one(sp.den) };
  const period = periodOf(one(sp.ky), new Date(), custom);
  const d = await db(u, async (c) => {
    const archive = (await c.query(
      `select id, report_type, report_date, body->'period'->>'from' pfrom, body->'period'->>'to' pto, created_at
         from kmc.reports where report_type in ('ads_weekly','ads_monthly') order by report_date desc, report_type limit 24`).catch(() => ({ rows: [] }))).rows as { id: string; report_type: string; report_date: Date; pfrom: string; pto: string; created_at: Date }[];
    if (saved && /^[0-9a-f-]{36}$/.test(saved)) {
      const r = (await c.query("select report_type, body, created_at from kmc.reports where id = $1 and report_type in ('ads_weekly','ads_monthly')", [saved])).rows[0];
      if (r) return { rep: r.body as AdsReport, savedKind: r.report_type as string, savedAt: r.created_at as Date, archive };
    }
    return { rep: await loadAdsReport(c, period), savedKind: null, savedAt: null, archive };
  });
  const r = d.rep;
  const csvQs = new URLSearchParams(r.period.key === "tuy-chon" ? { tu: r.period.from, den: r.period.to } : { ky: r.period.key }).toString();

  type RowDef = [string, (p: Platform | "all") => string];
  const blk = (p: Platform | "all") => (p === "all" ? r.all : r.platforms[p]);
  const rows: RowDef[] = [
    ["Chi quảng cáo", (p) => vnd(blk(p).totals.spend)],
    ["Chi kỳ trước", (p) => vnd(p === "all" ? r.platforms.google.prev.totals.spend + r.platforms.meta.prev.totals.spend : r.platforms[p].prev.totals.spend)],
    ["Lượt hiển thị", (p) => int(blk(p).totals.impressions)],
    ["Lượt bấm", (p) => int(blk(p).totals.clicks)],
    ["CTR", (p) => pct(blk(p).derived.ctr)],
    ["Giá mỗi lượt bấm", (p) => vnd(blk(p).derived.cpc)],
    ["Chuyển đổi Google", (p) => (p === "meta" ? "—" : int(p === "all" ? r.platforms.google.totals.conversions : blk(p).totals.conversions))],
    ["Cuộc trò chuyện Facebook", (p) => (p === "google" ? "—" : int(r.platforms.meta.totals.conversions))],
    ["Lead điền form Facebook", (p) => (p === "google" ? "—" : int(r.platforms.meta.totals.platformLeads))],
    ["Lead vào CRM", (p) => int(blk(p).funnel.leads)],
    ["Lead đủ điều kiện", (p) => int(blk(p).funnel.qualified)],
    ["Tỷ lệ đủ điều kiện", (p) => pct(blk(p).derived.qualifiedRate)],
    ["Chi / lead CRM", (p) => vnd(blk(p).derived.costPerLead)],
    ["Chi / lead đủ điều kiện", (p) => vnd(blk(p).derived.costPerQualified)],
    ["Yêu cầu báo giá", (p) => int(blk(p).funnel.rfq)],
    ["Đơn hàng", (p) => int(blk(p).funnel.orders)],
    ["Doanh thu", (p) => vnd(blk(p).funnel.revenue)],
    ["Chi / đơn (CPA)", (p) => vnd(blk(p).derived.cpa)],
    ["ROAS (doanh thu / chi)", (p) => ratio(blk(p).derived.roas)],
  ];
  const cols: (Platform | "all")[] = ["google", "meta", "all"];

  return (
    <>
      <PageHead title="Báo cáo quảng cáo tổng hợp" sub="Google và Facebook trong cùng một kỳ, từ chi phí đến lead, báo giá, đơn hàng. Số thật từ nền tảng quảng cáo và CRM.">
        <div className="row" style={{ gap: 6 }}>
          {!d.savedKind && <a className="btn small" href={`/api/ads/report?${csvQs}`}>Tải Excel (CSV)</a>}
          <PrintButton />
        </div>
      </PageHead>
      <AdsTabs active="/ads/bao-cao" />
      {d.savedKind ? (
        <div className="card">
          <b>Báo cáo {KIND[d.savedKind]?.toLowerCase()} lưu lúc <When d={d.savedAt} /></b>: {viDate(r.period.from)} – {viDate(r.period.to)}. Số liệu tại thời điểm lập, không thay đổi về sau.
          {" "}<Link href={`/ads/bao-cao?tu=${r.period.from}&den=${r.period.to}`}>Xem số mới nhất cho kỳ này →</Link>
        </div>
      ) : <PeriodBar base="/ads/bao-cao" period={period} />}

      <section className="card">
        <h3>Tóm tắt — {r.period.label} ({viDate(r.period.from)} – {viDate(r.period.to)})</h3>
        <div className="table-wrap"><table>
          <thead><tr><th>Chỉ số</th>{cols.map((p) => <th key={p} className="num">{p === "all" ? "Tổng" : PLATFORM_LABEL[p]}</th>)}</tr></thead>
          <tbody>{rows.map(([label, f]) => <tr key={label}><td>{label}</td>{cols.map((p) => <td key={p} className="num">{p === "all" ? <b>{f(p)}</b> : f(p)}</td>)}</tr>)}</tbody>
        </table></div>
        <p className="muted">Số liệu đồng bộ lần cuối: {r.lastSync ? <When d={r.lastSync} /> : "chưa"}. Kỳ so sánh: {viDate(r.prevPeriod.from)} – {viDate(r.prevPeriod.to)}. “—” là chưa có số hoặc không áp dụng.</p>
      </section>

      <div className="grid two">
        <section className="card">
          <h3>Nhận xét</h3>
          <Notes notes={r.notes} />
        </section>
        <section className="card">
          <h3>Trần chi tháng này</h3>
          <ul className="list">{PLATFORMS.map((p) => { const b = r.platforms[p]; return (
            <li key={p}><b>{PLATFORM_LABEL[p]}</b>: đã chi {vnd(b.monthSpend)}{b.caps.month ? ` / trần ${vnd(b.caps.month)} (${pct(b.monthSpend / b.caps.month)})` : " · chưa đặt trần"}{b.caps.day ? ` · ${vnd(b.caps.day)}/ngày` : ""} · {b.activeCampaigns} chiến dịch đang chạy</li>); })}
          </ul>
          <h3 style={{ marginTop: 12 }}>Mục tiêu Google</h3>
          <TargetTable checks={checkGoogleTargets(r.platforms.google.totals, r.platforms.google.funnel, r.platforms.google.derived)} />
        </section>
      </div>

      <section className="card">
        <h3>Chi theo ngày</h3>
        <DailyBars rows={r.daily} platforms={["google", "meta"]} />
      </section>

      <section className="card">
        <h3>Chiến dịch</h3>
        {r.campaigns.length === 0 ? <Empty>Chưa có chiến dịch nào.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Nền tảng</th><th>Chiến dịch</th><th>Trạng thái</th><th className="num">Chi</th><th className="num">Hiển thị</th><th className="num">Bấm</th><th className="num">CTR</th><th className="num">Kết quả</th><th className="num">Chi / kết quả</th><th className="num">Lead CRM / đủ ĐK</th></tr></thead>
            <tbody>{r.campaigns.map((c) => { const res = c.platform === "google" ? c.conversions : c.conversions + c.platformLeads; return (
              <tr key={`${c.platform}${c.id}`}>
                <td>{PLATFORM_LABEL[c.platform]}</td><td>{c.name}</td><td><span className={`chip ${isLive(c.status) ? "ok" : ""}`}>{STATUS_LABEL(c.status)}</span></td>
                <td className="num">{vnd(c.spend)}</td><td className="num">{int(c.impressions)}</td><td className="num">{int(c.clicks)}</td><td className="num">{pct(c.impressions ? c.clicks / c.impressions : null)}</td>
                <td className="num">{int(res)}</td><td className="num">{c.spend > 0 && res > 0 ? vnd(c.spend / res) : "—"}</td><td className="num">{c.leads} / {c.qualified}</td>
              </tr>); })}
            </tbody>
          </table></div>
        )}
        <p className="muted">Kết quả: Google = chuyển đổi; Facebook = cuộc trò chuyện + lead điền form.</p>
      </section>

      <section className="card">
        <h3>Theo ngày</h3>
        <div className="table-wrap"><table>
          <thead><tr><th>Ngày</th><th className="num">Google: chi</th><th className="num">bấm</th><th className="num">chuyển đổi</th><th className="num">Facebook: chi</th><th className="num">bấm</th><th className="num">trò chuyện + form</th><th className="num">Tổng chi</th></tr></thead>
          <tbody>{[...new Set(r.daily.map((x) => x.date))].reverse().map((day) => {
            const g = r.daily.find((x) => x.date === day && x.platform === "google")!, m = r.daily.find((x) => x.date === day && x.platform === "meta")!;
            return (<tr key={day}><td>{viDate(day)}</td><td className="num">{vnd(g.spend)}</td><td className="num">{int(g.clicks)}</td><td className="num">{int(g.conversions)}</td><td className="num">{vnd(m.spend)}</td><td className="num">{int(m.clicks)}</td><td className="num">{int(m.conversions + m.platformLeads)}</td><td className="num"><b>{vnd(g.spend + m.spend)}</b></td></tr>);
          })}</tbody>
          <tfoot><tr><td><b>Cộng</b></td>
            <td className="num"><b>{vnd(r.platforms.google.totals.spend)}</b></td><td className="num">{int(r.platforms.google.totals.clicks)}</td><td className="num">{int(r.platforms.google.totals.conversions)}</td>
            <td className="num"><b>{vnd(r.platforms.meta.totals.spend)}</b></td><td className="num">{int(r.platforms.meta.totals.clicks)}</td><td className="num">{int(derive("meta", r.platforms.meta.totals, ZERO_FUNNEL).results)}</td>
            <td className="num"><b>{vnd(r.all.totals.spend)}</b></td></tr></tfoot>
        </table></div>
      </section>

      <section className="card">
        <h3>Báo cáo định kỳ đã lưu</h3>
        <p className="muted">KMC tự lập lúc 07:30 thứ Hai (tuần trước) và ngày 1 (tháng trước), lưu lại số liệu tại thời điểm lập và báo CEO, Marketing trong mục Thông báo.</p>
        {d.archive.length === 0 ? <Empty>Chưa có báo cáo định kỳ. Bản đầu tiên: thứ Hai tới.</Empty> : (
          <ul className="list">{d.archive.map((a) => (
            <li key={a.id}><Link href={`/ads/bao-cao?bc=${a.id}`}>Báo cáo {KIND[a.report_type]?.toLowerCase()} {a.pfrom ? `${viDate(a.pfrom)} – ${viDate(a.pto)}` : ""}</Link> <span className="muted">· lập <When d={a.created_at} /></span></li>))}
          </ul>
        )}
      </section>
    </>
  );
}
