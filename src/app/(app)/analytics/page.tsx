import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { importMetricsAction } from "@/app/actions/domain";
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
         count(*) filter (where stage in ('qualified','quoted','won'))::int qualified from kmc.leads where created_at > now() - interval '90 days' group by 1,2 order by 3 desc limit 20`)).rows,
    attributed: (await c.query(`select coalesce(sum(o.actual_revenue),0) rev, count(*)::int n, count(*) filter (where o.lead_id is null)::int unlinked from kmc.orders o where o.status = 'confirmed'`)).rows[0],
    campaigns: (await c.query("select * from kmc.campaigns order by created_at desc limit 20")).rows,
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
      <section className="card">
        <h2>Chiến dịch</h2>
        {d.campaigns.length === 0 ? <Empty>Chưa có chiến dịch trả phí. Ngân sách quảng cáo mặc định 0 cho đến khi CEO duyệt; Agent Ads (A08) đang tắt.</Empty> : (
          <ul className="list">{d.campaigns.map((c) => <li key={c.id}>{c.name} <span className="chip">{c.status}</span> <span className="muted">{fmtVnd(c.budget_vnd)}</span></li>)}</ul>
        )}
      </section>
    </>
  );
}
