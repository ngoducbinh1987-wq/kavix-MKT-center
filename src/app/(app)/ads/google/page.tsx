import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { PageHead, Empty, When } from "@/components/ui";
import { periodOf, loadAdsReport, levelRows, recentLeads, checkGoogleTargets, derive, STAGE_LABEL, STATUS_LABEL, isLive, viDate } from "@/v31/ads/report";
import { AdsTabs, PeriodBar, Tile, CapMeter, DailyBars, TargetTable, Notes, vnd, int, pct, one, type SP } from "../parts";

/** Theo dõi Google Ads: chi, hiển thị, bấm, chuyển đổi, lead CRM, mục tiêu CEO, chiến dịch, từ khóa, cụm từ khách tìm. CEO 11/12/2026. */
export default async function GoogleAdsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("report.read");
  const period = periodOf(one(sp.ky), new Date(), { from: one(sp.tu), to: one(sp.den) });
  const d = await db(u, async (c) => {
    const rep = await loadAdsReport(c, period);
    const integ = (await c.query("select last_sync_at, last_error from kmc.integrations where provider = 'google_ads'")).rows[0] as { last_sync_at: Date | null; last_error: string | null } | undefined;
    return {
      rep, integ,
      keywords: await levelRows(c, "google", "keyword", period, 25),
      terms: await levelRows(c, "google", "search_term", period, 25),
      leads: await recentLeads(c, "google", period),
    };
  });
  const b = d.rep.platforms.google, t = b.totals, f = b.funnel, x = b.derived, p = b.prev;
  const camps = d.rep.campaigns.filter((c) => c.platform === "google");
  const days = d.rep.daily.filter((r) => r.platform === "google");
  const notes = d.rep.notes.filter((n) => !n.startsWith("Facebook"));
  const waste = d.terms.filter((s) => s.spend > 0 && s.conversions === 0).slice(0, 10);

  return (
    <>
      <PageHead title="Quảng cáo Google" sub="Số liệu thật đồng bộ từ Google Ads mỗi giờ, nối với lead và đơn hàng trong CRM. Chưa có số thì để trống, không ước tính." />
      <AdsTabs active="/ads/google" />
      <PeriodBar base="/ads/google" period={period} />

      <section className="card">
        <h3>Chỉ số chính — {period.label}</h3>
        <div className="kpis">
          <Tile label="Chi quảng cáo" value={vnd(t.spend)} prev={vnd(p.totals.spend)} />
          <Tile label="Lượt hiển thị" value={int(t.impressions)} prev={int(p.totals.impressions)} />
          <Tile label="Lượt bấm" value={int(t.clicks)} prev={int(p.totals.clicks)} />
          <Tile label="CTR" value={pct(x.ctr)} prev={pct(p.derived.ctr)} />
          <Tile label="Giá mỗi lượt bấm (CPC)" value={vnd(x.cpc)} prev={vnd(p.derived.cpc)} />
          <Tile label="Chuyển đổi Google" value={int(t.conversions)} prev={int(p.totals.conversions)} />
          <Tile label="Lead vào CRM" value={int(f.leads)} prev={int(p.funnel.leads)} />
          <Tile label="Lead đủ điều kiện" value={int(f.qualified)} prev={int(p.funnel.qualified)} />
          <Tile label="Chi / lead đủ điều kiện" value={vnd(x.costPerQualified)} prev={vnd(p.derived.costPerQualified)} />
          <Tile label="Đơn hàng / doanh thu" value={`${int(f.orders)} / ${vnd(f.revenue)}`} hint={x.roas !== null ? `ROAS ${x.roas.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}` : undefined} />
        </div>
        <p className="muted">Kỳ trước: {viDate(d.rep.prevPeriod.from)} – {viDate(d.rep.prevPeriod.to)}. Đồng bộ lần cuối: {d.rep.lastSync ? <When d={d.rep.lastSync} /> : "chưa"}{d.integ?.last_error && !/:\s*\d+ đối tượng/.test(d.integ.last_error) ? <> · {d.integ.last_error}</> : null}.</p>
      </section>

      <div className="grid two">
        <section className="card">
          <h3>Mục tiêu CEO giao</h3>
          <TargetTable checks={checkGoogleTargets(t, f, x)} />
          <p className="muted">Chỉ đánh giá khi đủ số: CTR từ 500 lượt hiển thị, lead/bấm từ 50 lượt bấm, tỷ lệ đủ điều kiện từ 5 lead.</p>
        </section>
        <section className="card">
          <h3>Trần chi và nhận xét</h3>
          <CapMeter spent={b.monthSpend} month={b.caps.month} day={b.caps.day} />
          <div style={{ marginTop: 10 }}><Notes notes={notes} /></div>
        </section>
      </div>

      <section className="card">
        <h3>Chi theo ngày</h3>
        <DailyBars rows={days} platforms={["google"]} />
        <details>
          <summary>Bảng số theo ngày</summary>
          <div className="table-wrap"><table>
            <thead><tr><th>Ngày</th><th className="num">Chi</th><th className="num">Hiển thị</th><th className="num">Bấm</th><th className="num">CTR</th><th className="num">CPC</th><th className="num">Chuyển đổi</th></tr></thead>
            <tbody>{[...days].reverse().map((r) => { const y = derive("google", r, { leads: 0, qualified: 0, rfq: 0, won: 0, orders: 0, revenue: 0 }); return (
              <tr key={r.date}><td>{viDate(r.date)}</td><td className="num">{vnd(r.spend)}</td><td className="num">{int(r.impressions)}</td><td className="num">{int(r.clicks)}</td><td className="num">{pct(y.ctr)}</td><td className="num">{vnd(y.cpc)}</td><td className="num">{int(r.conversions)}</td></tr>); })}
            </tbody>
          </table></div>
        </details>
      </section>

      <section className="card">
        <h3>Chiến dịch</h3>
        {camps.length === 0 ? <Empty>Chưa có chiến dịch Google nào trên tài khoản.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Chiến dịch</th><th>Trạng thái</th><th className="num">Ngân sách/ngày</th><th className="num">Chi</th><th className="num">Hiển thị</th><th className="num">Bấm</th><th className="num">CTR</th><th className="num">Chuyển đổi</th><th className="num">Lead / đủ ĐK</th></tr></thead>
            <tbody>{camps.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td><td><span className={`chip ${isLive(c.status) ? "ok" : ""}`}>{STATUS_LABEL(c.status)}</span></td>
                <td className="num">{vnd(c.daily)}</td><td className="num">{vnd(c.spend)}</td><td className="num">{int(c.impressions)}</td><td className="num">{int(c.clicks)}</td>
                <td className="num">{pct(c.impressions ? c.clicks / c.impressions : null)}</td><td className="num">{int(c.conversions)}</td><td className="num">{c.leads} / {c.qualified}</td>
              </tr>))}
            </tbody>
          </table></div>
        )}
        <p className="muted">Bật, tạm dừng, đổi ngân sách: ở mục <Link href="/ads">Điều hành</Link> (tăng chi cần CEO duyệt).</p>
      </section>

      <div className="grid two">
        <section className="card">
          <h3>Từ khóa</h3>
          {d.keywords.length === 0 ? <Empty>Chưa có từ khóa nào có lượt hiển thị trong kỳ.</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Từ khóa</th><th className="num">Chi</th><th className="num">Bấm</th><th className="num">CTR</th><th className="num">Chuyển đổi</th></tr></thead>
              <tbody>{d.keywords.map((k) => (
                <tr key={k.id}><td>{k.name}{k.meta.match ? <span className="muted"> · {String(k.meta.match).toLowerCase()}</span> : null}</td><td className="num">{vnd(k.spend)}</td><td className="num">{int(k.clicks)}</td><td className="num">{pct(k.impressions ? k.clicks / k.impressions : null)}</td><td className="num">{int(k.conversions)}</td></tr>))}
              </tbody>
            </table></div>
          )}
        </section>
        <section className="card">
          <h3>Cụm từ khách đã tìm</h3>
          {d.terms.length === 0 ? <Empty>Chưa có cụm từ tìm kiếm nào trong kỳ.</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Cụm từ</th><th className="num">Chi</th><th className="num">Bấm</th><th className="num">Chuyển đổi</th></tr></thead>
              <tbody>{d.terms.map((s) => (
                <tr key={s.id}><td>{s.name}</td><td className="num">{vnd(s.spend)}</td><td className="num">{int(s.clicks)}</td><td className="num">{int(s.conversions)}</td></tr>))}
              </tbody>
            </table></div>
          )}
          {waste.length > 0 && <p className="muted">Tốn tiền chưa ra chuyển đổi: {waste.map((w) => `“${w.name}” (${vnd(w.spend)})`).join(", ")}. KMC kiểm tra hằng ngày và đề xuất thêm từ khóa phủ định.</p>}
        </section>
      </div>

      <section className="card">
        <h3>Lead từ Google trong kỳ</h3>
        {d.leads.length === 0 ? <Empty>Chưa có lead nào từ Google trong kỳ.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Thời gian</th><th>Khách</th><th>Tỉnh</th><th>Ưu tiên</th><th>Giai đoạn</th><th>Chiến dịch</th></tr></thead>
            <tbody>{d.leads.map((l) => (
              <tr key={l.id}><td><When d={l.created_at} /></td><td><Link href={`/crm/leads/${l.id}`}>{l.company ?? l.name ?? "—"}</Link></td><td>{l.province ?? "—"}</td><td>{l.priority ?? "—"}</td><td>{STAGE_LABEL[l.stage] ?? l.stage}</td><td>{l.campaign ?? "—"}</td></tr>))}
            </tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
