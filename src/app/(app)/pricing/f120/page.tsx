/* Bảng giá → So sánh F120. Chỉ tài khoản được cấp quyền 'intel' theo ID. Kiểm quyền TRƯỚC khi đọc dữ liệu; RLS chặn thêm ở DB. */
import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Empty } from "@/components/ui";
import { PricingTabs } from "@/components/PricingTabs";
import { fmtDateTime, ictDate } from "@/lib/util";
import { pricingAccess, f120Scope, comparisonRows, comparisonWeeks, lastRuns, kavixPriceAt, splLowerFireRef } from "@/pricing/store";
import { COMPETITORS, COMPETITOR_NAME, STATUS_VI, SCOPE_SECTIONS, fillSizes, fmtVndM, fmtPct, weekStartOf, type Competitor, type Status, type SizePoint } from "@/pricing/f120";
import { rerunComparison } from "@/app/actions/pricing";

const SC: Record<Status, string> = { ok: "ok", pending_f120: "warn", partial: "warn", no_base: "bad" };
const range = (a: unknown, b: unknown, f: (v: unknown) => string) => (a === null ? "N/A" : b !== null && Number(b) !== Number(a) ? `${f(a)} – ${f(b)}` : f(a));

export default async function F120Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const u = await requirePage();
  const v = { userId: u.userId, orgId: u.orgId, role: u.role };
  const acc = await db(u, (c) => pricingAccess(c, v));
  if (!acc.intel) redirect("/pricing/kavix?denied=pricing.intel");
  const comps = (Array.isArray(sp.c) ? sp.c : sp.c ? [sp.c] : []).filter((x): x is Competitor => COMPETITORS.includes(x as Competitor));
  const sel = comps.length ? comps : COMPETITORS;
  const today = ictDate();
  const d = await db(u, async (c) => {
    const weeks = await comparisonWeeks(c);
    const week = s("week") && weeks.includes(s("week")!) ? s("week")! : weeks[0] ?? null;
    const scope = await f120Scope(c);
    const rows = week ? await comparisonRows(c, week, { sku: s("sku") || undefined, competitors: sel }) : [];
    const kav = Object.fromEntries(await Promise.all(scope.map(async (x) => [x.sku, await kavixPriceAt(c, x.sku, week ? (rows.find((r) => r.kavix_sku === x.sku)?.calc ?? week) : today)])));
    const all = week ? await comparisonRows(c, week, {}) : [];
    const calc = all[0]?.calc ? String(all[0].calc) : today;
    const spl30 = week && sel.includes("spl") ? await splLowerFireRef(c, calc) : [];
    return { weeks, week, scope, rows, all, kav, spl30, runs: await lastRuns(c, 5) };
  });
  const sec = s("sec") ? Number(s("sec")) : null;
  const sh = s("sh") === "1" ? true : s("sh") === "0" ? false : null;
  const scope = d.scope.filter((x) => (!s("sku") || x.sku === s("sku")) && (sec === null || x.section_mm2 === sec) && (sh === null || x.shielded === sh));
  const lastOk = d.runs.find((r) => r.status === "ok" || r.status === "partial");
  const q = new URLSearchParams(); if (d.week) q.set("week", d.week);
  return (
    <>
      <PageHead title="So sánh giá F120" sub="Giá Kavix (BoD duyệt) với giá bán thị trường nội suy của đối thủ, VNĐ/m chưa VAT. Chênh lệch = Kavix − đối thủ; số dương = Kavix cao hơn.">
        <Link className="btn small" href={`/api/pricing/f120/export?${q}`}>Xuất CSV</Link>
      </PageHead>
      <PricingTabs active="f120" intel />
      <Flash sp={sp as Record<string, string>} />
      <form className="card row" method="get">
        <select name="week" defaultValue={d.week ?? ""} aria-label="Tuần">{d.weeks.length ? d.weeks.map((w) => <option key={w} value={w}>Tuần {w.split("-").reverse().join("/")}</option>) : <option value="">Chưa có kết quả</option>}</select>
        <select name="sku" defaultValue={s("sku") ?? ""} aria-label="SKU"><option value="">Mọi SKU</option>{d.scope.map((x) => <option key={x.sku} value={x.sku}>{x.sku}</option>)}</select>
        <select name="sec" defaultValue={s("sec") ?? ""} aria-label="Tiết diện"><option value="">Mọi tiết diện</option>{[0.75, 1, 1.5, 2.5].map((x) => <option key={x} value={x}>{String(x).replace(".", ",")} mm²</option>)}</select>
        <select name="sh" defaultValue={s("sh") ?? ""} aria-label="Chống nhiễu"><option value="">Có và không chống nhiễu</option><option value="1">Có chống nhiễu</option><option value="0">Không chống nhiễu</option></select>
        {COMPETITORS.map((k) => <label key={k} className="row" style={{ gap: 4 }}><input type="checkbox" name="c" value={k} defaultChecked={sel.includes(k)} />{COMPETITOR_NAME[k]}</label>)}
        <button className="small">Xem</button>
      </form>
      <section className="card row between">
        <div className="muted">
          {lastOk ? <>Tính thành công gần nhất: <b>{fmtDateTime(lastOk.finished_at)}</b> (tuần {lastOk.week}, {lastOk.trigger === "schedule" ? "theo lịch" : "chạy tay"}). </> : "Chưa có lần tính thành công. "}
          Lịch tự động: 08:00 thứ Hai (giờ Việt Nam).
          {d.runs[0]?.status === "failed" && <span className="chip bad">Lần chạy gần nhất lỗi — kết quả hợp lệ cũ được giữ</span>}
          {d.runs[0]?.errors?.length > 0 && d.runs[0]?.status === "partial" && <span className="chip warn">{d.runs[0].errors.length} lỗi ở lần chạy gần nhất</span>}
        </div>
        <form action={rerunComparison} className="row"><input type="hidden" name="week" value={d.week && d.week !== weekStartOf(today) ? d.week : ""} /><button className="small primary">Tính lại {d.week && d.week !== weekStartOf(today) ? `tuần ${d.week}` : "tuần này"}</button></form>
      </section>
      {d.week && <Matrix scope={d.scope} rows={d.all} kav={d.kav} comps={sel} spl30={d.spl30} />}
      {!d.week ? <Empty>Chưa có kết quả. Nhập báo giá đối thủ ở tab &quot;Báo giá đối thủ&quot;, xác nhận, hệ thống tính ngay.</Empty> : scope.map((x) => {
        const k = d.kav[x.sku];
        const rs = d.rows.filter((r) => r.kavix_sku === x.sku);
        return (
          <section key={x.sku} className="card">
            <div className="row between">
              <h2 style={{ margin: 0 }}>{x.sku} <span className="muted" style={{ fontWeight: 400 }}>{x.label}</span></h2>
              <div>Kavix: {k ? <b>{fmtVndM(k.price)} đ/m</b> : <span className="chip warn">Chưa có giá Kavix được duyệt</span>}</div>
            </div>
            {!rs.length ? <p className="muted">Chưa có báo giá đối thủ phù hợp đúng quy cách cho tuần này.</p> : (
              <div className="table-wrap"><table>
                <thead><tr><th>Đối thủ</th><th>Quy cách trên chứng từ</th><th className="num">Giá thị trường đ/m</th><th className="num">Chênh lệch đ/m</th><th className="num">Chênh lệch %</th><th>Ngày dữ liệu</th><th>Trạng thái</th><th></th></tr></thead>
                <tbody>{rs.map((r) => (
                  <tr key={r.id}>
                    <td>{COMPETITOR_NAME[r.competitor as Competitor]}</td>
                    <td>{r.spec_text}{r.qty ? <span className="muted"> · SL {Number(r.qty).toLocaleString("vi-VN")} {r.qty_unit ?? ""}</span> : null}</td>
                    <td className="num"><Link href={`/pricing/f120/r/${r.id}`}>{range(r.market_low, r.market_high, (v) => fmtVndM(v as number))}</Link></td>
                    <td className="num">{r.status === "ok" ? range(r.diff_vnd_low, r.diff_vnd_high, (v) => `${Number(v) > 0 ? "+" : ""}${fmtVndM(v as number)}`) : "—"}</td>
                    <td className="num">{r.status === "ok" ? range(r.diff_pct_low, r.diff_pct_high, (v) => fmtPct(v as number)) : "—"}</td>
                    <td className="muted">BG {String(r.issued_on).split("-").reverse().join("/")} · tính {String(r.calc).split("-").reverse().join("/")}</td>
                    <td><span className={`chip ${SC[r.status as Status]}`}>{STATUS_VI[r.status as Status]}</span>
                      {r.status !== "ok" && r.last_ok_at && <div className="muted">Hợp lệ gần nhất: {fmtDateTime(r.last_ok_at)}</div>}</td>
                    <td><Link href={`/pricing/f120/r/${r.id}`} className="small">Chi tiết</Link></td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
        );
      })}
      <p className="muted">Chỉ tính chênh lệch chính thức khi ghép đúng quy cách, có căn cứ F120 và đủ dữ liệu nội suy. Dòng 30PH/180PH hoặc khác tiết diện không được dùng thay.</p>
    </>
  );
}

type Row = Record<string, unknown>;
type Sku = { sku: string; section_mm2: number; shielded: boolean };
/** Bảng ma trận kiểu Excel: hàng = cỡ, cột = Kavix | đối thủ, kèm chênh lệch. Ô * là nội suy theo tiết diện (CEO 14/12/2026 23:29). */
type Col = { key: string; comp: Competitor; title: string; sub: string; ref?: boolean };
function Matrix({ scope, rows, kav, comps, spl30 }: { scope: Sku[]; rows: Row[]; kav: Record<string, { price: number } | null>; comps: Competitor[]; spl30: { sku: string; market: number | null }[] }) {
  // CEO 14/12/2026 23:44: tách SPL thành 120PH (tương đương F120) và 30PH (chỉ tham khảo, dưới F120).
  const cols: Col[] = comps.flatMap((c): Col[] => c === "spl"
    ? [{ key: "spl", comp: c, title: "SPL 120PH", sub: "tương đương F120" }, { key: "spl30", comp: c, title: "SPL 30PH", sub: "tham khảo, dưới F120", ref: true }]
    : [{ key: c, comp: c, title: COMPETITOR_NAME[c], sub: c === "viet_han" ? "chờ xác nhận F120" : "F180 (≥ F120)" }]);
  const usable = (r: Row) => r.market_low !== null && r.status !== "no_base";
  const pts = (comp: Competitor, shielded: boolean): (SizePoint & { r: Row })[] => {
    const out: (SizePoint & { r: Row })[] = [];
    for (const x of scope.filter((y) => y.shielded === shielded)) {
      const r = rows.find((y) => y.kavix_sku === x.sku && y.competitor === comp && usable(y));
      if (r) out.push({ sec: x.section_mm2, v: Number(r.market_low), r });
    }
    return out;
  };
  const diff = (k: number | undefined, v: number | null) => (k === undefined || v === null ? null : { d: k - v, p: ((k - v) / v) * 100 });
  return (
    <>
      {[true, false].map((sh) => {
        const skus = SCOPE_SECTIONS.map((sec) => scope.find((x) => x.shielded === sh && x.section_mm2 === sec)).filter(Boolean) as Sku[];
        if (!skus.length) return null;
        const ref = pts("spl", sh).length >= 2 ? pts("spl", sh) : pts("spl", true);
        const secs = skus.map((x) => x.section_mm2);
        const p30 = skus.map((x) => ({ x, m: spl30.find((y) => y.sku === x.sku)?.market })).filter((y) => y.m != null).map((y) => ({ sec: y.x.section_mm2, v: Number(y.m), r: null as unknown as Row }));
        const fill = Object.fromEntries(cols.map((col) => {
          const p = col.key === "spl30" ? p30 : pts(col.comp, sh);
          return [col.key, { p, f: fillSizes(p, secs, col.comp === "spl" ? [] : ref, "SPL 120PH") }];
        })) as Record<string, { p: (SizePoint & { r: Row })[]; f: ReturnType<typeof fillSizes> }>;
        const show = cols.filter((col) => fill[col.key].p.length);
        if (!show.length) return null;
        return (
          <section key={String(sh)} className="card">
            <h2 style={{ marginTop: 0 }}>Bảng so sánh {sh ? "có chống nhiễu (S)" : "không chống nhiễu (U)"} — đ/m chưa VAT</h2>
            <div className="table-wrap"><table>
              <thead>
                <tr><th rowSpan={2}>Cỡ</th><th rowSpan={2} className="num">Kavix</th>{show.map((col) => <th key={col.key} colSpan={2} style={{ textAlign: "center" }}>{col.title}<div className="muted" style={{ fontWeight: 400 }}>{col.sub}</div></th>)}</tr>
                <tr>{show.map((col) => [<th key={col.key + "v"} className="num">Giá</th>, <th key={col.key + "d"} className="num">Kavix − hãng</th>])}</tr>
              </thead>
              <tbody>{skus.map((x) => {
                const k = kav[x.sku]?.price;
                return (
                  <tr key={x.sku}>
                    <td><b>2×{String(x.section_mm2).replace(".", ",")}</b> <span className="muted">{x.sku}</span></td>
                    <td className="num">{k !== undefined ? <b>{fmtVndM(k)}</b> : <span className="muted">chưa duyệt</span>}</td>
                    {show.map((col) => {
                      const cell = fill[col.key].f.get(x.section_mm2)!;
                      const q = fill[col.key].p.find((y) => Math.abs(y.sec - x.section_mm2) < 1e-9);
                      const src = col.ref ? null : q?.r;
                      const pend = !col.ref && (src ? src.status === "pending_f120" : fill[col.key].p.some((y) => y.r?.status === "pending_f120"));
                      const dd = diff(k, cell.v);
                      return [
                        <td key={col.key + "v"} className="num" title={cell.how} style={col.ref ? { background: "var(--muted-bg, #f5f5f5)" } : undefined}>
                          {cell.v === null ? <span className="muted">N/A</span> : src ? <Link href={`/pricing/f120/r/${String(src.id)}`}>{fmtVndM(cell.v)}</Link> : <>{fmtVndM(cell.v)}{cell.interp ? "*" : ""}</>}
                          {pend && cell.v !== null && <span className="chip warn" style={{ marginLeft: 4 }}>chờ F120</span>}
                        </td>,
                        <td key={col.key + "d"} className="num" style={col.ref ? { background: "var(--muted-bg, #f5f5f5)" } : undefined}>{dd ? <span className={dd.d > 0 ? "" : "muted"}>{dd.d > 0 ? "+" : ""}{fmtVndM(dd.d)} ({fmtPct(dd.p)})</span> : "—"}</td>,
                      ];
                    })}
                  </tr>
                );
              })}</tbody>
            </table></div>
            <p className="muted" style={{ marginBottom: 0 }}>* nội suy theo tiết diện (rê chuột để xem cách tính): hãng có ≥ 2 cỡ báo giá → nối tuyến tính; chỉ 1 cỡ → theo tỷ lệ giữa các cỡ của SPL 120PH. Cột SPL 30PH (nền xám) chỉ để tham khảo: chịu lửa 30 phút, thấp hơn F120, không phải chênh lệch chính thức. Số không dấu * tính từ báo giá gốc, bấm để xem chi tiết. Chênh lệch dương = Kavix cao hơn.</p>
          </section>
        );
      })}
    </>
  );
}
