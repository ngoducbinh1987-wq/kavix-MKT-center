/* Bảng giá → Bảng so sánh (theo file Excel CEO duyệt 14/12/2026). Chỉ ID có quyền 'intel'; RLS chặn thêm ở DB.
   Bố cục giữ như sheet Tong_hop: A. cáp chống nhiễu, B. không chống nhiễu; mỗi phần 2 bảng (KAVIX bán lẻ / giá OEM so đối thủ). */
import { redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Empty } from "@/components/ui";
import { PricingTabs } from "@/components/PricingTabs";
import { fmtDateTime } from "@/lib/util";
import { pricingAccess } from "@/pricing/store";
import { latestRun, latestParams, syncRows, type SyncRow } from "@/pricing/modelStore";
import { vs, type Cell, type Table } from "@/pricing/costModel";
import { modelRerun, modelSubmitPrices, modelDecidePrices } from "@/app/actions/pricing";
import { ictDate } from "@/lib/util";
import { can } from "@/lib/rbac";

const vnd = (v: number | null | undefined) => (v == null ? "N/A" : Math.round(v).toLocaleString("vi-VN"));
const pct = (v: number | null) => (v == null ? "N/A" : `${v > 0 ? "+" : ""}${(v * 100).toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
const dec2 = (v: number | null | undefined) => (v == null ? "N/A" : v.toLocaleString("vi-VN", { maximumFractionDigits: 2 }));
const dmy = (d?: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "N/A");
const ORANGE = { background: "#fde3c8" };
const th = { whiteSpace: "normal" as const, minWidth: 92, verticalAlign: "bottom" as const };

function PriceCell({ c }: { c: Cell }) {
  return <td className="num" style={c.interp ? ORANGE : undefined} title={c.note}>{vnd(c.v)}</td>;
}
function PctCell({ v }: { v: number | null }) {
  return <td className="num" style={{ color: v == null ? undefined : v > 0 ? "#b42318" : "#067647", fontWeight: 600 }}>{pct(v)}</td>;
}

function Compare({ t, base }: { t: Table; base: "retail" | "oem" }) {
  const S = t.shield === "S";
  const bName = base === "retail" ? "KAVIX bán lẻ" : "Giá OEM (giá vốn Kavix)";
  const short = base === "retail" ? "KAVIX" : "OEM";
  const comps: { k: "hotion" | "vh" | "spl120" | "spl30" | "spl180"; l: string }[] = [
    { k: "hotion", l: "Hottion bán tại VN (EXW + 8%)" }, { k: "vh", l: "Việt Hàn bán tại VN (OEM + 5%)" },
    ...(S ? [{ k: "spl120" as const, l: "SPL 120 phút" }, { k: "spl30" as const, l: "SPL 30 phút" }] : [{ k: "spl180" as const, l: "SPL 180 phút" }]),
  ];
  return (
    <div className="table-wrap" style={{ marginBottom: 14 }}><table>
      <thead><tr>
        <th style={th}>Cỡ</th><th className="num" style={{ ...th, background: "#eef4ff" }}>{bName}</th>
        {comps.map((c) => <th key={c.k} className="num" style={th}>{c.l}</th>)}
        <th className="num" style={th}>Giá thành KAVIX sau khấu hao</th>
        {comps.map((c) => <th key={c.k} className="num" style={th}>{short} so {c.l.replace(/ bán tại VN.*$/, "")}</th>)}
      </tr></thead>
      <tbody>{t.rows.map((r) => (
        <tr key={r.size}>
          <td><b>{r.size}</b></td>
          <td className="num" style={{ background: "#eef4ff", fontWeight: 700 }}>{vnd(r[base].v)}</td>
          {comps.map((c) => <PriceCell key={c.k} c={r[c.k]} />)}
          <td className="num muted">{vnd(r.cost.v)}</td>
          {comps.map((c) => <PctCell key={c.k} v={vs(r[base].v, r[c.k].v)} />)}
        </tr>
      ))}</tbody>
    </table></div>
  );
}


const STATE: Record<SyncRow["state"], { l: string; c: string }> = {
  same: { l: "Đã ban hành, khớp bảng", c: "ok" }, diff: { l: "Lệch bảng, cần trình duyệt", c: "warn" }, pending: { l: "Chờ Giám đốc duyệt", c: "warn" }, na: { l: "Bảng chưa có giá", c: "bad" },
};
function ApproveSection({ rows, bod, edit }: { rows: SyncRow[]; bod: boolean; edit: boolean }) {
  const pend = rows.filter((r) => r.state === "pending");
  const diff = rows.filter((r) => r.state === "diff").length;
  return (
    <section className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Giá KAVIX bán lẻ: trình duyệt và ban hành</h2>
        {edit && diff > 0 && <form action={modelSubmitPrices}><button className="btn small">Trình duyệt {diff} giá lệch</button></form>}
      </div>
      <p className="muted" style={{ fontSize: 13, margin: "4px 0 10px" }}>Giá ban hành ở đây là giá mục Giá Kavix và Sales AI dùng. Giám đốc (CEO hoặc tài khoản được cấp quyền BoD) duyệt.</p>
      <form action={modelDecidePrices}>
        <div className="table-wrap"><table>
          <thead><tr><th>Mã hàng</th><th>Cỡ</th><th>Loại</th><th className="num" style={{ background: "#eef4ff" }}>KAVIX bán lẻ theo bảng</th><th className="num">Giá đang áp dụng</th><th className="num">Chênh</th><th>Trạng thái</th>{bod && <th>Chọn duyệt</th>}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.sku}>
              <td>{r.sku}</td><td>{r.size}</td><td className="muted">{r.shield === "S" ? "chống nhiễu" : "không chống nhiễu"}</td>
              <td className="num" style={{ background: "#eef4ff", fontWeight: 700 }}>{vnd(r.model)}</td>
              <td className="num">{r.current == null ? <span className="muted">chưa có</span> : <>{vnd(r.current)} <span className="muted" style={{ fontSize: 12 }}>từ {dmy(r.current_from)}</span></>}</td>
              <td className="num">{r.model != null && r.current != null ? pct(r.model / r.current - 1) : "N/A"}</td>
              <td><span className={`chip ${STATE[r.state].c}`}>{STATE[r.state].l}</span></td>
              {bod && <td>{r.state === "pending" && r.open ? <input type="checkbox" name="pid" value={r.open.id} defaultChecked aria-label={`Duyệt ${r.sku}`} /> : null}</td>}
            </tr>
          ))}</tbody>
        </table></div>
        {bod && pend.length > 0 && (
          <div className="row" style={{ marginTop: 10, gap: 8 }}>
            <input name="note" placeholder="Ghi chú duyệt" style={{ width: 240 }} />
            <button className="btn primary" name="to" value="approved">Duyệt ban hành</button>
            <button className="btn danger" name="to" value="rejected">Từ chối</button>
          </div>
        )}
      </form>
    </section>
  );
}

export default async function ModelPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage();
  const v = { userId: u.userId, orgId: u.orgId, role: u.role };
  const acc = await db(u, (c) => pricingAccess(c, v));
  if (!acc.intel) redirect("/pricing/kavix?denied=pricing.intel");
  const d = await db(u, async (c) => { const run = await latestRun(c); return { run, pr: await latestParams(c), sync: await syncRows(c, run, ictDate()) }; });
  const run = d.run, m = run?.market, r = run?.result, p = d.pr?.params;
  return (
    <>
      <PageHead title="Bảng giá" sub="So sánh giá cáp chống cháy 2 lõi KAVIX – Hottion – Việt Hàn – SPL theo bảng Excel CEO duyệt 14/12/2026. Đơn vị đ/m, chưa VAT." />
      <PricingTabs active="model" intel={acc.intel} />
      <Flash sp={sp} />
      {!run || !r?.S ? <Empty>Chưa có kết quả tính. Bấm “Tính lại ngay”.</Empty> : (
        <>
          <section className="card">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
              <div className="muted" style={{ lineHeight: 1.7 }}>
                Tính ngày <b>{dmy(run.calc_date)}</b> ({fmtDateTime(run.created_at)}, {run.trigger === "schedule" ? "lịch tuần" : run.trigger === "manual" ? "thủ công" : "đổi tham số"}, tham số v{run.version}).<br />

                Đồng Kavix (giá OEM): sợi 0,24 <b>{vnd(r.kavix_copper.c024)}</b> đ/kg, sợi 0,20 <b>{vnd(r.kavix_copper.c020)}</b> đ/kg = {r.kavix_copper.how}.
              </div>
              <form action={modelRerun}><button className="btn small">Tính lại ngay</button></form>
            </div>
            {run.errors.length > 0 && <ul style={{ margin: "8px 0 0" }}>{run.errors.map((e) => <li key={e} className="chip warn" style={{ display: "inline-block", marginRight: 6 }}>{e}</li>)}</ul>}
          </section>


          <ApproveSection rows={d.sync} bod={acc.bod} edit={can(u.role, "pricing.edit")} />
          <section className="card">
            <h2>A. Cáp chống nhiễu (KAVIX F120-KVxxS2LZ)</h2>
            <Compare t={r.S} base="retail" />
            <Compare t={r.S} base="oem" />
            <h2>B. Cáp không chống nhiễu (KAVIX F120-KVxxU2LZ)</h2>
            <Compare t={r.U} base="retail" />
            <Compare t={r.U} base="oem" />
            <p className="muted" style={{ fontSize: 13 }}>
              <span style={{ ...ORANGE, padding: "0 6px" }}>Ô cam</span> = cỡ hãng không có, đã nội suy (rê chuột xem cách tính). % dương: Kavix cao hơn đối thủ; âm: thấp hơn.
            </p>
          </section>


          <section className="card">
            <h2>Thị trường theo ngày dùng để tính</h2>
            <div className="table-wrap"><table>
              <thead><tr><th>Mốc</th><th>Ngày</th><th className="num">Đồng LME (USD/t)</th><th className="num">LLDPE DCE (CNY/t)</th><th className="num">Dầu Brent (USD/thùng)</th><th className="num">Tỷ giá bán USD VCB</th></tr></thead>
              <tbody>
                <tr style={{ background: "#eef4ff", fontWeight: 600 }}><td>Hiện nay</td><td>{dmy(run.calc_date)}</td>
                  <td className="num">{vnd(m?.lme)} <span className="muted" style={{ fontSize: 12 }}>{dmy(m?.lme_date)}</span></td>
                  <td className="num">{vnd(m?.lldpe)} <span className="muted" style={{ fontSize: 12 }}>{dmy(m?.lldpe_date)}</span></td>
                  <td className="num">{dec2(m?.brent)} <span className="muted" style={{ fontSize: 12 }}>{dmy(m?.brent_date)}</span></td>
                  <td className="num">{vnd(m?.fx)} <span className="muted" style={{ fontSize: 12 }}>{dmy(m?.fx_date)}</span></td></tr>
                <tr><td>KAVIX (giá đồng tháng)</td><td>tháng {m?.lme_month ? `${m.lme_month.slice(5)}/${m.lme_month.slice(0, 4)}` : "N/A"}</td>
                  <td className="num">{dec2(m?.lme_month_avg)} <span className="muted" style={{ fontSize: 12 }}>bình quân</span></td><td className="num muted">—</td><td className="num muted">—</td>
                  <td className="num">{vnd(m?.fx)} <span className="muted" style={{ fontSize: 12 }}>{dmy(m?.fx_date)}</span></td></tr>
                {(m?.anchors_used ?? []).map((a) => (
                  <tr key={a.key}><td>{a.label}</td><td>{dmy(a.date)}</td>
                    <td className="num">{dec2(a.lme)}</td>
                    <td className="num">{vnd(a.lldpe)} <span className="muted" style={{ fontSize: 12 }}>{a.lldpe_date ? dmy(a.lldpe_date) : "file Excel"}</span></td>
                    <td className="num">{dec2(a.brent)} <span className="muted" style={{ fontSize: 12 }}>{a.brent_date ? dmy(a.brent_date) : "file Excel"}</span></td>
                    <td className="num">{a.fx == null ? <span className="muted">không dùng (giá USD)</span> : <>{vnd(a.fx)} <span className="muted" style={{ fontSize: 12 }}>{a.fx_date ? dmy(a.fx_date) : "file Excel"}</span></>}</td></tr>
                ))}
              </tbody>
            </table></div>
            <p className="muted" style={{ fontSize: 13 }}>Đồng Kavix: sợi 0,24 <b>{vnd(r.kavix_copper.c024)}</b> đ/kg, sợi 0,20 <b>{vnd(r.kavix_copper.c020)}</b> đ/kg = {r.kavix_copper.how}. Nguồn tự động: Westmetall (LME), Sina Finance (LLDPE DCE, Brent), Vietcombank (tỷ giá). Đồng LME tại mốc giữ theo file Excel đã duyệt.</p>
          </section>
          <section className="card">
            <h2>Cách tính</h2>
            <ol className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
              <li>KAVIX: giá thành = vật tư theo định mức MES × (1 + {((p?.loss ?? 0) * 100).toLocaleString("vi-VN")}% hao hụt) + overhead {vnd(p?.kavix.overhead_month)} đ/tháng ÷ {p?.kavix.volume_km_month} km + khấu hao {vnd(p?.kavix.depreciation_year)} đ/năm ÷ ({p?.kavix.volume_km_month} km × 12). Giá OEM = giá thành ÷ (1 − {((p?.kavix.margin ?? 0) * 100).toLocaleString("vi-VN")}%); bán lẻ = OEM × {(1 + (p?.kavix.retail_markup ?? 0)).toLocaleString("vi-VN")}; làm tròn 10 đ.</li>
              <li>Giá đồng Kavix = LME bình quân tháng trước × tỷ giá bán VCB + phí gia công (CEO 15/12/2026; phí suy từ hợp đồng mua đồng 14/12).</li>
              <li>Đối thủ quy về hiện nay: giá báo + (chi phí vật tư hiện nay − lúc báo giá) theo 3 yếu tố đồng, tỷ giá, nhựa; định mức theo lớp của MES BMT. Đồng theo LME giao ngay × tỷ giá. Nhựa theo đúng vật liệu từng hãng (bảng dưới); LLDPE và dầu Brent chỉ là chỉ số giá hạt nền, không phải vật liệu của cáp. Hãng chuyển nguyên chênh lệch vật tư vào giá (giả định).</li>
              <li>Hottion: EXW USD/cuộn 500 m → đ/m theo tỷ giá hiện nay + chênh vật tư, × 1,08. Cỡ thiếu: hồi quy theo tiết diện ruột.</li>
              <li>Việt Hàn: giá 2×1,5 Full VAT → bỏ VAT 8% → + chênh vật tư → cỡ khác theo tỷ lệ trung bình (giá thành KAVIX, SPL, Hottion) → × 1,05.</li>
              <li>SPL: giá bán 15/11/2026 chưa VAT, giao kho Đà Nẵng. 2×0,75 loại 120 phút: hồi quy theo tiết diện. Dòng không chống nhiễu của SPL là loại 180 phút.</li>
              <li>Tự tính lại mỗi thứ Hai 08:00. Đồng LME, LLDPE (Sàn Đại Liên), dầu Brent (Sina) và tỷ giá bán VCB tự cập nhật theo ngày; mốc báo giá đối thủ lấy cùng nguồn tại ngày mốc. Giá bán lẻ đổi thì trình Giám đốc duyệt ở bảng trên rồi mới áp dụng.</li>
            </ol>
            {p && (() => {
              const f = (x: { lldpe: number; brent: number; cu: number }) => [x.lldpe ? `${Math.round(x.lldpe * 100)}% LLDPE` : "", x.brent ? `${Math.round(x.brent * 100)}% Brent` : "", x.cu ? `${Math.round(x.cu * 100)}% đồng LME` : ""].filter(Boolean).join(" + ") + `; ${Math.round((1 - x.lldpe - x.brent - x.cu) * 100)}% cố định`;
              const S = p.materials.share;
              const rows: [string, string, string][] = [
                ["LSZH (vỏ)", "Hottion, SPL", f(S.lszh)],
                ["Silicone (cách điện chịu lửa)", "Hottion, SPL", f(S.silicone)],
                ["XLPO (cách điện, vỏ)", "Việt Hàn", `${f(S.lszh)} (hạt polyolefin, tính như LSZH: ${p.materials.lszh_usd_kg} USD/kg × tỷ giá; giả định file Excel, chờ kỹ thuật xác nhận)`],
                ["Mica (băng chịu lửa)", "Việt Hàn", "không có chỉ số giá công khai → giữ giá trong báo giá"],
                ["AL-PET (chống nhiễu)", "loại có chống nhiễu", f(S.alpet)],
                ["Dây thoát TCCA", "loại có chống nhiễu", f(S.tcca)],
              ];
              return (<div className="table-wrap"><table>
                <thead><tr><th>Vật liệu</th><th>Hãng dùng</th><th>Giá vật liệu chạy theo</th></tr></thead>
                <tbody>{rows.map((r) => <tr key={r[0]}><td>{r[0]}</td><td>{r[1]}</td><td className="muted">{r[2]}</td></tr>)}</tbody>
              </table></div>);
            })()}
          </section>
        </>
      )}

    </>
  );
}
