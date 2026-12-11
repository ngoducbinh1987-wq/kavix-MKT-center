/* Phần dùng chung cho các trang Quảng cáo: thanh mục, chọn kỳ, ô chỉ số, biểu đồ chi theo ngày. */
import Link from "next/link";
import type { ReactNode } from "react";
import { PERIOD_KEYS, PLATFORM_LABEL, viDate, type Period, type DayRow, type Platform, type TargetCheck } from "@/v31/ads/report";

export const vnd = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${Math.round(n).toLocaleString("vi-VN")} đ`);
export const int = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Math.round(n).toLocaleString("vi-VN"));
export const pct = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${(n * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`);
export const ratio = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toLocaleString("vi-VN", { maximumFractionDigits: 2 }));
export const COLOR: Record<Platform, string> = { google: "#2f6fde", meta: "#8a4fd6" };

const TABS = [
  { href: "/ads", label: "Điều hành" },
  { href: "/ads/google", label: "Google Ads" },
  { href: "/ads/facebook", label: "Facebook" },
  { href: "/ads/bao-cao", label: "Báo cáo tổng hợp" },
];
export function AdsTabs({ active }: { active: string }) {
  return (
    <nav className="row" aria-label="Mục quảng cáo" style={{ gap: 6, flexWrap: "wrap", margin: "0 0 12px" }}>
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} className={`chip ${t.href === active ? "info" : ""}`} aria-current={t.href === active ? "page" : undefined}
          style={{ textDecoration: "none", padding: "6px 12px", fontWeight: t.href === active ? 700 : 500 }}>{t.label}</Link>
      ))}
    </nav>
  );
}

/** Chọn kỳ: các nút nhanh + khoảng ngày tự chọn (form GET, giữ các tham số khác). */
export function PeriodBar({ base, period, keep = {} }: { base: string; period: Period; keep?: Record<string, string> }) {
  const qs = (k: string) => `${base}?${new URLSearchParams({ ...keep, ky: k }).toString()}`;
  return (
    <div className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {PERIOD_KEYS.map((p) => (
          <Link key={p.key} href={qs(p.key)} className={`chip ${period.key === p.key ? "info" : ""}`} style={{ textDecoration: "none", fontWeight: period.key === p.key ? 700 : 500 }}>{p.label}</Link>
        ))}
      </div>
      <form method="get" action={base} className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "flex-end", marginLeft: "auto" }}>
        {Object.entries(keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <label>Từ ngày<input type="date" name="tu" defaultValue={period.from} required /></label>
        <label>Đến ngày<input type="date" name="den" defaultValue={period.to} required /></label>
        <button className="btn small">Xem</button>
      </form>
      <div className="muted" style={{ width: "100%" }}>Kỳ đang xem: <b>{period.label}</b> ({viDate(period.from)} – {viDate(period.to)}, {period.days} ngày)</div>
    </div>
  );
}

/** Ô chỉ số, kèm số kỳ trước khi có. */
export function Tile({ label, value, prev, hint }: { label: string; value: ReactNode; prev?: ReactNode; hint?: ReactNode }) {
  return (
    <div>
      <span className="muted">{label}</span>
      <b>{value}</b>
      {prev !== undefined && <span className="muted">kỳ trước {prev}</span>}
      {hint && <span className="muted">{hint}</span>}
    </div>
  );
}

/** Trần chi: đã chi tháng này / trần tháng, trần ngày. */
export function CapMeter({ spent, month, day }: { spent: number; month: number | null; day: number | null }) {
  if (!month) return <span className="muted">Chưa đặt trần chi</span>;
  const r = Math.min(1, spent / month);
  return (
    <div>
      <div style={{ height: 8, borderRadius: 4, background: "var(--line, #e3e7e5)", overflow: "hidden" }} role="meter" aria-valuemin={0} aria-valuemax={month} aria-valuenow={spent} aria-label="Đã chi so với trần tháng">
        <div style={{ width: `${r * 100}%`, height: "100%", background: r >= 0.8 ? "#c0392b" : "#2e8b57" }} />
      </div>
      <span className="muted">{vnd(spent)} / {vnd(month)} tháng ({pct(spent / month)}){day ? ` · trần ${vnd(day)}/ngày` : ""}</span>
    </div>
  );
}

/** Biểu đồ cột chi theo ngày (một hoặc hai nền tảng), kèm số trong tooltip. */
export function DailyBars({ rows, platforms }: { rows: DayRow[]; platforms: Platform[] }) {
  const dates = [...new Set(rows.map((r) => r.date))];
  const val = (d: string, p: Platform) => rows.find((r) => r.date === d && r.platform === p)?.spend ?? 0;
  const max = Math.max(0, ...dates.flatMap((d) => platforms.map((p) => val(d, p))));
  if (max === 0) return <p className="muted">Chưa có chi phí trong kỳ này nên chưa vẽ biểu đồ.</p>;
  const step = Math.max(1, Math.ceil(dates.length / 10));
  return (
    <figure style={{ margin: 0 }}>
      {platforms.length > 1 && (
        <figcaption className="row" style={{ gap: 12, fontSize: 13 }}>
          {platforms.map((p) => <span key={p}><span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, background: COLOR[p], marginRight: 4 }} />{PLATFORM_LABEL[p]}</span>)}
        </figcaption>
      )}
      <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 140, padding: "8px 0", borderBottom: "1px solid var(--line, #e3e7e5)", overflowX: "auto" }}>
        {dates.map((d) => (
          <div key={d} style={{ display: "flex", alignItems: "flex-end", gap: 1, flex: "1 0 14px", height: "100%" }}>
            {platforms.map((p) => {
              const v = val(d, p);
              return <div key={p} title={`${viDate(d)} · ${PLATFORM_LABEL[p]}: ${vnd(v)}`} style={{ flex: 1, height: `${(v / max) * 100}%`, minHeight: v > 0 ? 2 : 0, background: COLOR[p], borderRadius: "3px 3px 0 0" }} />;
            })}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 3, fontSize: 11 }} className="muted" aria-hidden>
        {dates.map((d, i) => <div key={d} style={{ flex: "1 0 14px", textAlign: "center" }}>{i % step === 0 ? d.slice(8, 10) + "/" + d.slice(5, 7) : ""}</div>)}
      </div>
      <p className="muted" style={{ marginTop: 4 }}>Cột cao nhất: {vnd(max)}. Rê chuột (hoặc chạm) vào cột để xem số.</p>
    </figure>
  );
}

const TSTATUS = { dat: { label: "Đạt", cls: "ok" }, chua_dat: { label: "Chưa đạt", cls: "bad" }, chua_du_so: { label: "Chưa đủ số liệu", cls: "" } };
export function TargetTable({ checks }: { checks: TargetCheck[] }) {
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Chỉ tiêu</th><th className="num">Thực tế</th><th className="num">Mục tiêu</th><th>Đánh giá</th></tr></thead>
      <tbody>{checks.map((t) => (
        <tr key={t.label}>
          <td>{t.label}</td>
          <td className="num"><b>{t.fmt === "pct" ? pct(t.value) : vnd(t.value)}</b></td>
          <td className="num">{t.op === ">=" ? "≥" : "≤"} {t.fmt === "pct" ? pct(t.target) : vnd(t.target)}</td>
          <td><span className={`chip ${TSTATUS[t.status].cls}`}>{TSTATUS[t.status].label}</span></td>
        </tr>))}
      </tbody>
    </table></div>
  );
}

export function Notes({ notes }: { notes: string[] }) {
  if (!notes.length) return <p className="muted">Không có điểm bất thường trong kỳ.</p>;
  return <ul className="list">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>;
}

export type SP = Promise<Record<string, string | string[] | undefined>>;
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
