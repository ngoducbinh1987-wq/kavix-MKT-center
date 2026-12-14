/* Bảng giá → So sánh F120. Chỉ tài khoản được cấp quyền 'intel' theo ID. Kiểm quyền TRƯỚC khi đọc dữ liệu; RLS chặn thêm ở DB. */
import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Empty } from "@/components/ui";
import { PricingTabs } from "@/components/PricingTabs";
import { fmtDateTime, ictDate } from "@/lib/util";
import { pricingAccess, f120Scope, comparisonRows, comparisonWeeks, lastRuns, kavixPriceAt } from "@/pricing/store";
import { COMPETITORS, COMPETITOR_NAME, STATUS_VI, fmtVndM, fmtPct, weekStartOf, type Competitor, type Status } from "@/pricing/f120";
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
    return { weeks, week, scope, rows, kav, runs: await lastRuns(c, 5) };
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
