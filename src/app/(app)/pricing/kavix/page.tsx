/* Bảng giá → Giá Kavix: giá bán trực tiếp VNĐ/m chưa VAT theo SKU, có phiên bản, nháp → chờ duyệt → BoD ban hành.
   Cùng nguồn price_policies (list_price) mà Sales và Sales AI đang dùng; không tự điền từ OEM/EXW/giá đề xuất. */
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { PageHead, Flash, Hidden, Empty } from "@/components/ui";
import { PricingTabs } from "@/components/PricingTabs";
import { fmtDateTime, ictDate } from "@/lib/util";
import { pricingAccess, f120Scope, kavixPriceList, CHANNEL_VI } from "@/pricing/store";
import { fmtVndM } from "@/pricing/f120";
import { kavixDraft, kavixStatus } from "@/app/actions/pricing";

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
    skus: (await c.query("select code sku from kmc.mes_products union select sku from kmc.products order by 1")).rows.map((r) => r.sku as string),
  }));
  const edit = can(u.role, "pricing.edit");
  const activeOf = (sku: string) => d.list.filter((p) => p.sku === sku && p.status === "approved" && p.effective_from <= today && (!p.effective_to || p.effective_to >= today));
  const skuSet = [...new Set([...d.scope.map((s) => s.sku), ...d.list.map((p) => p.sku as string)])];
  const label = (sku: string) => d.scope.find((s) => s.sku === sku)?.label ?? "";
  const open = d.list.filter((p) => p.status === "draft" || p.status === "pending");
  return (
    <>
      <PageHead title="Bảng giá" sub="Giá Kavix bán trực tiếp ra thị trường, VNĐ/m, chưa VAT. Chỉ BoD ban hành; mỗi SKU và kênh chỉ một giá đang áp dụng." />
      <PricingTabs active="kavix" intel={d.acc.intel} />
      <Flash sp={sp} />
      <section className="card">
        <h2>Giá đang áp dụng ngày {today.split("-").reverse().join("/")}</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>SKU</th><th>Quy cách</th><th>Kênh</th><th className="num">Giá VNĐ/m chưa VAT</th><th>Hiệu lực</th><th>Người duyệt</th></tr></thead>
          <tbody>{skuSet.map((sku) => {
            const a = activeOf(sku);
            const p = a.length === 1 ? a[0] : null;
            return (
              <tr key={sku}>
                <td>{sku}</td><td className="muted">{label(sku)}</td><td>{CHANNEL_VI.truc_tiep}</td>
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
                <td><div className="row">
                  {edit && p.status === "draft" && <form action={kavixStatus}><Hidden name="id" value={p.id} /><Hidden name="to" value="pending" /><button className="small">Gửi duyệt</button></form>}
                  {edit && p.status === "pending" && <form action={kavixStatus}><Hidden name="id" value={p.id} /><Hidden name="to" value="draft" /><button className="small ghost">Rút về nháp</button></form>}
                  {d.acc.bod && <form action={kavixStatus} className="row"><Hidden name="id" value={p.id} /><Hidden name="to" value="approved" />
                    <input name="note" type="text" placeholder="Ghi chú duyệt" aria-label="Ghi chú duyệt" style={{ width: 140 }} /><button className="small primary">Ban hành</button></form>}
                  {d.acc.bod && <form action={kavixStatus}><Hidden name="id" value={p.id} /><Hidden name="to" value="rejected" /><button className="small danger">Từ chối</button></form>}
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {!d.acc.bod && open.length > 0 && <p className="muted">Tài khoản này không có quyền BoD nên không ban hành được giá.</p>}
      </section>

      {edit && (
        <details className="card" open={sp.new === "1"}>
          <summary><b>Tạo phiên bản giá mới</b></summary>
          <form action={kavixDraft} className="stack" style={{ marginTop: 10 }}>
            <div className="field"><label htmlFor="k-sku">SKU (danh mục Kavix)</label>
              <select id="k-sku" name="sku" required defaultValue="">{[<option key="" value="" disabled>Chọn SKU</option>, ...d.skus.map((s) => <option key={s} value={s}>{s}{label(s) ? ` — ${label(s)}` : ""}</option>)]}</select></div>
            <div className="field"><label htmlFor="k-price">Giá bán trực tiếp VNĐ/m, chưa VAT</label><input id="k-price" name="price" type="text" inputMode="decimal" required placeholder="vd 21.500" /></div>
            <div className="field"><label htmlFor="k-ef">Ngày hiệu lực</label><input id="k-ef" name="effective_from" type="date" required defaultValue={today} /></div>
            <div className="field"><label htmlFor="k-note">Căn cứ / ghi chú</label><input id="k-note" name="note" type="text" /></div>
            <button className="primary">Lưu nháp</button>
          </form>
        </details>
      )}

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
