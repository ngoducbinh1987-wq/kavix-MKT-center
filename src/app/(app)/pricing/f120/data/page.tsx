/* Chỉ số thị trường (đồng, nhựa, dầu, tỷ giá) có nguồn + quy tắc giá bán ra từng hãng + lịch sử chạy. Chỉ tài khoản 'intel' theo ID. */
import { redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Hidden, Empty } from "@/components/ui";
import { PricingTabs } from "@/components/PricingTabs";
import { fmtDateTime, ictDate } from "@/lib/util";
import { pricingAccess, lastRuns } from "@/pricing/store";
import { COMPETITOR_NAME, PRICE_KIND_VI, type Competitor, type PriceKind } from "@/pricing/f120";
import { addMarketIndex, voidMarketIndex, addCompetitorRule } from "@/app/actions/pricing";

const SERIES = [
  ["copper_lme", "Đồng LME", "USD/t"], ["copper_smm", "Đồng SMM", "CNY/t"], ["copper_vn", "Đồng trong nước", "VND/kg"],
  ["resin_xlpo", "Hạt XLPO", "VND/kg"], ["resin_silicone", "Silicone", "VND/kg"], ["resin_lszh", "Hạt LSZH", "VND/kg"], ["resin_pvc", "Hạt PVC", "VND/kg"], ["resin_pe", "Hạt PE", "VND/kg"],
  ["diesel", "Dầu diesel", "VND/l"], ["fx_usd_vnd", "Tỷ giá USD", "VND/USD"], ["fx_cny_vnd", "Tỷ giá CNY", "VND/CNY"],
];
const g = { display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" } as const;

export default async function DataPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage();
  const acc = await db(u, (c) => pricingAccess(c, { userId: u.userId, orgId: u.orgId, role: u.role }));
  if (!acc.intel) redirect("/pricing/kavix?denied=pricing.intel");
  const d = await db(u, async (c) => ({
    idx: (await c.query(`select id, series, period_kind, to_char(as_of,'YYYY-MM-DD') as_of, value, unit, source, source_url, note, created_by, created_at from kmc.market_indices
                          where status = 'active' order by series, as_of desc limit 300`)).rows,
    rules: (await c.query(`select *, to_char(effective_from,'YYYY-MM-DD') ef, to_char(effective_to,'YYYY-MM-DD') et from kmc.competitor_rules order by competitor, effective_from desc`)).rows,
    runs: await lastRuns(c, 15),
  }));
  return (
    <>
      <PageHead title="Chỉ số thị trường & quy tắc" sub="Nhập số liệu có nguồn khi chưa có kết nối tự động. Không có số thì để trống — hệ thống ghi rõ phần thiếu, không tự điền." />
      <PricingTabs active="data" intel />
      <Flash sp={sp} />
      <details className="card" open={!d.idx.length}>
        <summary><b>Nhập chỉ số</b></summary>
        <form action={addMarketIndex} className="stack" style={{ marginTop: 10 }}>
          <div style={g}>
            <div className="field"><label htmlFor="se">Chuỗi</label><input id="se" name="series" list="se-list" required placeholder="copper_lme" />
              <datalist id="se-list">{SERIES.map(([k, l, un]) => <option key={k} value={k}>{l} ({un})</option>)}</datalist></div>
            <div className="field"><label htmlFor="pk">Kỳ</label><select id="pk" name="period_kind" defaultValue="day"><option value="day">Giá ngày</option><option value="week_avg">Bình quân tuần</option><option value="month_avg">Bình quân tháng</option></select></div>
            <div className="field"><label htmlFor="ao">Ngày dữ liệu thực (tháng: chọn ngày bất kỳ trong tháng)</label><input id="ao" name="as_of" type="date" required defaultValue={ictDate()} /></div>
            <div className="field"><label htmlFor="va">Giá trị</label><input id="va" name="value" inputMode="decimal" required /></div>
            <div className="field"><label htmlFor="un">Đơn vị</label><input id="un" name="unit" required list="un-list" placeholder="USD/t" />
              <datalist id="un-list">{["USD/t", "CNY/t", "VND/kg", "USD/kg", "VND/l", "VND/USD", "VND/CNY"].map((x) => <option key={x} value={x} />)}</datalist></div>
            <div className="field"><label htmlFor="so">Nguồn (bắt buộc)</label><input id="so" name="source" required placeholder="vd LME official cash settlement" /></div>
            <div className="field"><label htmlFor="su">Đường dẫn nguồn</label><input id="su" name="source_url" type="url" /></div>
            <div className="field"><label htmlFor="no">Ghi chú</label><input id="no" name="note" /></div>
          </div>
          <button className="primary">Lưu chỉ số</button>
        </form>
      </details>
      <section className="card">
        <h2>Chỉ số đang dùng ({d.idx.length})</h2>
        {!d.idx.length ? <Empty>Chưa có chỉ số nào. Nội suy sẽ báo &quot;thiếu dữ liệu&quot; cho đến khi có.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Chuỗi</th><th>Kỳ</th><th>Ngày dữ liệu</th><th className="num">Giá trị</th><th>Đơn vị</th><th>Nguồn</th><th>Nhập bởi</th><th></th></tr></thead>
            <tbody>{d.idx.map((x) => (
              <tr key={x.id}><td>{x.series}</td><td>{x.period_kind === "day" ? "ngày" : x.period_kind === "month_avg" ? "BQ tháng" : "BQ tuần"}</td><td>{x.period_kind === "month_avg" ? x.as_of.slice(0, 7) : x.as_of}</td>
                <td className="num">{Number(x.value).toLocaleString("vi-VN")}</td><td>{x.unit}</td><td>{x.source_url ? <a href={x.source_url} rel="noreferrer" target="_blank">{x.source}</a> : x.source}</td>
                <td className="muted">{x.created_by} · {fmtDateTime(x.created_at)}</td>
                <td><form action={voidMarketIndex}><Hidden name="id" value={x.id} /><button className="small ghost">Hủy</button></form></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card">
        <h2>Quy tắc giá bán ra từng hãng</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>Hãng</th><th>Hiệu lực</th><th>Giá gốc dùng</th><th>Hệ số (nhân một lần)</th><th>Tỷ lệ chuyển biến động</th><th>Đồng tham chiếu</th><th>Ghi chú</th></tr></thead>
          <tbody>{d.rules.map((r) => (
            <tr key={r.id}><td>{COMPETITOR_NAME[r.competitor as Competitor]}</td><td>{r.ef}{r.et ? ` → ${r.et}` : " → nay"}</td><td>{PRICE_KIND_VI[r.price_kind as PriceKind]}</td>
              <td>{(r.factors as { label: string; k: number }[]).length ? (r.factors as { label: string; k: number }[]).map((f) => `${f.label} ×${f.k}`).join("; ") : "không cộng"} = ×{(r.factors as { k: number }[]).reduce((s, f) => s * f.k, 1).toFixed(4)}</td>
              <td>đồng {r.pass_through.copper} · nhựa {r.pass_through.plastic} · dầu {r.pass_through.fuel} {r.pass_through_confirmed ? <span className="chip ok">đã xác nhận</span> : <span className="chip warn">giả định</span>}</td>
              <td>{r.copper_series ?? "theo chứng từ"} {r.copper_mode === "prev_month_avg" ? "(BQ tháng trước)" : r.copper_mode === "spot" ? "(giá ngày)" : ""}</td><td className="muted">{r.note}</td></tr>
          ))}</tbody>
        </table></div>
        <details style={{ marginTop: 10 }}>
          <summary>Thêm phiên bản quy tắc (giữ nguyên quy tắc cũ cho các kỳ trước)</summary>
          <form action={addCompetitorRule} className="stack" style={{ marginTop: 8 }}>
            <div style={g}>
              <div className="field"><label htmlFor="rc">Hãng</label><select id="rc" name="competitor">{Object.entries(COMPETITOR_NAME).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
              <div className="field"><label htmlFor="rf">Hiệu lực từ</label><input id="rf" name="effective_from" type="date" required /></div>
              <div className="field"><label htmlFor="rk">Giá gốc dùng</label><select id="rk" name="price_kind"><option value="oem">OEM</option><option value="sale">Giá bán xuất kho</option><option value="exw">EXW</option></select></div>
              <div className="field"><label htmlFor="rpc">Chuyển giá đồng</label><input id="rpc" name="pt_copper" inputMode="decimal" defaultValue="1" /></div>
              <div className="field"><label htmlFor="rpp">Chuyển giá nhựa</label><input id="rpp" name="pt_plastic" inputMode="decimal" defaultValue="1" /></div>
              <div className="field"><label htmlFor="rpf">Chuyển giá dầu</label><input id="rpf" name="pt_fuel" inputMode="decimal" defaultValue="1" /></div>
              <div className="field"><label htmlFor="rcs">Chuỗi đồng</label><input id="rcs" name="copper_series" placeholder="copper_lme" /></div>
              <div className="field"><label htmlFor="rcm">Kỳ đồng</label><select id="rcm" name="copper_mode"><option value="">Theo chứng từ</option><option value="prev_month_avg">BQ tháng trước</option><option value="spot">Giá ngày</option><option value="stated">Ghi trên chứng từ</option></select></div>
            </div>
            <div className="field"><label htmlFor="rfa">Hệ số, mỗi dòng &quot;Tên: hệ số&quot; (để trống = không cộng)</label><textarea id="rfa" name="factors" rows={2} placeholder={"Nhập khẩu: 1,03\nPhân phối: 1,05"} /></div>
            <label className="row" style={{ gap: 6 }}><input type="checkbox" name="confirmed" />Tỷ lệ chuyển giá đã được CEO xác nhận</label>
            <div className="field"><label htmlFor="rn">Căn cứ</label><input id="rn" name="note" required /></div>
            <button className="primary">Thêm quy tắc</button>
          </form>
        </details>
      </section>

      <section className="card">
        <h2>Lịch sử chạy</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>Lúc</th><th>Tuần</th><th>Nguồn</th><th>Trạng thái</th><th>Kết quả</th><th>Lỗi</th></tr></thead>
          <tbody>{d.runs.map((r) => (
            <tr key={r.id}><td>{fmtDateTime(r.started_at)}</td><td>{r.week}</td><td>{r.trigger === "schedule" ? "Lịch 08:00 thứ Hai" : r.trigger === "manual" ? `Chạy tay · ${r.started_by}` : `Sửa dữ liệu · ${r.started_by}`}</td>
              <td><span className={`chip ${r.status === "ok" ? "ok" : r.status === "failed" ? "bad" : "warn"}`}>{r.status}</span></td>
              <td className="muted">{r.counts?.written ?? 0} mới · {r.counts?.unchanged ?? 0} không đổi · {r.counts?.retired ?? 0} hạ</td>
              <td className="muted">{(r.errors as { sku?: string; competitor?: string; error: string }[]).map((e) => `${e.sku ?? ""} ${e.competitor ?? ""}: ${e.error}`).join("; ")}</td></tr>
          ))}</tbody>
        </table></div>
      </section>
    </>
  );
}
