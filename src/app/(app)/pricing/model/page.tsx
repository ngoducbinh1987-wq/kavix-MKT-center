/* Bảng giá → Bảng so sánh (theo file Excel CEO duyệt 14/12/2026). Chỉ ID có quyền 'intel'; RLS chặn thêm ở DB.
   Bố cục giữ như sheet Tong_hop: A. cáp chống nhiễu, B. không chống nhiễu; mỗi phần 2 bảng (KAVIX bán lẻ / giá OEM so đối thủ). */
import { redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Empty } from "@/components/ui";
import { PricingTabs } from "@/components/PricingTabs";
import { fmtDateTime } from "@/lib/util";
import { pricingAccess } from "@/pricing/store";
import { latestRun, latestParams } from "@/pricing/modelStore";
import { vs, type Cell, type Table } from "@/pricing/costModel";
import { modelRerun, modelParamsSave } from "@/app/actions/pricing";

const vnd = (v: number | null | undefined) => (v == null ? "N/A" : Math.round(v).toLocaleString("vi-VN"));
const pct = (v: number | null) => (v == null ? "N/A" : `${v > 0 ? "+" : ""}${(v * 100).toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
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

export default async function ModelPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage();
  const v = { userId: u.userId, orgId: u.orgId, role: u.role };
  const acc = await db(u, (c) => pricingAccess(c, v));
  if (!acc.intel) redirect("/pricing/kavix?denied=pricing.intel");
  const d = await db(u, async (c) => ({ run: await latestRun(c), pr: await latestParams(c) }));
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
                Đồng LME giao ngay <b>{vnd(m?.lme)}</b> USD/t ({dmy(m?.lme_date)}) · Tỷ giá bán USD VCB <b>{vnd(m?.fx)}</b> ({dmy(m?.fx_date)}) · LLDPE {vnd(m?.lldpe)} CNY/t, Brent {m?.brent?.toLocaleString("vi-VN")} USD/thùng (nhập tay, {dmy(p?.current_manual.date)}).<br />
                Đồng Kavix (giá OEM): sợi 0,24 <b>{vnd(r.kavix_copper.c024)}</b> đ/kg, sợi 0,20 <b>{vnd(r.kavix_copper.c020)}</b> đ/kg = {r.kavix_copper.how}.
              </div>
              <form action={modelRerun}><button className="btn small">Tính lại ngay</button></form>
            </div>
            {run.errors.length > 0 && <ul style={{ margin: "8px 0 0" }}>{run.errors.map((e) => <li key={e} className="chip warn" style={{ display: "inline-block", marginRight: 6 }}>{e}</li>)}</ul>}
          </section>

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
            <h2>Cách tính</h2>
            <ol className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
              <li>KAVIX: giá thành = vật tư theo định mức MES × (1 + {((p?.loss ?? 0) * 100).toLocaleString("vi-VN")}% hao hụt) + overhead {vnd(p?.kavix.overhead_month)} đ/tháng ÷ {p?.kavix.volume_km_month} km + khấu hao {vnd(p?.kavix.depreciation_year)} đ/năm ÷ ({p?.kavix.volume_km_month} km × 12). Giá OEM = giá thành ÷ (1 − {((p?.kavix.margin ?? 0) * 100).toLocaleString("vi-VN")}%); bán lẻ = OEM × {(1 + (p?.kavix.retail_markup ?? 0)).toLocaleString("vi-VN")}; làm tròn 10 đ.</li>
              <li>Giá đồng Kavix = LME bình quân tháng trước × tỷ giá bán VCB + phí gia công (CEO 15/12/2026; phí suy từ hợp đồng mua đồng 14/12).</li>
              <li>Đối thủ quy về hiện nay: giá báo + (chi phí vật tư hiện nay − lúc báo giá). Đồng theo LME giao ngay × tỷ giá, nhựa theo LLDPE và dầu Brent, định mức MES BMT. Hãng chuyển nguyên chênh lệch vật tư vào giá (giả định).</li>
              <li>Hottion: EXW USD/cuộn 500 m → đ/m theo tỷ giá hiện nay + chênh vật tư, × 1,08. Cỡ thiếu: hồi quy theo tiết diện ruột.</li>
              <li>Việt Hàn: giá 2×1,5 Full VAT → bỏ VAT 8% → + chênh vật tư → cỡ khác theo tỷ lệ trung bình (giá thành KAVIX, SPL, Hottion) → × 1,05.</li>
              <li>SPL: giá bán 15/11/2026 chưa VAT, giao kho Đà Nẵng. 2×0,75 loại 120 phút: hồi quy theo tiết diện. Dòng không chống nhiễu của SPL là loại 180 phút.</li>
              <li>Tự tính lại mỗi thứ Hai 08:00. LME và tỷ giá VCB tự cập nhật; LLDPE và Brent nhập tay ở mục dưới.</li>
            </ol>
          </section>
        </>
      )}

      {p && acc.bod && (
        <section className="card">
          <h2>Tham số anh chỉnh được</h2>
          <form action={modelParamsSave} className="grid" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(210px,1fr))", gap: 10 }}>
            <label>Phí gia công đồng 0,24 (đ/kg)<input name="fee024" defaultValue={p.kavix.copper_fee_024 ?? ""} required /></label>
            <label>Phí gia công đồng 0,20 (đ/kg)<input name="fee020" defaultValue={p.kavix.copper_fee_020 ?? ""} required /></label>
            <label>Sản lượng (km/tháng)<input name="volume" defaultValue={p.kavix.volume_km_month} required /></label>
            <label>Lãi gộp trên giá OEM (%)<input name="margin_pct" defaultValue={String(+(p.kavix.margin * 100).toFixed(4)).replace(".", ",")} required /></label>
            <label>Bán lẻ = OEM × (1 + %)<input name="markup_pct" defaultValue={String(+(p.kavix.retail_markup * 100).toFixed(4)).replace(".", ",")} required /></label>
            <label>Hao hụt sản xuất (%)<input name="loss_pct" defaultValue={String(+(p.loss * 100).toFixed(4)).replace(".", ",")} required /></label>
            <label>LLDPE 7042 hiện nay (CNY/t)<input name="lldpe" defaultValue={p.current_manual.lldpe} required /></label>
            <label>Brent hiện nay (USD/thùng)<input name="brent" defaultValue={String(p.current_manual.brent).replace(".", ",")} required /></label>
            <label>Ngày dữ liệu LLDPE/Brent<input type="date" name="manual_date" defaultValue={p.current_manual.date} /></label>
            <label>Ghi chú<input name="note" placeholder="Lý do đổi" /></label>
            <div><button className="btn primary">Lưu và tính lại</button></div>
          </form>
          <p className="muted" style={{ fontSize: 13 }}>Mỗi lần lưu tạo phiên bản tham số mới (giữ lịch sử, v{d.pr?.version} hiện tại). Định mức MES, báo giá đối thủ và mốc thị trường giữ theo file Excel đã duyệt.</p>
        </section>
      )}
    </>
  );
}
