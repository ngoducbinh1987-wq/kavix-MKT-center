import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { submitClaimAction, addProductAction, approveProductAction, uploadDocAction, decideDocAction } from "@/app/actions/domain";
import { Flash, PageHead, Empty, When, Hidden } from "@/components/ui";

type SP = Promise<Record<string, string | string[] | undefined>>;
const CLAIM_TYPE: Record<string, string> = { standard: "Tiêu chuẩn", certificate: "Chứng nhận", test_result: "Kết quả thử nghiệm", spec: "Thông số", origin: "Xuất xứ", capability: "Năng lực", policy: "Chính sách" };

export default async function KnowledgePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("knowledge.read");
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const d = await db(u, async (c) => ({
    products: (await c.query("select p.*, (select count(*)::int from kmc.claims cl where cl.product_id = p.id and cl.status = 'approved') approved_claims from kmc.products p order by p.product_line, p.sku")).rows,
    claims: (await c.query("select cl.*, p.sku, u.full_name reviewer, (select id from kmc.approvals a where a.target_id = cl.id order by created_at desc limit 1) approval_id from kmc.claims cl left join kmc.products p on p.id = cl.product_id left join kmc.users u on u.id = cl.reviewer_id order by cl.created_at desc limit 100")).rows,
    docs: q
      ? (await c.query("select id, doc_type, title, sku, status, source_ref, created_at, ts_headline('simple', body_text, plainto_tsquery('simple', $1)) hl from kmc.knowledge_docs where search @@ plainto_tsquery('simple', $1) order by created_at desc limit 50", [q])).rows
      : (await c.query("select id, doc_type, title, sku, status, source_ref, created_at, left(body_text, 160) hl from kmc.knowledge_docs order by created_at desc limit 50")).rows,
  }));
  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Kho kiến thức" sub="Agent chỉ dùng claim và tài liệu đã được Kỹ thuật/QC duyệt, đúng SKU và phiên bản." />
      <div className="banner warn">Chưa có datasheet/biên bản thử nghiệm chính thức (đầu vào I01). Mọi bài nêu tiêu chuẩn, chứng nhận, khả năng chống cháy sẽ bị chặn cho đến khi có claim được duyệt.</div>

      <section className="card">
        <h2>Sản phẩm / SKU</h2>
        <div className="table-wrap"><table><thead><tr><th>Mã</th><th>Dòng</th><th>Tên</th><th>Trạng thái</th><th className="num">Claim đã duyệt</th><th></th></tr></thead>
          <tbody>{d.products.map((p) => (
            <tr key={p.id}><td className="mono">{p.sku}</td><td>{p.product_line}</td><td>{p.name}{p.source_ref && <div className="muted"><a href={p.source_ref} target="_blank" rel="noopener noreferrer">nguồn</a></div>}</td>
              <td>{p.status === "approved" ? <span className="chip ok">Đã duyệt</span> : <span className="chip">Nháp</span>}</td><td className="num">{p.approved_claims}</td>
              <td>{p.status !== "approved" && can(u.role, "knowledge.approve") && <form action={approveProductAction}><Hidden name="id" value={p.id} /><button className="small">Duyệt</button></form>}</td></tr>
          ))}</tbody></table></div>
        {can(u.role, "knowledge.upload") && (
          <details style={{ marginTop: 8 }}><summary>+ Thêm SKU</summary>
            <form action={addProductAction} className="stack">
              <input type="text" name="sku" placeholder="Mã SKU đúng như catalogue" required />
              <input type="text" name="product_line" placeholder="Dòng sản phẩm (KAVIX F120 / HOMESAFE / CTRL)" required />
              <input type="text" name="name" placeholder="Tên sản phẩm" required />
              <textarea name="specs" placeholder='Thông số chép NGUYÊN VĂN từ datasheet (JSON hoặc văn bản)' />
              <input type="text" name="source_ref" placeholder="Nguồn: tên file datasheet / số hiệu tài liệu" />
              <button className="primary">Thêm (trạng thái nháp)</button>
            </form>
          </details>
        )}
      </section>

      <section className="card">
        <h2>Claim registry</h2>
        {d.claims.length === 0 ? <Empty>Chưa có claim nào.</Empty> : (
          <ul className="list">{d.claims.map((cl) => (
            <li key={cl.id}>
              <div className="row between"><span className="item-title">{cl.code} · {CLAIM_TYPE[cl.claim_type]}</span><span className={`chip ${cl.status === "approved" ? "ok" : cl.status === "rejected" ? "bad" : "warn"}`}>{cl.status === "approved" ? "Đã duyệt" : cl.status === "rejected" ? "Từ chối" : "Chờ Kỹ thuật"}</span></div>
              <div>{cl.statement}</div>
              <div className="muted">SKU {cl.sku ?? "cấp thương hiệu"} · chứng cứ: {cl.evidence_ref}{cl.reviewer && ` · duyệt bởi ${cl.reviewer}`}{cl.valid_until && ` · hiệu lực đến ${cl.valid_until}`}</div>
              {cl.status === "pending" && cl.approval_id && <Link href={`/approvals/${cl.approval_id}`}>Mở yêu cầu duyệt →</Link>}
            </li>
          ))}</ul>
        )}
        {can(u.role, "claim.submit") && (
          <details style={{ marginTop: 8 }}><summary>+ Đề xuất claim mới</summary>
            <form action={submitClaimAction} className="stack">
              <select name="product_id" aria-label="SKU"><option value="">Cấp thương hiệu (không gắn SKU)</option>{d.products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}</select>
              <select name="claim_type" aria-label="Loại">{Object.entries(CLAIM_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <textarea name="statement" placeholder="Câu claim chính xác sẽ được phép dùng trong nội dung" required />
              <input type="text" name="standard_ref" placeholder="Tiêu chuẩn (nếu có), ví dụ IEC 60331-2:2018" />
              <input type="text" name="evidence_ref" placeholder="Chứng cứ: số biên bản thử nghiệm / chứng nhận / datasheet" required />
              <label className="muted" htmlFor="vu">Hiệu lực đến (nếu có)</label><input id="vu" type="date" name="valid_until" />
              <button className="primary">Gửi Kỹ thuật duyệt</button>
            </form>
          </details>
        )}
      </section>

      <section className="card">
        <h2>Tài liệu (catalogue, guideline, chính sách)</h2>
        <form className="row" style={{ marginBottom: 8 }}><input type="text" name="q" defaultValue={q} placeholder="Tìm toàn văn" style={{ flex: "1 1 200px" }} /><button className="small">Tìm</button></form>
        {d.docs.length === 0 ? <Empty>Chưa có tài liệu</Empty> : (
          <ul className="list">{d.docs.map((x) => (
            <li key={x.id}>
              <div className="row between"><span className="item-title">{x.title}</span><span className={`chip ${x.status === "approved" ? "ok" : x.status === "rejected" ? "bad" : "warn"}`}>{x.status}</span></div>
              <div className="muted">{x.doc_type}{x.sku ? ` · ${x.sku}` : ""} · {x.source_ref} · <When d={x.created_at} /></div>
              <div className="muted" dangerouslySetInnerHTML={{ __html: String(x.hl).replace(/<(?!\/?b>)[^>]*>/g, "") }} />
              {x.status === "pending" && can(u.role, "knowledge.approve") && (
                <div className="row" style={{ marginTop: 4 }}>
                  <form action={decideDocAction}><Hidden name="id" value={x.id} /><Hidden name="decision" value="approve" /><button className="small primary">Duyệt</button></form>
                  <details><summary className="muted">Từ chối…</summary><form action={decideDocAction}><Hidden name="id" value={x.id} /><Hidden name="decision" value="reject" /><button className="small danger">Xác nhận từ chối</button></form></details>
                </div>
              )}
            </li>
          ))}</ul>
        )}
        {can(u.role, "knowledge.upload") && (
          <details style={{ marginTop: 8 }}><summary>+ Tải tài liệu</summary>
            <form action={uploadDocAction} encType="multipart/form-data" className="stack">
              <select name="doc_type" aria-label="Loại">
                <optgroup label="Sản phẩm / kỹ thuật"><option value="catalogue">Catalogue</option><option value="datasheet">Datasheet</option><option value="faq">FAQ</option></optgroup>
                <optgroup label="Thương hiệu / chính sách"><option value="brand_guideline">Brand guideline KAVIX</option><option value="sales_policy">Chính sách bán hàng</option><option value="dealer_policy">Chính sách đại lý</option><option value="price_list">Bảng giá</option></optgroup>
                <optgroup label="Thị trường / khách hàng"><option value="market_note">Ghi chú thị trường</option><option value="competitor_note">Dữ liệu đối thủ (ghi nguồn)</option><option value="customer_profile">Hồ sơ khách hàng</option><option value="sales_note">Phản hồi bán hàng</option></optgroup>
                <optgroup label="Chiến dịch / quyết định"><option value="campaign_report">Lịch sử chiến dịch</option><option value="experiment">Kết quả thử nghiệm marketing</option><option value="decision">Quyết định đã duyệt</option></optgroup>
              </select>
              <input type="text" name="title" placeholder="Tên tài liệu" required />
              <input type="text" name="sku" placeholder="SKU (nếu tài liệu theo SKU)" />
              <input type="text" name="source_ref" placeholder="Nguồn / số hiệu / phiên bản" required />
              <input type="file" name="file" accept=".txt,.md,.csv,.html,.htm" />
              <textarea name="body_text" placeholder="Hoặc dán nội dung văn bản" />
              <div className="row"><label className="muted" htmlFor="ef">Hiệu lực từ</label><input id="ef" type="date" name="effective_from" style={{ flex: 1 }} /><label className="muted" htmlFor="et">đến</label><input id="et" type="date" name="effective_to" style={{ flex: 1 }} /></div>
              <button className="primary">Tải lên (chờ duyệt)</button>
            </form>
          </details>
        )}
      </section>
    </>
  );
}
