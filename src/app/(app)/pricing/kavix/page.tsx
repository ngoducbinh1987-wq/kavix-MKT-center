/* Bảng giá → Giá Kavix: giá bán trực tiếp VNĐ/m chưa VAT theo SKU, có phiên bản, nháp → chờ duyệt → BoD ban hành.
   Cùng nguồn price_policies (list_price) mà Sales và Sales AI đang dùng; không tự điền từ OEM/EXW/giá đề xuất. */
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Empty } from "@/components/ui";
import { PricingTabs } from "@/components/PricingTabs";
import { fmtDateTime, ictDate } from "@/lib/util";
import { pricingAccess, f120Scope, kavixPriceList, CHANNEL_VI } from "@/pricing/store";
import { latestRun } from "@/pricing/modelStore";
import { kavixDecidePrices } from "@/app/actions/pricing";
import { describeGoods, type MesSpec } from "@/pricing/describe";

const ST: Record<string, { l: string; c: string }> = {
  draft: { l: "Nháp", c: "" }, pending: { l: "Chờ duyệt", c: "warn" }, approved: { l: "Đã duyệt", c: "ok" }, rejected: { l: "Từ chối", c: "bad" }, retired: { l: "Ngừng", c: "" },
};

export default async function KavixPricePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("pricing.read");
  const today = ictDate();
  const d = await db(u, async (c) => ({
    acc: await pricingAccess(c, { userId: u.userId, orgId: u.orgId, role: u.role }),
    scope: await f120Scope(c),
    list: await kavixPriceList(c),
    mes: (await c.query("select code, sales_name, spec from kmc.mes_products where code like 'F120-%' or code like 'HOME-%'")).rows as { code: string; sales_name: string | null; spec: MesSpec | null }[],
    run: await latestRun(c).catch(() => null), // Bảng so sánh (RLS intel): OEM của F120
  }));
  const showOem = d.acc.intel || d.acc.bod; // Giá OEM là giá vốn nội bộ: chỉ ID intel/BoD xem (CEO 18/12/2026)
  const SIZE_IDX: Record<string, number> = { "0.75": 0, "1": 1, "1.5": 2, "2.5": 3 };
  const oemOf = (sku: string, rules: Record<string, unknown> | null): number | null => {
    if (rules && rules.oem_vnd != null) return Number(rules.oem_vnd);
    const sc = d.scope.find((x) => x.sku === sku);
    const i = sc ? SIZE_IDX[String(sc.section_mm2)] : undefined;
    const v = sc && i !== undefined ? d.run?.result?.[sc.shielded ? "S" : "U"]?.rows?.[i]?.oem?.v : null;
    return typeof v === "number" ? v : null;
  };
  const vnd = (v: unknown) => (v == null || v === "" ? "N/A" : new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 }).format(Number(v)));
  const activeOf = (sku: string) => d.list.filter((p) => p.sku === sku && p.status === "approved" && p.effective_from <= today && (!p.effective_to || p.effective_to >= today));
  const skuSet = [...new Set([...d.scope.map((s) => s.sku), ...d.list.map((p) => p.sku as string)])];
  const groups: { title: string; skus: string[] }[] = [
    { title: "Cáp tín hiệu chống cháy KAVIX F120", skus: skuSet.filter((x) => x.startsWith("F120-")) },
    { title: "Dây đơn KAVIX HOMESAFE", skus: skuSet.filter((x) => x.startsWith("HOME-")) },
    { title: "Mã khác", skus: skuSet.filter((x) => !x.startsWith("F120-") && !x.startsWith("HOME-")) },
  ].filter((g) => g.skus.length);
  const label = (sku: string) => d.scope.find((s) => s.sku === sku)?.label ?? "";
  const Goods = ({ sku }: { sku: string }) => {
    const m = d.mes.find((x) => x.code === sku);
    if (!m) return <span className="muted">{label(sku) || "Chưa có trong MES"}</span>;
    const g = describeGoods(sku, m.sales_name, m.spec);
    return <div style={{ lineHeight: 1.5 }}><b>{g.title}</b><div className="muted" style={{ fontSize: 13 }}>• Kết cấu: {g.structure}<br />• Đóng gói: {g.packing}</div></div>;
  };
  const open = d.list.filter((p) => p.status === "draft" || p.status === "pending");
  return (
    <>
      <PageHead title="Bảng giá" sub="Giá Kavix bán (bán trực tiếp), VNĐ/m, chưa VAT, giao tại nhà máy BMT. Cáp F120 lấy từ cột KAVIX bán lẻ của Bảng so sánh giá; dây đơn HOMESAFE theo bảng giá CEO duyệt. Giám đốc duyệt ban hành; mỗi SKU chỉ một giá đang áp dụng." />
      <PricingTabs active="kavix" intel={d.acc.intel} />
      <Flash sp={sp} />
      {groups.map((g) => (
        <section className="card" key={g.title}>
          <h2>{g.title}: giá đang áp dụng ngày {today.split("-").reverse().join("/")}</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>Mã hàng</th><th>Mô tả hàng hóa (theo MES)</th><th>Kênh</th><th className="num">Giá bán KAVIX (VNĐ/m)</th>{showOem && <th className="num">Giá OEM BMT (VNĐ/m, nội bộ)</th>}<th>Hiệu lực</th><th>Người duyệt</th></tr></thead>
            <tbody>{g.skus.map((sku) => {
              const a = activeOf(sku);
              const p = a.length === 1 ? a[0] : null;
              return (
                <tr key={sku}>
                  <td><b>{sku}</b></td><td><Goods sku={sku} /></td><td>{CHANNEL_VI.truc_tiep}</td>
                  <td className="num">{p ? vnd(p.rules.price_vnd) : <span className="chip warn">{a.length > 1 ? "Mâu thuẫn: nhiều giá cùng hiệu lực" : "Chưa có giá Kavix được duyệt"}</span>}</td>
                  {showOem && <td className="num">{p ? vnd(oemOf(sku, p.rules)) : "—"}</td>}
                  <td>{p ? `${p.effective_from.split("-").reverse().join("/")}${p.effective_to ? ` → ${p.effective_to.split("-").reverse().join("/")}` : ""} (v${p.version})` : "—"}</td>
                  <td>{p ? `${p.approver ?? "?"} · ${fmtDateTime(p.approved_at)}` : "—"}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </section>
      ))}

      <section className="card">
        <h2>Chờ xử lý ({open.length})</h2>
        {!open.length ? <Empty>Không có bản nháp hoặc bản chờ duyệt.</Empty> : (
          <form action={kavixDecidePrices}>
            <div className="table-wrap"><table>
              <thead><tr><th>SKU</th><th className="num">Giá bán</th>{showOem && <th className="num">Giá OEM</th>}<th>Hiệu lực từ</th><th>Trạng thái</th><th>Ghi chú</th>{d.acc.bod && <th>Chọn duyệt</th>}</tr></thead>
              <tbody>{open.map((p) => (
                <tr key={p.id}>
                  <td>{p.sku} <span className="muted">v{p.version}</span></td><td className="num">{vnd(p.rules.price_vnd)}</td>
                  {showOem && <td className="num">{vnd(oemOf(p.sku, p.rules))}</td>}
                  <td>{p.effective_from.split("-").reverse().join("/")}</td>
                  <td><span className={`chip ${ST[p.status].c}`}>{ST[p.status].l}</span></td><td className="muted">{p.change_note ?? ""}</td>
                  {d.acc.bod && <td>{p.status === "pending" ? <input type="checkbox" name="pid" value={p.id} defaultChecked aria-label={`Duyệt ${p.sku}`} /> : null}</td>}
                </tr>
              ))}</tbody>
            </table></div>
            {d.acc.bod && open.some((p) => p.status === "pending") ? (
              <div className="row" style={{ gap: 8, marginTop: 10 }}>
                <input name="note" placeholder="Ghi chú duyệt" maxLength={300} />
                <button className="btn primary" name="to" value="approved">Duyệt ban hành</button>
                <button className="btn danger" name="to" value="rejected">Từ chối</button>
              </div>
            ) : <p className="muted" style={{ fontSize: 13 }}>Giám đốc (CEO hoặc tài khoản được cấp quyền BoD) duyệt tại đây; giá F120 cũng duyệt được ở Bảng so sánh giá.</p>}
          </form>
        )}
      </section>

      <details className="card">
        <summary><b>Lịch sử phiên bản ({d.list.length})</b></summary>
        <div className="table-wrap"><table>
          <thead><tr><th>SKU</th><th>Phiên bản</th><th className="num">Giá</th><th>Hiệu lực</th><th>Trạng thái</th><th>Người duyệt</th><th>Tạo bởi</th></tr></thead>
          <tbody>{d.list.map((p) => (
            <tr key={p.id}><td>{p.sku}</td><td>v{p.version}</td><td className="num">{vnd(p.rules.price_vnd)}</td>
              <td>{p.effective_from}{p.effective_to ? ` → ${p.effective_to}` : ""}</td><td><span className={`chip ${ST[p.status]?.c ?? ""}`}>{ST[p.status]?.l ?? p.status}</span></td>
              <td>{p.approver ? `${p.approver} · ${fmtDateTime(p.approved_at)}` : "—"}</td><td className="muted">{p.created_by}</td></tr>
          ))}</tbody>
        </table></div>
      </details>
    </>
  );
}
