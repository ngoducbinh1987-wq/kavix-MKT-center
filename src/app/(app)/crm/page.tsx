import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { createTaskAction } from "@/app/actions/core";
import { dedupeDecideAction } from "@/app/actions/domain";
import { CATEGORIES } from "@/core/dealer/normalize";
import { PROVINCES } from "@/core/dealer/provinces";
import { Flash, PageHead, Empty, TIER_CLS, Hidden } from "@/components/ui";

type SP = Promise<Record<string, string | string[] | undefined>>;
const s = (v: unknown) => (typeof v === "string" ? v : "");

export default async function CrmPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  const tab = s(sp.tab) || "companies";
  const tier = s(sp.tier);
  const province = s(sp.province);
  const owner = s(sp.owner);
  const qtext = s(sp.q).slice(0, 80);
  const d = await db(u, async (c) => {
    const rows = (await c.query(
      `select c.id, c.legal_name, c.province, c.category, c.fit_score, c.tier, c.status, c.needs_verification, c.outreach_approved, u.full_name owner,
         (select count(*)::int from kmc.company_evidence e where e.company_id = c.id) ev
       from kmc.companies c left join kmc.users u on u.id = c.owner_user_id
       where c.status not in ('merged') and ($1 = '' or c.tier = $1) and ($2 = '' or c.province = $2)
         and ($3 = '' or ($3 = 'none' and c.owner_user_id is null) or ($3 = 'me' and c.owner_user_id = $5))
         and ($4 = '' or c.normalized_name like '%' || lower($4) || '%' or c.tax_code = $4)
       order by c.fit_score desc nulls last, c.created_at desc limit 200`,
      [tier, province, owner, qtext, u.userId],
    )).rows;
    const reviews = (await c.query(
      `select r.id, r.match_reason, a.id aid, a.legal_name an, a.province ap, b.id bid, b.legal_name bn, b.province bp
         from kmc.dedupe_reviews r join kmc.companies a on a.id = r.company_id join kmc.companies b on b.id = r.candidate_id where r.status = 'open' order by r.created_at limit 50`,
    )).rows;
    const counts = (await c.query("select count(*) filter (where status <> 'merged')::int total, count(*) filter (where tier = 'A' and status <> 'merged')::int a from kmc.companies")).rows[0];
    return { rows, reviews, counts };
  });

  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Đại lý & khách hàng" sub={`${d.counts.total} doanh nghiệp · ${d.counts.a} hạng A · điểm phù hợp, không phải xác suất mua`}>
        <Link className="btn small" href="/crm/customers">Data khách hàng chung →</Link>
        <Link className="btn small primary" href="/crm/leads">Lead & RFQ →</Link>
      </PageHead>
      <div className="row" style={{ marginBottom: 10 }}>
        <Link className={`btn small ${tab === "companies" ? "primary" : ""}`} href="/crm">Danh sách</Link>
        <Link className={`btn small ${tab === "review" ? "primary" : ""}`} href="/crm?tab=review">Kiểm tra trùng ({d.reviews.length})</Link>
        {can(u.role, "company.import") && <Link className={`btn small ${tab === "import" ? "primary" : ""}`} href="/crm?tab=import">Nhập danh sách</Link>}
      </div>

      {tab === "companies" && (
        <>
          <form className="card tight row">
            <input type="text" name="q" defaultValue={qtext} placeholder="Tên hoặc mã số DN" aria-label="Tìm" style={{ flex: "2 1 160px" }} />
            <select name="tier" defaultValue={tier} aria-label="Hạng" style={{ flex: "1 1 90px" }}><option value="">Mọi hạng</option><option>A</option><option>B</option><option>C</option></select>
            <select name="province" defaultValue={province} aria-label="Tỉnh" style={{ flex: "1 1 130px" }}><option value="">Mọi tỉnh</option>{PROVINCES.map((p) => <option key={p}>{p}</option>)}</select>
            <select name="owner" defaultValue={owner} aria-label="Phụ trách" style={{ flex: "1 1 130px" }}><option value="">Mọi người</option><option value="me">Của tôi</option><option value="none">Chưa giao</option></select>
            <button className="small">Lọc</button>
          </form>
          <section className="card">
            {d.rows.length === 0 ? <Empty>Chưa có doanh nghiệp. Nhập danh sách CSV từ Sales hoặc giao việc W02.</Empty> : (
              <div className="table-wrap"><table>
                <thead><tr><th>Doanh nghiệp</th><th className="num">Điểm</th><th>Tỉnh</th><th>Nhóm</th><th>Phụ trách</th><th>Trạng thái</th></tr></thead>
                <tbody>{d.rows.map((r) => (
                  <tr key={r.id}>
                    <td><Link href={`/crm/companies/${r.id}`}>{r.legal_name}</Link><div className="muted">{r.ev} nguồn{r.needs_verification ? " · cần xác minh" : ""}</div></td>
                    <td className="num">{r.fit_score ?? "—"} {r.tier && <span className={`chip ${TIER_CLS[r.tier]}`}>{r.tier}</span>}</td>
                    <td>{r.province ?? "—"}</td>
                    <td>{r.category ? CATEGORIES[r.category as keyof typeof CATEGORIES] : "—"}</td>
                    <td>{r.owner ?? <span className="muted">Chưa giao</span>}</td>
                    <td>{r.status === "verified" ? <span className="chip ok">Đã xác minh</span> : r.status === "in_review" ? <span className="chip warn">Xem trùng</span> : r.status === "rejected" ? <span className="chip">Loại</span> : <span className="chip">Mới</span>}{r.outreach_approved && <> <span className="chip info">Được tiếp cận</span></>}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
        </>
      )}

      {tab === "review" && (
        <section className="card">
          <h2>Có thể trùng — cần người quyết</h2>
          {d.reviews.length === 0 ? <Empty>Không có mục cần xem</Empty> : (
            <ul className="list">{d.reviews.map((r) => (
              <li key={r.id}>
                <div><Link href={`/crm/companies/${r.aid}`}>{r.an}</Link> ({r.ap ?? "?"}) ↔ <Link href={`/crm/companies/${r.bid}`}>{r.bn}</Link> ({r.bp ?? "?"})</div>
                <div className="muted">{r.match_reason}</div>
                {can(u.role, "dedupe.decide") && (
                  <div className="row" style={{ marginTop: 6 }}>
                    <form action={dedupeDecideAction}><Hidden name="id" value={r.id} /><Hidden name="decision" value="merge" /><button className="small primary">Gộp (giữ mọi nguồn)</button></form>
                    <form action={dedupeDecideAction}><Hidden name="id" value={r.id} /><Hidden name="decision" value="keep" /><button className="small">Là 2 công ty khác nhau</button></form>
                  </div>
                )}
              </li>
            ))}</ul>
          )}
        </section>
      )}

      {tab === "import" && can(u.role, "company.import") && (
        <section className="card">
          <h2>Nhập danh sách doanh nghiệp</h2>
          <p className="muted">Mỗi dòng phải có URL nguồn công khai hoặc ghi rõ nguồn nội bộ. Không nhập dữ liệu cá nhân. Hệ thống chuẩn hóa, gộp trùng theo mã DN/tên miền/điện thoại DN, chấm điểm v1 — không gửi liên hệ nào.</p>
          <form action={createTaskAction} encType="multipart/form-data">
            <Hidden name="workflow" value="W02" />
            <div className="field"><label htmlFor="csvf">File CSV (UTF-8)</label><input id="csvf" name="csv" type="file" accept=".csv,text/csv" required /></div>
            <div className="field"><label htmlFor="pv">Tỉnh mục tiêu của lô (tuỳ chọn)</label><input id="pv" name="provinces" type="text" placeholder="Hưng Yên, Hà Nội" /></div>
            <button className="primary full">Nhập qua Agent A07</button>
          </form>
          <details style={{ marginTop: 10 }}><summary>Mẫu cột CSV</summary>
            <pre className="mono" style={{ whiteSpace: "pre-wrap" }}>ten_doanh_nghiep,mst,website,dien_thoai,dia_chi,tinh,nhom,mo_ta,nguon{"\n"}Công ty TNHH ABC,0101234567,abc.vn,02438xxxxxx,"Số 1, Hà Nội",Hà Nội,Đại lý thiết bị PCCC,Phân phối thiết bị PCCC,https://...</pre>
            <p className="muted">Nhóm hợp lệ: {Object.values(CATEGORIES).join(", ")}</p>
          </details>
        </section>
      )}
    </>
  );
}
