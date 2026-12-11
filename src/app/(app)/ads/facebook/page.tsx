import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { PageHead, Empty, When } from "@/components/ui";
import { periodOf, loadAdsReport, levelRows, recentLeads, derive, STAGE_LABEL, STATUS_LABEL, isLive, viDate, ZERO_FUNNEL } from "@/v31/ads/report";
import { AdsTabs, PeriodBar, Tile, CapMeter, DailyBars, Notes, vnd, int, pct, one, type SP } from "../parts";

const ACCOUNT_STATUS: Record<number, { label: string; cls: string }> = {
  1: { label: "Hoạt động", cls: "ok" }, 2: { label: "Bị vô hiệu hóa", cls: "bad" }, 3: { label: "Chưa thanh toán", cls: "bad" },
  7: { label: "Meta đang xét rủi ro", cls: "warn" }, 8: { label: "Chờ thanh toán", cls: "warn" }, 9: { label: "Trong thời gian gia hạn", cls: "warn" }, 101: { label: "Đã đóng", cls: "bad" },
};
const MSG_STAGE: Record<string, string> = { audiences: "Đang tạo tệp đối tượng", creating: "Đang tạo chiến dịch", enable: "Chờ bật chạy", running: "Đang chạy", failed: "Lỗi" };
const OBJECTIVE: Record<string, string> = { OUTCOME_ENGAGEMENT: "Tin nhắn / tương tác", OUTCOME_LEADS: "Thu lead (form)", OUTCOME_AWARENESS: "Nhận biết", OUTCOME_TRAFFIC: "Lưu lượng", OUTCOME_SALES: "Doanh số" };

/** Theo dõi quảng cáo Facebook (Meta): chi, tin nhắn, lead form, lead CRM, tài khoản, chiến dịch, nhóm, mẫu quảng cáo, bài đăng trang. CEO 11/12/2026. */
export default async function FacebookAdsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("report.read");
  const period = periodOf(one(sp.ky), new Date(), { from: one(sp.tu), to: one(sp.den) });
  const d = await db(u, async (c) => {
    const setting = async <T,>(k: string) => (await c.query("select value from kmc.org_settings where key = $1", [k])).rows[0]?.value as T | undefined;
    return {
      rep: await loadAdsReport(c, period),
      adsets: await levelRows(c, "meta", "adgroup", period, 30),
      ads: await levelRows(c, "meta", "ad", period, 30),
      leads: await recentLeads(c, "meta", period),
      account: await setting<{ at?: string; account_status?: number; spend_cap?: string; amount_spent?: string; funding_source_details?: { display_string?: string } }>("meta_account"),
      msg: await setting<{ stage?: string; error?: string; campaign_id?: string }>("meta_messages_plan"),
      posts: (await c.query(
        `select p.url, p.published_at, coalesce(ci.title, '') title from kmc.publications p left join kmc.content_items ci on ci.id = p.content_item_id
          where p.channel = 'facebook' and p.environment = 'production' and p.status = 'published'
            and (p.published_at at time zone 'Asia/Ho_Chi_Minh')::date between $1::date and $2::date order by p.published_at desc limit 20`, [period.from, period.to])).rows as { url: string | null; published_at: Date; title: string }[],
      scheduled: (await c.query(
        `select count(*)::int n, min(scheduled_at) next from kmc.publications where channel = 'facebook' and environment = 'production' and status = 'scheduled' and scheduled_at > now()`)).rows[0] as { n: number; next: Date | null },
    };
  });
  const b = d.rep.platforms.meta, t = b.totals, f = b.funnel, x = b.derived, p = b.prev;
  const camps = d.rep.campaigns.filter((c) => c.platform === "meta");
  const campName = new Map(camps.map((c) => [c.id, c.name]));
  const days = d.rep.daily.filter((r) => r.platform === "meta");
  const notes = d.rep.notes.filter((n) => !n.startsWith("Google"));
  const per = (a: number, n: number) => (a > 0 && n > 0 ? vnd(a / n) : "—");
  const st = d.account?.account_status !== undefined ? ACCOUNT_STATUS[d.account.account_status] ?? { label: `Mã ${d.account.account_status}`, cls: "warn" } : null;

  return (
    <>
      <PageHead title="Quảng cáo Facebook" sub="Số liệu thật đồng bộ từ Meta mỗi giờ, nối với lead và đơn hàng trong CRM. Chưa có số thì để trống, không ước tính." />
      <AdsTabs active="/ads/facebook" />
      <PeriodBar base="/ads/facebook" period={period} />

      <section className="card">
        <h3>Chỉ số chính — {period.label}</h3>
        <div className="kpis">
          <Tile label="Chi quảng cáo" value={vnd(t.spend)} prev={vnd(p.totals.spend)} />
          <Tile label="Lượt hiển thị" value={int(t.impressions)} prev={int(p.totals.impressions)} />
          <Tile label="Lượt bấm" value={int(t.clicks)} prev={int(p.totals.clicks)} />
          <Tile label="CTR" value={pct(x.ctr)} prev={pct(p.derived.ctr)} />
          <Tile label="Giá 1.000 lượt hiển thị" value={vnd(x.cpm)} prev={vnd(p.derived.cpm)} />
          <Tile label="Cuộc trò chuyện mới" value={int(t.conversions)} prev={int(p.totals.conversions)} hint={`${per(t.spend, t.conversions)}/cuộc`} />
          <Tile label="Lead điền form" value={int(t.platformLeads)} prev={int(p.totals.platformLeads)} hint={`${per(t.spend, t.platformLeads)}/lead`} />
          <Tile label="Lead vào CRM" value={int(f.leads)} prev={int(p.funnel.leads)} />
          <Tile label="Lead đủ điều kiện" value={int(f.qualified)} prev={int(p.funnel.qualified)} hint={x.costPerQualified !== null ? `${vnd(x.costPerQualified)}/lead` : undefined} />
          <Tile label="Đơn hàng / doanh thu" value={`${int(f.orders)} / ${vnd(f.revenue)}`} hint={x.roas !== null ? `ROAS ${x.roas.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}` : undefined} />
        </div>
        <p className="muted">Kỳ trước: {viDate(d.rep.prevPeriod.from)} – {viDate(d.rep.prevPeriod.to)}. Đồng bộ lần cuối: {d.rep.lastSync ? <When d={d.rep.lastSync} /> : "chưa"}. Cuộc trò chuyện là số Meta báo (người bắt đầu nhắn tin với trang từ quảng cáo); khách nhắn tin chỉ thành lead CRM khi Sales ghi nhận.</p>
      </section>

      <div className="grid two">
        <section className="card">
          <h3>Tài khoản quảng cáo</h3>
          {!d.account ? <Empty>Chưa đọc được tài khoản quảng cáo Meta.</Empty> : (
            <ul className="list">
              <li>Tình trạng: {st && <span className={`chip ${st.cls}`}>{st.label}</span>} <span className="muted">· kiểm tra <When d={d.account.at} /></span></li>
              {d.account.funding_source_details?.display_string && <li>Nguồn tiền: {d.account.funding_source_details.display_string}</li>}
              {d.msg?.stage && <li>Chiến dịch tin nhắn nhà thầu & NCC PCCC: <span className={`chip ${d.msg.stage === "running" ? "ok" : d.msg.stage === "failed" ? "bad" : "warn"}`}>{MSG_STAGE[d.msg.stage] ?? d.msg.stage}</span>{d.msg.error && <div className="muted">{d.msg.error}</div>}</li>}
            </ul>
          )}
          <div style={{ marginTop: 8 }}><CapMeter spent={b.monthSpend} month={b.caps.month} day={b.caps.day} /></div>
        </section>
        <section className="card">
          <h3>Nhận xét</h3>
          <Notes notes={notes} />
        </section>
      </div>

      <section className="card">
        <h3>Chi theo ngày</h3>
        <DailyBars rows={days} platforms={["meta"]} />
        <details>
          <summary>Bảng số theo ngày</summary>
          <div className="table-wrap"><table>
            <thead><tr><th>Ngày</th><th className="num">Chi</th><th className="num">Hiển thị</th><th className="num">Bấm</th><th className="num">CTR</th><th className="num">Trò chuyện</th><th className="num">Lead form</th></tr></thead>
            <tbody>{[...days].reverse().map((r) => (
              <tr key={r.date}><td>{viDate(r.date)}</td><td className="num">{vnd(r.spend)}</td><td className="num">{int(r.impressions)}</td><td className="num">{int(r.clicks)}</td><td className="num">{pct(derive("meta", r, ZERO_FUNNEL).ctr)}</td><td className="num">{int(r.conversions)}</td><td className="num">{int(r.platformLeads)}</td></tr>))}
            </tbody>
          </table></div>
        </details>
      </section>

      <section className="card">
        <h3>Chiến dịch</h3>
        {camps.length === 0 ? <Empty>Chưa có chiến dịch Facebook nào trên tài khoản.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Chiến dịch</th><th>Mục tiêu</th><th>Trạng thái</th><th className="num">Ngân sách/ngày</th><th className="num">Chi</th><th className="num">Hiển thị</th><th className="num">Bấm</th><th className="num">Trò chuyện</th><th className="num">Lead form</th><th className="num">Lead CRM / đủ ĐK</th></tr></thead>
            <tbody>{camps.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td><td>{c.objective ? OBJECTIVE[c.objective] ?? c.objective : "—"}</td><td><span className={`chip ${isLive(c.status) ? "ok" : ""}`}>{STATUS_LABEL(c.status)}</span></td>
                <td className="num">{vnd(c.daily)}</td><td className="num">{vnd(c.spend)}</td><td className="num">{int(c.impressions)}</td><td className="num">{int(c.clicks)}</td>
                <td className="num">{int(c.conversions)}</td><td className="num">{int(c.platformLeads)}</td><td className="num">{c.leads} / {c.qualified}</td>
              </tr>))}
            </tbody>
          </table></div>
        )}
        <p className="muted">Bật, tạm dừng: ở mục <Link href="/ads">Điều hành</Link> (bật chạy, tăng chi cần CEO duyệt).</p>
      </section>

      <section className="card">
        <h3>Nhóm quảng cáo (đối tượng)</h3>
        {d.adsets.length === 0 ? <Empty>Chưa có nhóm quảng cáo.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Nhóm</th><th>Chiến dịch</th><th>Trạng thái</th><th className="num">Ngân sách/ngày</th><th className="num">Chi</th><th className="num">Hiển thị</th><th className="num">Bấm</th><th className="num">Trò chuyện</th><th className="num">Lead form</th></tr></thead>
            <tbody>{d.adsets.map((a) => (
              <tr key={a.id}>
                <td>{(campName.get(a.campaign ?? "") && a.name.startsWith(campName.get(a.campaign ?? "")! + " — ")) ? a.name.slice(campName.get(a.campaign ?? "")!.length + 3) : a.name}</td>
                <td className="muted">{campName.get(a.campaign ?? "") ?? "—"}</td>
                <td><span className={`chip ${isLive(a.status) ? "ok" : ""}`}>{STATUS_LABEL(a.status)}</span></td>
                <td className="num">{vnd(a.meta.daily_budget_vnd as number | null)}</td><td className="num">{vnd(a.spend)}</td><td className="num">{int(a.impressions)}</td><td className="num">{int(a.clicks)}</td><td className="num">{int(a.conversions)}</td><td className="num">{int(a.platformLeads)}</td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </section>

      <section className="card">
        <h3>Mẫu quảng cáo</h3>
        {d.ads.length === 0 ? <Empty>Chưa có mẫu quảng cáo nào có lượt hiển thị trong kỳ.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Mẫu</th><th className="num">Chi</th><th className="num">Hiển thị</th><th className="num">Bấm</th><th className="num">CTR</th><th className="num">Trò chuyện</th><th className="num">Chi / trò chuyện</th><th className="num">Lead form</th></tr></thead>
            <tbody>{d.ads.map((a) => (
              <tr key={a.id}><td>{a.name}</td><td className="num">{vnd(a.spend)}</td><td className="num">{int(a.impressions)}</td><td className="num">{int(a.clicks)}</td><td className="num">{pct(a.impressions ? a.clicks / a.impressions : null)}</td><td className="num">{int(a.conversions)}</td><td className="num">{per(a.spend, a.conversions)}</td><td className="num">{int(a.platformLeads)}</td></tr>))}
            </tbody>
          </table></div>
        )}
      </section>

      <div className="grid two">
        <section className="card">
          <h3>Lead từ Facebook trong kỳ</h3>
          {d.leads.length === 0 ? <Empty>Chưa có lead nào từ Facebook trong kỳ.</Empty> : (
            <ul className="list">{d.leads.map((l) => (
              <li key={l.id}><Link href={`/crm/leads/${l.id}`}>{l.company ?? l.name ?? "—"}</Link>{l.province ? ` · ${l.province}` : ""} <span className="chip">{STAGE_LABEL[l.stage] ?? l.stage}</span>
                <div className="muted"><When d={l.created_at} />{l.campaign ? ` · ${l.campaign}` : ""}</div></li>))}
            </ul>
          )}
        </section>
        <section className="card">
          <h3>Bài đăng trang Kavix Việt Nam</h3>
          <p className="muted">{d.posts.length} bài KMC đã đăng trong kỳ{d.scheduled.n ? ` · ${d.scheduled.n} bài đã xếp lịch, bài tới ` : ""}{d.scheduled.next ? <When d={d.scheduled.next} /> : null}.</p>
          {d.posts.length > 0 && <ul className="list">{d.posts.map((x, i) => (
            <li key={i}>{x.url ? <a href={x.url} target="_blank" rel="noopener">{x.title || "Xem bài"}</a> : x.title}<div className="muted"><When d={x.published_at} /></div></li>))}
          </ul>}
          <p className="muted">Trang này chưa hiện lượt xem, tương tác của từng bài.</p>
        </section>
      </div>
    </>
  );
}
