/** Thành phần dùng chung cho màn hình V3. */
export const SIGNAL_KIND: Record<string, string> = { project: "Dự án", tender: "Gói thầu", contractor: "Nhà thầu", distributor: "Nhà phân phối", competitor: "Đối thủ", price: "Giá", regulation: "Quy chuẩn", demand: "Nhu cầu" };

/** Thanh mức. good: càng đầy càng tốt (mục tiêu). Mặc định: càng đầy càng phải để ý (chi phí). */
export function Meter({ value, max, good }: { value: number; max: number; good?: boolean }) {
  const p = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const cls = good ? "" : p >= 100 ? "bad" : p >= 80 ? "warn" : "";
  return <div className="meter" role="img" aria-label={`${Math.round(p)}%`}><span className={cls} style={{ width: `${p}%` }} /></div>;
}
export function daysLeft(d: Date | string): string {
  const h = Math.max(0, (new Date(d).getTime() - Date.now()) / 3600_000);
  return h >= 48 ? `${Math.floor(h / 24)} ngày` : `${Math.ceil(h)} giờ`;
}
