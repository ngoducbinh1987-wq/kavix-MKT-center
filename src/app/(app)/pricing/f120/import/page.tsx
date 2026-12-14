/* Bảng giá → Báo giá đối thủ: danh sách chứng từ gốc + tạo chứng từ mới (tải tệp gốc). Chỉ tài khoản 'intel' theo ID. */
import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Empty } from "@/components/ui";
import { PricingTabs } from "@/components/PricingTabs";
import { fmtDateTime } from "@/lib/util";
import { pricingAccess } from "@/pricing/store";
import { COMPETITOR_NAME, type Competitor } from "@/pricing/f120";
import { newCompetitorDoc } from "@/app/actions/pricing";
import { DocFields } from "../doc-fields";

const ST: Record<string, { l: string; c: string }> = { draft: { l: "Nháp — chờ xác nhận", c: "warn" }, confirmed: { l: "Đã xác nhận", c: "ok" }, void: { l: "Đã hủy", c: "" } };

export default async function ImportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage();
  const acc = await db(u, (c) => pricingAccess(c, { userId: u.userId, orgId: u.orgId, role: u.role }));
  if (!acc.intel) redirect("/pricing/kavix?denied=pricing.intel");
  const docs = await db(u, async (c) => (await c.query(
    `select d.id, d.competitor, d.title, d.doc_no, to_char(d.issued_on,'YYYY-MM-DD') issued, to_char(d.valid_until,'YYYY-MM-DD') valid, d.status, d.created_at,
            (select count(*) from kmc.competitor_quote_lines l where l.doc_id = d.id) n_lines, (select count(*) from kmc.competitor_doc_files f where f.doc_id = d.id) n_files
       from kmc.competitor_docs d order by d.issued_on desc, d.created_at desc limit 100`)).rows);
  return (
    <>
      <PageHead title="Báo giá đối thủ" sub="Lưu chứng từ gốc và từng dòng hàng. Người có quyền xem trước, sửa và xác nhận các trường trước khi dùng để so sánh." />
      <PricingTabs active="import" intel />
      <Flash sp={sp} />
      <details className="card" open={!docs.length || sp.new === "1"}>
        <summary><b>Nhập chứng từ mới</b></summary>
        <form action={newCompetitorDoc} className="stack" style={{ marginTop: 10 }} encType="multipart/form-data">
          <DocFields />
          <div className="field"><label htmlFor="file">Tệp gốc (PDF, ảnh, Excel, CSV; tối đa 4 MB)</label><input id="file" name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.xls,.xlsx,.csv" /></div>
          <button className="primary">Lưu nháp và nhập dòng hàng</button>
        </form>
      </details>
      <section className="card">
        <h2>Chứng từ ({docs.length})</h2>
        {!docs.length ? <Empty>Chưa có chứng từ.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Hãng</th><th>Chứng từ</th><th>Phát hành</th><th>Hết hiệu lực</th><th className="num">Dòng</th><th className="num">Tệp</th><th>Trạng thái</th><th>Tạo lúc</th></tr></thead>
            <tbody>{docs.map((d) => (
              <tr key={d.id}><td>{COMPETITOR_NAME[d.competitor as Competitor]}</td><td><Link href={`/pricing/f120/doc/${d.id}`}>{d.title}</Link>{d.doc_no ? <span className="muted"> · {d.doc_no}</span> : null}</td>
                <td>{d.issued}</td><td>{d.valid ?? "—"}</td><td className="num">{d.n_lines}</td><td className="num">{d.n_files}</td>
                <td><span className={`chip ${ST[d.status].c}`}>{ST[d.status].l}</span></td><td className="muted">{fmtDateTime(d.created_at)}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
