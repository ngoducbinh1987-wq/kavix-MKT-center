"use client";
/* Form báo giá chung Kavix: chọn mã hàng (giá niêm yết đang hiệu lực), số lượng, đơn giá chỉnh được. Hiện ngay mức giảm từng dòng và
   cảnh báo khi vượt ngưỡng Sales (quá ngưỡng → báo giá chờ CEO/anh Giang duyệt). Số cuối cùng do máy chủ + DB tính lại, form chỉ để xem trước. */
import { useMemo, useState } from "react";

export interface CatOpt { sku: string; price: number; unit: string; name: string | null }
interface Line { sku: string; qty: string; price: string }

const n = (s: string) => Number(s.replace(/[.\s]/g, "").replace(",", "."));
const vnd = (v: number) => Math.round(v).toLocaleString("vi-VN");

export function QuoteLines({ catalog, limit, external = false }: { catalog: CatOpt[]; limit: number; external?: boolean }) {
  const [lines, setLines] = useState<Line[]>([{ sku: "", qty: "", price: "" }]);
  const set = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...p } : l)));
  const calc = useMemo(() => lines.map((l) => {
    const c = catalog.find((x) => x.sku === l.sku);
    const qty = n(l.qty), price = n(l.price);
    const disc = c && price > 0 ? Math.round((1 - price / c.price) * 10000) / 100 : null;
    return { c, qty, price, disc, amount: c && qty > 0 && price > 0 ? Math.round(qty * price) : 0 };
  }), [lines, catalog]);
  const total = calc.reduce((s, x) => s + x.amount, 0);
  const maxDisc = Math.max(0, ...calc.map((x) => x.disc ?? 0));
  const over = maxDisc > limit;
  return (
    <div className="stack">
      <div className="table-wrap"><table>
        <thead><tr><th>Mã hàng</th><th className="num">Giá niêm yết</th><th className="num">Số lượng</th><th className="num">Đơn giá báo khách (VNĐ)</th><th className="num">Giảm</th><th className="num">Thành tiền</th><th /></tr></thead>
        <tbody>{lines.map((l, i) => {
          const x = calc[i];
          return (
            <tr key={i}>
              <td style={{ minWidth: 220 }}>
                <select name="sku" value={l.sku} required={!external && i === 0} aria-label="Mã hàng"
                  onChange={(e) => { const c = catalog.find((y) => y.sku === e.target.value); set(i, { sku: e.target.value, price: c ? String(c.price) : "" }); }}>
                  <option value="">Chọn mã hàng…</option>
                  {catalog.map((c) => <option key={c.sku} value={c.sku}>{c.sku}{c.name ? ` · ${c.name}` : ""}</option>)}
                </select>
              </td>
              <td className="num">{x.c ? `${vnd(x.c.price)}/${x.c.unit}` : "—"}</td>
              <td className="num"><input type="text" name="qty" inputMode="decimal" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} style={{ width: 90 }} aria-label="Số lượng" required={!!l.sku} /></td>
              <td className="num"><input type="text" name="price" inputMode="decimal" value={l.price} onChange={(e) => set(i, { price: e.target.value })} style={{ width: 110 }} aria-label="Đơn giá" required={!!l.sku} /></td>
              <td className="num">{x.disc === null ? "—" : x.disc > 0 ? <span className={`chip ${x.disc > limit ? "bad" : ""}`}>−{x.disc.toLocaleString("vi-VN")}%</span> : x.disc < 0 ? <span className="chip ok">+{(-x.disc).toLocaleString("vi-VN")}%</span> : "0%"}</td>
              <td className="num">{x.amount ? vnd(x.amount) : "—"}</td>
              <td>{lines.length > 1 && <button type="button" className="btn ghost" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))} aria-label="Bỏ dòng">✕</button>}</td>
            </tr>
          );
        })}</tbody>
        <tfoot><tr><td colSpan={5} className="num"><b>Tổng cộng (chưa VAT)</b></td><td className="num"><b>{vnd(total)}</b></td><td /></tr></tfoot>
      </table></div>
      <div className="row between">
        <button type="button" className="btn" onClick={() => setLines((ls) => [...ls, { sku: "", qty: "", price: "" }])} disabled={lines.length >= 50}>+ Thêm dòng</button>
        {!external && (over
          ? <span className="chip bad">Giảm {maxDisc.toLocaleString("vi-VN")}% vượt ngưỡng {limit}%: báo giá sẽ chờ CEO/anh Giang duyệt</span>
          : <span className="chip ok">Trong thẩm quyền Sales (giảm ≤ {limit}%): chốt và tải PDF ngay</span>)}
        {external && maxDisc > limit && <span className="chip warn">Giảm {maxDisc.toLocaleString("vi-VN")}% vượt ngưỡng {limit}%: KMC sẽ báo CEO/anh Giang</span>}
      </div>
    </div>
  );
}
