/* KMC V4 — đo vượt trần chi quảng cáo (SQL dùng chung cho KPI SOP và điều kiện nghiệm thu).
   Google: theo NGÀY (tổng chi ngày > trần ngày đang hiệu lực).
   Meta: theo TUẦN TRƯỢT 7 ngày (CEO chọn 16/12/2026 23:15, D-014): Meta được chi một ngày tới 175% ngân sách ngày nhưng giữ trung bình tuần,
   nên vượt trần khi tổng chi 7 ngày > tổng trần ngày đang hiệu lực của 7 ngày đó (75.000 đ/ngày → 525.000 đ/7 ngày).
   Trả một dòng: gia_tri = số lần vượt, dat = (gia_tri = 0). */

const ICT = "(now() at time zone 'Asia/Ho_Chi_Minh')::date";
const capOn = (p: string, day: string) =>
  `(select b.limit_amount from kmc.budgets b where b.scope = 'ads:${p}:day' and b.approved_by is not null and b.period_start <= ${day} order by b.period_start desc limit 1)`;

/** Số ngày (Google) vượt trần ngày, từ ngày `from` (biểu thức SQL kiểu date) đến hôm nay. */
export function overCapDaySql(p: "google" | "meta", from: string): string {
  return `select count(*) gia_tri, count(*) = 0 dat from (select a.date, sum(a.spend_vnd) chi, ${capOn(p, "a.date")} tran
  from kmc.ad_daily a where a.platform = '${p}' and a.level = 'campaign' and a.date >= (${from}) and a.date <= ${ICT} group by a.date) x where tran is not null and chi > tran`;
}

/** Số cửa sổ 7 ngày (kết thúc ở mỗi ngày từ `from` đến hôm nay) có tổng chi Meta vượt tổng trần ngày của 7 ngày đó. */
export function overCapWeekSql(p: "meta", from: string): string {
  return `select count(*) gia_tri, count(*) = 0 dat from (
  select d.d,
    (select coalesce(sum(a.spend_vnd), 0) from kmc.ad_daily a where a.platform = '${p}' and a.level = 'campaign' and a.date between d.d - 6 and d.d) chi,
    (select sum(${capOn(p, "g.g")}) from (select (d.d - k) g from generate_series(0, 6) k) g) tran
  from (select ((${from}) + k) d from generate_series(0, greatest(${ICT} - (${from}), -1)) k) d) x where tran is not null and chi > tran`;
}

/** Vượt trần theo đúng cách đo của nền tảng (Google ngày, Meta tuần trượt). */
export const overCapSql = (p: "google" | "meta", from: string) => (p === "meta" ? overCapWeekSql("meta", from) : overCapDaySql("google", from));

/** Các cửa sổ 7 ngày của Meta kết thúc ở mỗi ngày trong `days` ngày gần nhất: tổng chi, tổng trần, có vượt không (cho A02 đối chiếu). */
export function metaWeekWindowsSql(days = 14): string {
  return `select d.d::text ngay_cuoi, (d.d - 6)::text ngay_dau,
    (select coalesce(sum(a.spend_vnd), 0)::bigint from kmc.ad_daily a where a.platform = 'meta' and a.level = 'campaign' and a.date between d.d - 6 and d.d) chi_7_ngay,
    (select sum(${capOn("meta", "g.g")})::bigint from (select (d.d - k) g from generate_series(0, 6) k) g) tran_7_ngay
  from (select (${ICT} - k) d from generate_series(0, ${Math.max(0, Math.floor(days) - 1)}) k) d order by d.d`;
}
