/* Chi tiết một giá đối thủ: báo giá gốc, số lượng, VAT, kỳ đồng, tỷ giá, phần thay đổi đồng/nhựa/nhiên liệu, hệ số, phép tính cuối, lịch sử. */
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { PageHead, BackLink } from "@/components/ui";
import { PricingTabs } from "@/components/PricingTabs";
import { fmtDateTime } from "@/lib/util";
import { pricingAccess } from "@/pricing/store";
import { COMPETITOR_NAME, STATUS_VI, PRICE_KIND_VI, fmtVndM, fmtPct, type Competitor, type Status, type Step, type PriceKind } from "@/pricing/f120";

const f2 = (v: unknown) => (v === null || v === undefined ? "N/A" : new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 4 }).format(Number(v)));

export default async function CmpDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const u = await requirePage();
  const acc = await db(u, (c) => pricingAccess(c, { userId: u.userId, orgId: u.orgId, role: u.role }));
  if (!acc.intel) redirect("/pricing/kavix?denied=pricing.intel");
  const d = await db(u, async (c) => {
    const r = (await c.query(`select p.*, to_char(p.week_start,'YYYY-MM-DD') week, to_char(p.calc_date,'YYYY-MM-DD') calc from kmc.price_comparisons p where p.id = $1`, [id])).rows[0];
    if (!r) return null;
    const doc = (await c.query(`select d.*, to_char(issued_on,'YYYY-MM-DD') issued, to_char(valid_until,'YYYY-MM-DD') valid, u.full_name confirmer from kmc.competitor_docs d
                                 left join kmc.users u on u.id = d.confirmed_by where d.id = $1`, [r.doc_id])).rows[0];
    const line = (await c.query("select * from kmc.competitor_quote_lines where id = $1", [r.line_id])).rows[0];
    const files = (await c.query("select id, file_name, size_bytes from kmc.competitor_doc_files where doc_id = $1", [r.doc_id])).rows;
    const hist = (await c.query(`select p.id, p.revision, p.is_current, p.status, p.market_low, p.market_high, p.kavix_price, p.created_at, p.created_by, r.trigger
                                  from kmc.price_comparisons p join kmc.price_comparison_runs r on r.id = p.run_id
                                 where p.week_start = $1 and p.kavix_sku = $2 and p.competitor = $3 and p.line_id = $4 order by p.revision desc`, [r.week_start, r.kavix_sku, r.competitor, r.line_id])).rows;
    return { r, doc, line, files, hist };
  });
  if (!d) notFound();
  const { r, doc, line } = d;
  const steps = (r.steps ?? []) as Step[];
  const used = (r.inputs?.used ?? {}) as Record<string, unknown>;
  return (
    <>
      <BackLink href={`/pricing/f120?week=${r.week}`}>So sánh F120</BackLink>
      <PageHead title={`${COMPETITOR_NAME[r.competitor as Competitor]} · ${r.kavix_sku}`} sub={`Tuần ${r.week} · tính ngày ${r.calc} · phiên bản công thức ${r.formula_version} · lần tính ${r.revision}`} />
      <PricingTabs active="f120" intel />
      <section className="card">
        <div className="row"><span className={`chip ${r.status === "ok" ? "ok" : r.status === "no_base" ? "bad" : "warn"}`}>{STATUS_VI[r.status as Status]}</span>
          {!r.is_current && <span className="chip">Bản cũ (đã có bản tính lại)</span>}</div>
        <dl className="kv" style={{ marginTop: 8 }}>
          <dt>Giá Kavix (BoD duyệt)</dt><dd>{r.kavix_price === null ? "Chưa có giá Kavix được duyệt" : `${fmtVndM(r.kavix_price)} đ/m`}</dd>
          <dt>Giá thị trường nội suy</dt><dd><b>{fmtVndM(r.market_low)}{r.market_high !== null && Number(r.market_high) !== Number(r.market_low) ? ` – ${fmtVndM(r.market_high)}` : ""} đ/m</b> <span className="muted">(chưa làm tròn: {f2(r.market_low)})</span></dd>
          <dt>Chênh lệch</dt><dd>{r.diff_vnd_low === null ? "Chưa tính chính thức" : `${Number(r.diff_vnd_low) > 0 ? "+" : ""}${fmtVndM(r.diff_vnd_low)} đ/m (${fmtPct(r.diff_pct_low)}) — dương = Kavix cao hơn`}</dd>
        </dl>
        {r.missing?.length > 0 && <div className="banner warn" style={{ marginTop: 8 }}><b>Thiếu:</b> {r.missing.join("; ")}</div>}
        {r.assumptions?.length > 0 && <div className="muted"><b>Giả định:</b> {r.assumptions.join("; ")}</div>}
      </section>

      <section className="card">
        <h2>Phép tính</h2>
        <div className="table-wrap"><table><tbody>{steps.map((s, i) => (
          <tr key={i}><td>{s.label}</td><td className="num">{f2(s.value)} {s.unit ?? ""}</td><td className="muted">{s.note ?? ""}</td></tr>
        ))}</tbody></table></div>
      </section>

      <section className="card">
        <h2>Báo giá gốc</h2>
        <dl className="kv">
          <dt>Chứng từ</dt><dd>{doc.title}{doc.doc_no ? ` · số ${doc.doc_no}` : ""} <Link href={`/pricing/f120/doc/${doc.id}`}>mở</Link></dd>
          <dt>Ngày phát hành / hết hiệu lực</dt><dd>{doc.issued} / {doc.valid ?? "không ghi"}</dd>
          <dt>Xác nhận</dt><dd>{doc.confirmer ?? "—"} · {fmtDateTime(doc.confirmed_at)}</dd>
          <dt>Dòng {line.line_no}</dt><dd>{line.spec_text}</dd>
          <dt>Loại giá</dt><dd>{PRICE_KIND_VI[line.price_kind as PriceKind]} · nguyên văn: {line.raw_price_text ?? f2(line.raw_price)}{line.raw_price_max ? ` – ${f2(line.raw_price_max)}` : ""} {line.currency ?? doc.currency}/{line.price_unit === "roll" ? `cuộn ${line.m_per_roll} m` : line.price_unit}</dd>
          <dt>Số lượng</dt><dd>{line.qty ? `${f2(line.qty)} ${line.qty_unit ?? ""}` : "không ghi"}</dd>
          <dt>VAT</dt><dd>{(line.vat_included ?? doc.vat_included) === null ? "chưa xác định" : (line.vat_included ?? doc.vat_included) ? `đã gồm ${f2(Number(line.vat_rate ?? doc.vat_rate) * 100)}%` : "chưa gồm"}{doc.vat_note ? ` · ${doc.vat_note}` : ""}</dd>
          <dt>Chịu lửa</dt><dd>{line.fire_rating ?? "không ghi"} · {line.fire_confirmed ? "có căn cứ F120" : "chưa xác nhận"}{line.fire_note ? ` · ${line.fire_note}` : ""}</dd>
          <dt>Giao hàng</dt><dd>{doc.delivery_terms ?? "—"}</dd>
          <dt>Điều khoản điều chỉnh</dt><dd>{doc.adjustment_clause ?? "—"} <span className="muted">(lưu nguyên văn, không tự diễn giải)</span></dd>
          <dt>Đồng tham chiếu</dt><dd>{doc.copper_series ?? "theo quy tắc hãng"} · {doc.copper_mode ?? "theo quy tắc hãng"}{doc.copper_note ? ` · ${doc.copper_note}` : ""}</dd>
          <dt>Tệp gốc</dt><dd>{d.files.length ? d.files.map((f) => <div key={f.id}><a href={`/api/pricing/files/${f.id}`}>{f.file_name}</a> <span className="muted">{Math.round(f.size_bytes / 1024)} KB</span></div>) : "không có"}</dd>
        </dl>
      </section>

      <details className="card"><summary><b>Bộ đầu vào đã dùng (tái hiện)</b></summary>
        <pre style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{JSON.stringify(used, null, 2)}</pre>
        <div className="muted">Mã băm đầu vào: {r.inputs_hash}</div>
      </details>

      <section className="card">
        <h2>Lịch sử tính tuần này</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>Lần</th><th>Lúc</th><th>Nguồn</th><th>Trạng thái</th><th className="num">Giá thị trường</th><th className="num">Kavix</th></tr></thead>
          <tbody>{d.hist.map((h) => (
            <tr key={h.id}><td><Link href={`/pricing/f120/r/${h.id}`}>{h.revision}</Link>{h.is_current ? " (hiện tại)" : ""}</td><td>{fmtDateTime(h.created_at)}</td>
              <td>{h.trigger === "schedule" ? "Lịch tuần" : h.trigger === "manual" ? "Chạy tay" : "Sửa dữ liệu"} · {h.created_by}</td>
              <td>{STATUS_VI[h.status as Status]}</td><td className="num">{fmtVndM(h.market_low)}</td><td className="num">{fmtVndM(h.kavix_price)}</td></tr>
          ))}</tbody>
        </table></div>
      </section>
    </>
  );
}
