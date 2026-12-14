/* Xem trước và xác nhận chứng từ đối thủ: thông tin chứng từ, tệp gốc, từng dòng hàng (quy cách, F120, loại giá, đơn vị, VAT, định mức). */
import { notFound, redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { PageHead, Flash, Hidden, BackLink, Empty } from "@/components/ui";
import { PricingTabs } from "@/components/PricingTabs";
import { fmtDateTime } from "@/lib/util";
import { pricingAccess, f120Scope } from "@/pricing/store";
import { COMPETITOR_NAME, PRICE_KIND_VI, fireClass, type Competitor, type PriceKind, type SkuSpec } from "@/pricing/f120";
import { editCompetitorDoc, saveCompetitorLine, pasteCompetitorLines, confirmCompetitorDoc, voidCompetitorDoc } from "@/app/actions/pricing";
import { DocFields } from "../../doc-fields";

type Row = Record<string, unknown>;
const v = (d: Row | null, k: string) => (d && d[k] !== null && d[k] !== undefined ? String(d[k]) : "");
const g = { display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" } as const;
const KIND_HINT: Record<Competitor, PriceKind> = { viet_han: "oem", spl: "sale", hotion: "exw" };

function LineFields({ l, scope, comp }: { l: Row | null; scope: SkuSpec[]; comp: Competitor }) {
  const mats = ((l?.materials as { material: string; kg_per_m: number | null; series?: string | null }[]) ?? []);
  const kg = (m: string) => { const x = mats.find((y) => y.material === m); return x?.kg_per_m === null || x?.kg_per_m === undefined ? "" : String(x.kg_per_m); };
  const other = mats.find((m) => !["copper", "xlpo", "silicone", "lszh", "pvc", "pe"].includes(m.material));
  const yn = (b: unknown) => (b === true ? "yes" : b === false ? "no" : "");
  const p = l ? String(l.id).slice(0, 8) : "new";
  return (
    <>
      <div className="field"><label htmlFor={`sp-${p}`}>Quy cách nguyên văn trên chứng từ</label><input id={`sp-${p}`} name="spec_text" required defaultValue={v(l, "spec_text")} /></div>
      <div style={g}>
        <div className="field"><label htmlFor={`sku-${p}`}>Ghép SKU Kavix</label>
          <select id={`sku-${p}`} name="kavix_sku" defaultValue={v(l, "kavix_sku")}><option value="">Chưa ghép</option>{scope.map((s) => <option key={s.sku} value={s.sku}>{s.sku} — {s.label}</option>)}</select></div>
        <div className="field"><label htmlFor={`co-${p}`}>Số lõi</label><input id={`co-${p}`} name="cores" inputMode="numeric" defaultValue={v(l, "cores")} /></div>
        <div className="field"><label htmlFor={`se-${p}`}>Tiết diện mm²</label><input id={`se-${p}`} name="section_mm2" inputMode="decimal" defaultValue={v(l, "section_mm2")} /></div>
        <div className="field"><label htmlFor={`sh-${p}`}>Chống nhiễu</label>
          <select id={`sh-${p}`} name="shielded" defaultValue={yn(l?.shielded)}><option value="">Chưa xác định</option><option value="yes">Có</option><option value="no">Không</option></select></div>
        <div className="field"><label htmlFor={`fr-${p}`}>Cấp chịu lửa (nguyên văn)</label><input id={`fr-${p}`} name="fire_rating" defaultValue={v(l, "fire_rating")} placeholder="F120 / 120PH / 30PH" /></div>
        <div className="field"><label className="row" style={{ gap: 6 }}><input type="checkbox" name="fire_confirmed" defaultChecked={l?.fire_confirmed === true} />Có căn cứ F120 cho dòng này</label>
          <input name="fire_note" aria-label="Căn cứ F120" defaultValue={v(l, "fire_note")} placeholder="căn cứ: chứng nhận, catalogue..." /></div>
        <div className="field"><label htmlFor={`pk-${p}`}>Loại giá</label>
          <select id={`pk-${p}`} name="price_kind" defaultValue={v(l, "price_kind") || KIND_HINT[comp]}>{(Object.keys(PRICE_KIND_VI) as PriceKind[]).map((k) => <option key={k} value={k}>{PRICE_KIND_VI[k]}</option>)}</select></div>
        <div className="field"><label htmlFor={`rp-${p}`}>Giá ghi trên chứng từ</label><input id={`rp-${p}`} name="raw_price" required inputMode="decimal" defaultValue={v(l, "raw_price")} /></div>
        <div className="field"><label htmlFor={`rx-${p}`}>Đầu trên (nếu là khoảng)</label><input id={`rx-${p}`} name="raw_price_max" inputMode="decimal" defaultValue={v(l, "raw_price_max")} /></div>
        <div className="field"><label htmlFor={`rt-${p}`}>Giá nguyên văn (chữ)</label><input id={`rt-${p}`} name="raw_price_text" defaultValue={v(l, "raw_price_text")} /></div>
        <div className="field"><label htmlFor={`cu-${p}`}>Tiền tệ dòng</label>
          <select id={`cu-${p}`} name="currency" defaultValue={v(l, "currency")}><option value="">Theo chứng từ</option><option>VND</option><option>USD</option><option>CNY</option></select></div>
        <div className="field"><label htmlFor={`pu-${p}`}>Đơn vị giá</label>
          <select id={`pu-${p}`} name="price_unit" defaultValue={v(l, "price_unit") || "m"}><option value="m">/ mét</option><option value="roll">/ cuộn</option><option value="km">/ km</option></select></div>
        <div className="field"><label htmlFor={`mr-${p}`}>Số mét/cuộn</label><input id={`mr-${p}`} name="m_per_roll" inputMode="decimal" defaultValue={v(l, "m_per_roll")} /></div>
        <div className="field"><label htmlFor={`q-${p}`}>Số lượng đặt</label><input id={`q-${p}`} name="qty" inputMode="decimal" defaultValue={v(l, "qty")} /></div>
        <div className="field"><label htmlFor={`qu-${p}`}>Đơn vị SL</label><input id={`qu-${p}`} name="qty_unit" defaultValue={v(l, "qty_unit")} placeholder="m / cuộn" /></div>
        <div className="field"><label htmlFor={`vi-${p}`}>VAT của dòng</label>
          <select id={`vi-${p}`} name="vat_included" defaultValue={yn(l?.vat_included)}><option value="">Theo chứng từ</option><option value="yes">Đã gồm</option><option value="no">Chưa gồm</option></select></div>
        <div className="field"><label htmlFor={`vr-${p}`}>Thuế suất % của dòng</label><input id={`vr-${p}`} name="vat_rate_pct" inputMode="decimal" defaultValue={l?.vat_rate !== null && l?.vat_rate !== undefined ? String(Number(l.vat_rate) * 100) : ""} /></div>
        <div className="field"><label htmlFor={`fx-${p}`}>Tỷ giá chốt trên chứng từ</label><input id={`fx-${p}`} name="fx_rate" inputMode="decimal" defaultValue={v(l, "fx_rate")} placeholder="để trống = chỉ số tỷ giá" /></div>
      </div>
      <fieldset style={{ border: "1px dashed #cfd6d1", borderRadius: 8, padding: 8 }}><legend className="muted">Định mức vật liệu kg/m theo cấu tạo mã</legend>
        <div style={g}>
          {["copper", "xlpo", "silicone", "lszh", "pvc", "pe"].map((m) => (
            <div key={m} className="field"><label htmlFor={`kg-${m}-${p}`}>{m === "copper" ? "Đồng" : m.toUpperCase()}</label><input id={`kg-${m}-${p}`} name={`kg_${m}`} inputMode="decimal" defaultValue={kg(m)} /></div>
          ))}
          <div className="field"><label htmlFor={`ko-${p}`}>Vật liệu khác (mã)</label><input id={`ko-${p}`} name="kg_other_material" defaultValue={other?.material ?? ""} placeholder="vd mica" /></div>
          <div className="field"><label htmlFor={`kv-${p}`}>kg/m</label><input id={`kv-${p}`} name="kg_other" inputMode="decimal" defaultValue={other?.kg_per_m ?? ""} /></div>
          <div className="field"><label htmlFor={`ks-${p}`}>Chuỗi giá</label><input id={`ks-${p}`} name="kg_other_series" defaultValue={other?.series ?? ""} placeholder="resin_mica" /></div>
          <div className="field"><label htmlFor={`ns-${p}`}>Nguồn định mức</label><input id={`ns-${p}`} name="norm_source" defaultValue={String((mats[0] as { source?: string } | undefined)?.source ?? "")} /></div>
        </div>
      </fieldset>
      <div style={g}>
        <div className="field"><label htmlFor={`fu-${p}`}>Cước nhiên liệu gốc VNĐ/m (chỉ khi có căn cứ)</label><input id={`fu-${p}`} name="fuel_cost_per_m" inputMode="decimal" defaultValue={v(l, "fuel_cost_per_m")} /></div>
        <div className="field"><label htmlFor={`fn-${p}`}>Căn cứ cước nhiên liệu</label><input id={`fn-${p}`} name="fuel_note" defaultValue={v(l, "fuel_note")} /></div>
        <div className="field"><label htmlFor={`no-${p}`}>Ghi chú dòng</label><input id={`no-${p}`} name="note" defaultValue={v(l, "note")} /></div>
      </div>
    </>
  );
}

export default async function DocPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const u = await requirePage();
  const acc = await db(u, (c) => pricingAccess(c, { userId: u.userId, orgId: u.orgId, role: u.role }));
  if (!acc.intel) redirect("/pricing/kavix?denied=pricing.intel");
  const d = await db(u, async (c) => {
    const doc = (await c.query(`select d.*, to_char(issued_on,'YYYY-MM-DD') issued, to_char(valid_until,'YYYY-MM-DD') valid, u.full_name confirmer
                                  from kmc.competitor_docs d left join kmc.users u on u.id = d.confirmed_by where d.id = $1`, [id])).rows[0];
    if (!doc) return null;
    return {
      doc, scope: await f120Scope(c),
      lines: (await c.query("select * from kmc.competitor_quote_lines where doc_id = $1 order by line_no", [id])).rows,
      files: (await c.query("select id, file_name, size_bytes, created_at from kmc.competitor_doc_files where doc_id = $1 order by created_at", [id])).rows,
    };
  });
  if (!d) notFound();
  const { doc } = d;
  const comp = doc.competitor as Competitor;
  const st = doc.status as string;
  return (
    <>
      <BackLink href="/pricing/f120/import">Báo giá đối thủ</BackLink>
      <PageHead title={`${COMPETITOR_NAME[comp]} · ${doc.title}`} sub={`Phát hành ${doc.issued}${doc.valid ? ` · hết hiệu lực ${doc.valid}` : ""} · ${st === "confirmed" ? `đã xác nhận bởi ${doc.confirmer} lúc ${fmtDateTime(doc.confirmed_at)}` : st === "void" ? "ĐÃ HỦY" : "NHÁP — chưa dùng để so sánh"}`} />
      <PricingTabs active="import" intel />
      <Flash sp={sp} />
      {st === "confirmed" && <div className="banner warn">Chứng từ đã xác nhận. Sửa dòng hàng vẫn được (có nhật ký cũ → mới); bấm &quot;Tính lại&quot; ở trang So sánh để tạo bản tính mới.</div>}

      <section className="card">
        <h2>Tệp gốc</h2>
        {!d.files.length ? <Empty>Chưa có tệp gốc.</Empty> : <ul className="list">{d.files.map((f) => <li key={f.id}><a href={`/api/pricing/files/${f.id}`} target="_blank" rel="noreferrer">{f.file_name}</a> <span className="muted">{Math.round(f.size_bytes / 1024)} KB · {fmtDateTime(f.created_at)}</span></li>)}</ul>}
        <p className="muted">Mở tệp gốc bên cạnh và đối chiếu từng trường. Đọc kỹ: ngày phát hành ≠ ngày hết hiệu lực; giá niêm yết ≠ giá bán; USD/cuộn ≠ USD/m.</p>
      </section>

      <details className="card" open={st === "draft"}>
        <summary><b>Thông tin chứng từ</b></summary>
        <form action={editCompetitorDoc} className="stack" style={{ marginTop: 10 }} encType="multipart/form-data">
          <Hidden name="id" value={doc.id} />
          <DocFields d={doc} />
          <div className="field"><label htmlFor="file">Thêm tệp gốc</label><input id="file" name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.xls,.xlsx,.csv" /></div>
          {st !== "void" && <button className="primary">Lưu thông tin chứng từ</button>}
        </form>
      </details>

      <section className="card">
        <h2>Dòng hàng ({d.lines.length})</h2>
        {d.lines.map((l) => {
          const fc = fireClass(l.fire_rating);
          const flags = [!l.kavix_sku && "chưa ghép SKU", (l.cores === null || l.section_mm2 === null || l.shielded === null) && "thiếu quy cách", fc === "other" && "không phải F120 (không dùng)",
            fc !== "f120" && comp !== "spl" && !l.fire_confirmed && "chờ xác nhận F120", comp === "spl" && fc !== "f120" && "SPL cần dòng 120PH",
            !(l.materials as unknown[]).length && "chưa có định mức"].filter(Boolean);
          return (
            <details key={l.id} className="card tight">
              <summary>Dòng {l.line_no}: {l.spec_text} — {PRICE_KIND_VI[l.price_kind as PriceKind]} {String(l.raw_price_text ?? l.raw_price)} {l.currency ?? doc.currency}/{l.price_unit === "roll" ? `cuộn ${l.m_per_roll} m` : l.price_unit}
                {l.kavix_sku && <span className="chip info" style={{ marginLeft: 6 }}>{l.kavix_sku}</span>}
                {flags.map((f) => <span key={String(f)} className="chip warn" style={{ marginLeft: 4 }}>{f}</span>)}</summary>
              <form action={saveCompetitorLine} className="stack" style={{ marginTop: 8 }}>
                <Hidden name="doc_id" value={doc.id} /><Hidden name="line_id" value={l.id} />
                <LineFields l={l} scope={d.scope} comp={comp} />
                {st !== "void" && <button className="small primary">Lưu dòng {l.line_no}</button>}
              </form>
            </details>
          );
        })}
        {st !== "void" && (
          <>
            <details className="card tight" open={!d.lines.length}>
              <summary><b>Thêm một dòng</b></summary>
              <form action={saveCompetitorLine} className="stack" style={{ marginTop: 8 }}>
                <Hidden name="doc_id" value={doc.id} />
                <LineFields l={null} scope={d.scope} comp={comp} />
                <button className="small primary">Thêm dòng</button>
              </form>
            </details>
            <details className="card tight">
              <summary><b>Dán nhiều dòng từ Excel</b></summary>
              <form action={pasteCompetitorLines} className="stack" style={{ marginTop: 8 }}>
                <Hidden name="doc_id" value={doc.id} />
                <div className="field"><label htmlFor="rows">Mỗi dòng: quy cách [TAB] đơn giá [TAB] số lượng (copy thẳng từ Excel)</label><textarea id="rows" name="rows" rows={6} /></div>
                <div style={g}>
                  <div className="field"><label htmlFor="pk">Loại giá của cột</label><select id="pk" name="price_kind" defaultValue={KIND_HINT[comp]}>{(Object.keys(PRICE_KIND_VI) as PriceKind[]).map((k) => <option key={k} value={k}>{PRICE_KIND_VI[k]}</option>)}</select></div>
                  <div className="field"><label htmlFor="pu">Đơn vị giá</label><select id="pu" name="price_unit" defaultValue="m"><option value="m">/ mét</option><option value="roll">/ cuộn</option><option value="km">/ km</option></select></div>
                  <div className="field"><label htmlFor="mpr">Số mét/cuộn</label><input id="mpr" name="m_per_roll" inputMode="decimal" /></div>
                </div>
                <button className="small">Tạo dòng nháp để xem trước</button>
              </form>
            </details>
          </>
        )}
      </section>

      {st === "draft" && (
        <section className="card row">
          <form action={confirmCompetitorDoc}><Hidden name="id" value={doc.id} /><button className="primary">Xác nhận chứng từ và tính ngay</button></form>
          <span className="muted">Xác nhận = anh/chị đã đối chiếu các trường với tệp gốc. Dòng chưa ghép SKU hoặc không phải F120 sẽ không được dùng.</span>
        </section>
      )}
      {st !== "void" && (
        <form action={voidCompetitorDoc} className="card row"><Hidden name="id" value={doc.id} /><input name="note" placeholder="Lý do hủy" aria-label="Lý do hủy" required /><button className="small danger">Hủy chứng từ</button></form>
      )}
    </>
  );
}
