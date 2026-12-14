/* Bảng giá → Giá Kavix: giá bán trực tiếp VNĐ/m chưa VAT theo SKU, có phiên bản, nháp → chờ duyệt → BoD ban hành.
   Cùng nguồn price_policies (list_price) mà Sales và Sales AI đang dùng; không tự điền từ OEM/EXW/giá đề xuất. */
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Empty } from "@/components/ui";
import { PricingTabs } from "@/components/PricingTabs";
import { fmtDateTime, ictDate } from "@/lib/util";
import { pricingAccess, f120Scope, kavixPriceList, CHANNEL_VI } from "@/pricing/store";
import { fmtVndM } from "@/pricing/f120";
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
    mes: (await c.query("select code, sales_name, spec from kmc.mes_products where code like 'F120-%'")).rows as { code: string; sales_name: string | null; spec: MesSpec | null }[],
  }));
  const activeOf = (sku: string) => d.list.filter((p) => p.sku === sku && p.status === "approved" && p.effective_from <= today && (!p.effective_to || p.effective_to >= today));
  const skuSet = [...new Set([...d.scope.map((s) => s.sku), ...d.list.map((p) => p.sku as string)])];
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
      <PageHead title="Bảng giá" sub="Giá Kavix bán lẻ (bán trực tiếp), VNĐ/m, chưa VAT. Lấy từ cột KAVIX bán lẻ của Bảng so sánh giá, Giám đốc duyệt ban hành tại đó; mỗi SKU chỉ một giá đang áp dụng." />
      <PricingTabs active="kavix" intel={d.acc.intel} />
      <Flash sp={sp} />
      <section className="card">
        <h2>Giá đang áp dụng ngày {today.split("-").reverse().join("/")}</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>Mã hàng</th><th>Mô tả hàng hóa (theo MES)</th><th>Kênh</th><th className="num">Giá VNĐ/m chưa VAT</th><th>Hiệu lực</th><th>Người duyệt</th></tr></thead>
          <tbody>{skuSet.map((sku) => {
            const a = activeOf(sku);
            const p = a.length === 1 ? a[0] : null;
            return (
              <tr key={sku}>
                <td><b>{sku}</b></td><td><Goods sku={sku} /></td><td>{CHANNEL_VI.truc_tiep}</td>
                <td className="num">{p ? fmtVndM(p.rules.price_vnd) : <span className="chip warn">{a.length > 1 ? "Mâu thuẫn: nhiều giá cùng hiệu lực" : "Chưa có giá Kavix được duyệt"}</span>}</td>
                <td>{p ? `${p.effective_from.split("-").reverse().join("/")}${p.effective_to ? ` → ${p.effective_to.split("-").reverse().join("/")}` : ""} (v${p.version})` : "—"}</td>
                <td>{p ? `${p.approver ?? "?"} · ${fmtDateTime(p.approved_at)}` : "—"}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </section>

      <section className="card">
        <h2>Chờ xử lý ({open.length})</h2>
        {!open.length ? <Empty>Không có bản nháp hoặc bản chờ duyệt.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>SKU</th><th className="num">Giá</th><th>Hiệu lực từ</th><th>Trạng thái</th><th>Ghi chú</th><th></th></tr></thead>
            <tbody>{open.map((p) => (
              <tr key={p.id}>
                <td>{p.sku} <span className="muted">v{p.version}</span></td><td className="num">{fmtVndM(p.rules.price_vnd)}</td>
                <td>{p.effective_from.split("-").reverse().join("/")}</td>
                <td><span className={`chip ${ST[p.status].c}`}>{ST[p.status].l}</span></td><td className="muted">{p.change_note ?? ""}</td>
                <td className="muted">{p.status === "pending" ? "Chờ Giám đốc duyệt tại Bảng so sánh giá" : ""}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <details className="card">
        <summary><b>Lịch sử phiên bản ({d.list.length})</b></summary>
        <div className="table-wrap"><table>
          <thead><tr><th>SKU</th><th>Phiên bản</th><th className="num">Giá</th><th>Hiệu lực</th><th>Trạng thái</th><th>Người duyệt</th><th>Tạo bởi</th></tr></thead>
          <tbody>{d.list.map((p) => (
            <tr key={p.id}><td>{p.sku}</td><td>v{p.version}</td><td className="num">{fmtVndM(p.rules.price_vnd)}</td>
              <td>{p.effective_from}{p.effective_to ? ` → ${p.effective_to}` : ""}</td><td><span className={`chip ${ST[p.status]?.c ?? ""}`}>{ST[p.status]?.l ?? p.status}</span></td>
              <td>{p.approver ? `${p.approver} · ${fmtDateTime(p.approved_at)}` : "—"}</td><td className="muted">{p.created_by}</td></tr>
          ))}</tbody>
        </table></div>
      </details>
    </>
  );
}
