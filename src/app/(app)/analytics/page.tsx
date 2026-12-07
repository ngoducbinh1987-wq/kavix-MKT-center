import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { importMetricsAction, createCampaignAction, campaignStatusAction, campaignSpendAction } from "@/app/actions/domain";
import { campaignFunnels } from "@/core/crm/funnel";
import { Flash, PageHead, Empty, When } from "@/components/ui";
import { fmtVnd } from "@/lib/util";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function AnalyticsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("metrics.read");
  const d = await db(u, async (c) => ({
    metrics: (await c.query(`select channel, metric_name, sum(value) total, count(*) filter (where value is null)::int missing, min(date) d1, max(date) d2, max(synced_at) synced, max(source_ref) src
       from kmc.metrics_daily where date >= current_date - 30 group by channel, metric_name order by channel, metric_name`)).rows,
    utm: (await c.query(`select coalesce(utm->>'utm_source','(không có)') src, coalesce(utm->>'utm_campaign','—') camp, count(*)::int leads, count(*) filter (where lead_type = 'rfq')::int rfq,
         count(*) filter (where stage in ('qualified','assigned','rfq','quoted','sample','negotiating','won'))::int qualified from kmc.leads where created_at > now() - interval '90 days' group by 1,2 order by 3 desc limit 20`)).rows,
    attributed: (await c.query(`select coalesce(sum(o.actual_revenue),0) rev, count(*)::int n, count(*) filter (where o.lead_id is null)::int unlinked from kmc.orders o where o.status = 'confirmed'`)).rows[0],
    campaigns: await campaignFunnels(c),
    cost: (await c.query(`select date_trunc('day', started_at at time zone 'Asia/Ho_Chi_Minh')::date d, sum(cost_vnd) s, count(*) filter (where mode = 'real')::int calls from kmc.agent_runs where started_at > now() - interval '14 days' group by 1 order by 1 desc`)).rows,
  }));
  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Chiến dịch & số liệu" sub="Số liệu chỉ từ nguồn đã nhập/đồng bộ. Thiếu → N/A, không thay bằng 0.">
        <a className="btn small" href="/analytics/cost">Token & chi phí AI</a>
        <a className="btn small" href="/api/metrics?format=csv">Xuất CSV KPI</a>
      </PageHead>
      <div className="grid two">
        <section className="card">
          <h2>Doanh thu có liên kết lead</h2>
          <p style={{ fontSize: 22, fontWeight: 800 }}>{d.attributed.n ? fmtVnd(d.attributed.rev) : "N/A"}</p>
          <p className="muted">{d.attributed.n} đơn xác nhận{d.attributed.unlinked ? `, ${d.attributed.unlinked} đơn chưa liên kết lead` : ""}. Mỗi đơn tính một lần (không cộng trùng nhiều điểm chạm).</p>
        </section>
        <section className="card">
          <h2>Chi phí AI 14 ngày <a className="muted" style={{ fontSize: 13 }} href="/analytics/cost">chi tiết →</a></h2>
          {d.cost.length === 0 ? <Empty>Chưa có lượt chạy</Empty> : (
            <div className="table-wrap"><table><thead><tr><th>Ngày</th><th className="num">Gọi AI thật</th><th className="num">Chi phí</th></tr></thead>
              <tbody>{d.cost.map((r) => <tr key={String(r.d)}><td>{new Date(r.d).toLocaleDateString("vi-VN")}</td><td className="num">{r.calls}</td><td className="num">{fmtVnd(r.s)}</td></tr>)}</tbody></table></div>
          )}
        </section>
      </div>
      <section className="card">
        <h2>Nguồn lead theo UTM (90 ngày)</h2>
        {d.utm.length === 0 ? <Empty>Chưa có lead</Empty> : (
          <div className="table-wrap"><table><thead><tr><th>Nguồn</th><th>Chiến dịch</th><th className="num">Lead</th><th className="num">RFQ</th><th className="num">Đủ điều kiện</th></tr></thead>
            <tbody>{d.utm.map((r, i) => <tr key={i}><td>{r.src}</td><td>{r.camp}</td><td className="num">{r.leads}</td><td className="num">{r.rfq}</td><td className="num">{r.qualified}</td></tr>)}</tbody></table></div>
        )}
      </section>
      <section className="card">
        <h2>Số liệu kênh (30 ngày)</h2>
        {d.metrics.length === 0 ? <Empty>Chưa có số liệu GSC/GA4/Ads. Nhập file CSV xuất từ công cụ gốc bên dưới, hoặc cấp quyền đọc API.</Empty> : (
          <div className="table-wrap"><table><thead><tr><th>Kênh</th><th>Chỉ số</th><th className="num">Tổng</th><th>Khoảng ngày</th><th>Nguồn</th><th>Đồng bộ</th></tr></thead>
            <tbody>{d.metrics.map((m, i) => <tr key={i}><td>{m.channel}</td><td>{m.metric_name}</td><td className="num">{m.total === null ? "N/A" : Number(m.total).toLocaleString("vi-VN")}{m.missing ? ` (${m.missing} ngày thiếu)` : ""}</td><td>{new Date(m.d1).toLocaleDateString("vi-VN")}–{new Date(m.d2).toLocaleDateString("vi-VN")}</td><td className="muted">{m.src}</td><td><When d={m.synced} /></td></tr>)}</tbody></table></div>
        )}
        {can(u.role, "metrics.import") && (
          <details style={{ marginTop: 10 }}><summary>Nhập CSV (GSC / GA4 / Ads)</summary>
            <form action={importMetricsAction} encType="multipart/form-data" className="stack">
              <select name="channel" aria-label="Nguồn"><option value="gsc">Google Search Console</option><option value="ga4">GA4</option><option value="google_ads">Google Ads</option><option value="meta_ads">Meta Ads</option></select>
              <input type="text" name="source_ref" placeholder="Nguồn: tên báo cáo, người xuất, ngày xuất" required />
              <input type="file" name="csv" accept=".csv,text/csv" required />
              <p className="muted">Cột bắt buộc: date (YYYY-MM-DD). Mỗi cột số khác là một chỉ số (clicks, impressions, sessions, ad_spend_vnd…). Ô trống = thiếu dữ liệu.</p>
              <button className="primary">Nhập</button>
            </form>
          </details>
        )}
      </section>
      <section className="card" id="campaigns">
        <h2>Chiến dịch → doanh thu</h2>
        <p className="muted">Lead gắn chiến dịch theo utm_campaign trên link. Chi phí từ CSV tài khoản quảng cáo hoặc nhập tay có nguồn. Chưa có số → N/A.</p>
        {d.campaigns.length === 0 ? <Empty>Chưa có chiến dịch. Tạo chiến dịch bên dưới, rồi gắn ?utm_campaign=… vào link quảng cáo/bài viết.</Empty> : (
          <div className="table-wrap"><table><thead><tr><th>Chiến dịch</th><th className="num">Chi phí</th><th className="num">Lead</th><th className="num">Đủ ĐK</th><th className="num">RFQ</th><th className="num">Cơ hội</th><th className="num">Đơn</th><th className="num">Doanh thu</th><th className="num">CPL</th><th className="num">CAC</th><th className="num">ROAS</th><th className="num">Đại lý có đơn</th></tr></thead>
            <tbody>{d.campaigns.map((f) => (
              <tr key={f.campaign_id}>
                <td>{f.name} <span className="chip">{f.status}</span>{f.target_leads ? <span className="muted"> · mục tiêu {f.target_leads} lead</span> : null}
                  {can(u.role, "campaign.manage") && (
                    <form action={campaignStatusAction} style={{ display: "inline" }}><input type="hidden" name="id" value={f.campaign_id} />
                      <select name="status" aria-label="Trạng thái" defaultValue={f.status}><option value="active">Đang chạy</option><option value="paused">Tạm dừng</option><option value="done">Kết thúc</option><option value="cancelled">Hủy</option></select>
                      <button className="small">Lưu</button></form>
                  )}
                </td>
                <td className="num">{f.spend_vnd === null ? "N/A" : fmtVnd(f.spend_vnd)}</td>
                <td className="num">{f.leads}</td><td className="num">{f.qualified}</td><td className="num">{f.rfq}</td><td className="num">{f.opportunities}</td><td className="num">{f.orders}</td>
                <td className="num">{f.revenue_vnd === null ? "N/A" : fmtVnd(f.revenue_vnd)}</td>
                <td className="num">{f.cpl_vnd === null ? "N/A" : fmtVnd(f.cpl_vnd)}</td><td className="num">{f.cac_vnd === null ? "N/A" : fmtVnd(f.cac_vnd)}</td>
                <td className="num">{f.roas === null ? "N/A" : `${f.roas.toLocaleString("vi-VN")}×`}</td><td className="num">{f.dealers_with_orders}</td>
              </tr>))}</tbody></table></div>
        )}
        {can(u.role, "metrics.import") && d.campaigns.length > 0 && (
          <details style={{ marginTop: 10 }}><summary>Nhập chi tiêu một ngày</summary>
            <form action={campaignSpendAction} className="stack">
              <select name="id" aria-label="Chiến dịch">{d.campaigns.map((f) => <option key={f.campaign_id} value={f.campaign_id}>{f.name}</option>)}</select>
              <input type="date" name="date" required aria-label="Ngày" />
              <input type="text" inputMode="numeric" name="amount_vnd" placeholder="Số tiền (đ), ví dụ 500.000" required />
              <input type="text" name="source_ref" placeholder="Nguồn: báo cáo tài khoản QC / hóa đơn, người nhập" required />
              <button className="primary">Ghi chi tiêu</button>
            </form>
          </details>
        )}
        {can(u.role, "campaign.manage") && (
          <details style={{ marginTop: 10 }}><summary>Tạo chiến dịch</summary>
            <form action={createCampaignAction} className="stack">
              <input type="text" name="name" placeholder="Tên chiến dịch" required />
              <input type="text" name="objective" placeholder="Mục tiêu kinh doanh (ví dụ: 30 lead nhà thầu PCCC Hà Nội cho F120)" required />
              <select name="channel" aria-label="Kênh"><option value="seo">SEO / website</option><option value="google_ads">Google Ads</option><option value="meta_ads">Meta Ads</option><option value="zalo">Zalo</option><option value="email">Email</option><option value="event">Hội thảo / sự kiện</option><option value="sales">Sales trực tiếp</option></select>
              <input type="text" name="utm_campaign" placeholder="Mã utm_campaign (chữ thường, không dấu), ví dụ f120-pccc-hn-t12" />
              <select name="product_line" aria-label="Dòng sản phẩm"><option value="">Dòng sản phẩm</option><option value="F120">F120</option><option value="CTRL">CTRL</option><option value="HOMESAFE">HOMESAFE</option></select>
              <label>Bắt đầu <input type="date" name="start_date" /></label><label>Kết thúc <input type="date" name="end_date" /></label>
              <input type="text" inputMode="numeric" name="target_leads" placeholder="Mục tiêu số lead" />
              <input type="text" inputMode="numeric" name="target_cpl_vnd" placeholder="CPL mục tiêu (đ)" />
              <input type="text" inputMode="numeric" name="target_revenue_vnd" placeholder="Doanh thu mục tiêu (đ)" />
              {u.role === "ceo" && <input type="text" inputMode="numeric" name="budget_vnd" placeholder="Ngân sách quảng cáo trả phí (đ) — chỉ CEO" />}
              <select name="status" aria-label="Trạng thái"><option value="draft">Nháp</option><option value="active">Chạy ngay</option></select>
              <button className="primary">Tạo</button>
            </form>
          </details>
        )}
      </section>
    </>
  );
}
