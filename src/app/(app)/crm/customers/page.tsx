/* Data khách hàng chung (migration 0035) — một bộ data cho KMC, CRM, quảng cáo và Google Sheet "Data kavix _Marketing".
   Chỉ đọc ở đây. Sửa thông tin khách trên Google Sheet (tự đồng bộ 10 phút/lần) hoặc qua lead CRM. */
import { requirePage, db } from "@/lib/session";
import { Flash, PageHead, Empty, When, BackLink } from "@/components/ui";

type SP = Promise<Record<string, string | string[] | undefined>>;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const POTENTIAL = ["A - Cao", "B - Khá", "C - Thấp", "D - Loại", "Chưa đánh giá"];
const TIERS = ["Vàng", "Bạc", "Đồng", "Lạnh", "Loại", "Đã mua Kavix"];

export default async function CustomersPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  const term = s(sp.q).trim().slice(0, 80);
  const potential = POTENTIAL.includes(s(sp.potential)) ? s(sp.potential) : "";
  const source = s(sp.source) === "kmc" ? "kmc" : "";
  const tier = TIERS.includes(s(sp.tier)) ? s(sp.tier) : "";
  const d = await db(u, async (c) => {
    const rows = (await c.query(
      `select m.ma_kh, m.phone, m.full_name, m.company, m.province, m.customer_group, m.potential, m.kavix_status, m.fb_use,
              m.heizka_status, m.update_source, m.updated_at, m.quality_score, m.quality_tier, m.quality_reason
         from kmc.customer_master m
        where ($1 = '' or m.phone = kmc.norm_phone($1) or m.ma_kh = upper($1) or m.tax_code = $1
               or lower(coalesce(m.company, '')) like '%' || lower($1) || '%' or lower(coalesce(m.full_name, '')) like '%' || lower($1) || '%')
          and ($2 = '' or m.potential = $2)
          and ($3 = '' or coalesce(m.update_source, '') like 'KMC%' or coalesce(m.origin_sources, '') like '%KMC%')
          and ($4 = '' or m.quality_tier = $4)
        order by case when $4 = '' then null else m.quality_score end desc nulls last, m.updated_at desc, m.ma_kh
        limit 100`, [term, potential, source, tier])).rows;
    const tiers = (await c.query(
      `select quality_tier t, count(*)::int n from kmc.customer_master group by 1`)).rows as { t: string | null; n: number }[];
    const stat = (await c.query(
      `select count(*)::int total, count(*) filter (where fb_use = 'Có')::int fb,
              count(*) filter (where coalesce(update_source, '') like 'KMC%' or coalesce(origin_sources, '') like '%KMC%')::int kmc,
              (select count(*)::int from kmc.customer_exclusions) bought, max(updated_at) last
         from kmc.customer_master`)).rows[0];
    return { rows, stat, tiers };
  });
  const st = d.stat;

  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/crm">Đại lý & khách hàng</BackLink>
      <PageHead title="Data khách hàng chung" sub={<>Một bộ data cho KMC, CRM, quảng cáo và Google Sheet "Data kavix _Marketing" (đồng bộ 10 phút/lần). Chỉ số di động.</>} />
      <section className="card tight">
        <div className="row">
          <span className="chip">{st.total.toLocaleString("vi-VN")} khách</span>
          <span className="chip">{st.fb.toLocaleString("vi-VN")} chạy được Facebook</span>
          <span className="chip">{st.kmc.toLocaleString("vi-VN")} từ KMC</span>
          <span className="chip">{st.bought.toLocaleString("vi-VN")} đã mua Heizka (loại trừ)</span>
          {TIERS.map((t) => { const n = d.tiers.find((x) => x.t === t)?.n ?? 0; return <a key={t} className="chip" href={`?tier=${encodeURIComponent(t)}`}>{t}: {n.toLocaleString("vi-VN")}</a>; })}
          {st.last && <span className="muted">Cập nhật gần nhất <When d={st.last} /></span>}
        </div>
      </section>
      <form className="card tight row">
        <input type="search" name="q" defaultValue={term} placeholder="Số điện thoại, Mã KH, MST, tên công ty, họ tên" aria-label="Tìm khách" style={{ flex: "2 1 220px" }} />
        <select name="potential" defaultValue={potential} aria-label="Mức tiềm năng" style={{ flex: "1 1 140px" }}><option value="">Mọi mức</option>{POTENTIAL.map((x) => <option key={x}>{x}</option>)}</select>
        <select name="tier" defaultValue={tier} aria-label="Hạng chất lượng" style={{ flex: "1 1 120px" }}><option value="">Mọi hạng</option>{TIERS.map((x) => <option key={x}>{x}</option>)}</select>
        <label className="check"><input type="checkbox" name="source" value="kmc" defaultChecked={source === "kmc"} /> Chỉ khách từ KMC</label>
        <button className="small">Tìm</button>
      </form>
      <section className="card">
        {d.rows.length === 0 ? <Empty>Không có khách khớp điều kiện.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Mã KH</th><th>Khách</th><th>Nhóm / tỉnh</th><th>Hạng</th><th>Mức</th><th>Trạng thái Kavix</th><th>Lịch sử Heizka</th><th>Cập nhật</th></tr></thead>
            <tbody>{d.rows.map((r) => (
              <tr key={r.ma_kh}>
                <td className="mono">{r.ma_kh}<div className="muted">{r.phone}</div></td>
                <td>{r.company ?? "—"}<div className="muted">{r.full_name ?? ""}</div></td>
                <td>{r.customer_group ?? "—"}<div className="muted">{r.province ?? ""}</div></td>
                <td title={r.quality_reason ?? ""}><strong>{r.quality_tier ?? "—"}</strong>{r.quality_score != null && <div className="muted">{r.quality_score} điểm</div>}</td>
                <td>{r.potential ?? "—"}{r.fb_use === "Không" && <div className="muted">không chạy FB</div>}</td>
                <td>{r.kavix_status ?? "—"}</td>
                <td>{r.heizka_status ?? "—"}</td>
                <td><When d={r.updated_at} /><div className="muted">{r.update_source ?? ""}</div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <p className="muted" style={{ marginTop: 8 }}>Hiện tối đa 100 dòng (lọc theo hạng: xếp điểm cao trước). Điểm và hạng KMC tự tính lại mỗi khi khách thay đổi. Sửa thông tin khách trên Google Sheet; lead mới và doanh nghiệp KMC tìm được tự vào data này.</p>
      </section>
    </>
  );
}
