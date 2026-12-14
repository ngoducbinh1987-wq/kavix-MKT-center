/* Trường chứng từ đối thủ (dùng chung form tạo + sửa). Ngày phát hành và ngày hết hiệu lực tách riêng; VAT không mặc định. */
type Doc = Record<string, unknown> | null | undefined;
const v = (d: Doc, k: string) => (d && d[k] !== null && d[k] !== undefined ? String(d[k]) : "");

export function DocFields({ d }: { d?: Doc }) {
  const vat = d ? (d.vat_included === true ? "yes" : d.vat_included === false ? "no" : "") : "";
  const rate = d && d.vat_rate !== null && d.vat_rate !== undefined ? String(Number(d.vat_rate) * 100) : "";
  const g = { display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" } as const;
  return (
    <>
      <div style={g}>
        <div className="field"><label htmlFor="df-comp">Hãng (Việt Hàn / SPL / Hotion)</label>
          <input id="df-comp" name="competitor" list="df-comp-list" required defaultValue={d ? ({ viet_han: "Việt Hàn", spl: "SPL", hotion: "Hotion" } as Record<string, string>)[v(d, "competitor")] : ""} placeholder="gõ SLP → SPL, Hottion → Hotion" />
          <datalist id="df-comp-list"><option value="Việt Hàn" /><option value="SPL" /><option value="Hotion" /></datalist></div>
        <div className="field"><label htmlFor="df-title">Tên chứng từ</label><input id="df-title" name="title" defaultValue={v(d, "title")} placeholder="vd Báo giá OEM F120 tháng 5/2026" /></div>
        <div className="field"><label htmlFor="df-no">Số chứng từ</label><input id="df-no" name="doc_no" defaultValue={v(d, "doc_no")} /></div>
        <div className="field"><label htmlFor="df-src">Dạng chứng từ</label>
          <select id="df-src" name="source_kind" defaultValue={v(d, "source_kind") || "pdf"}><option value="pdf">PDF</option><option value="image">Ảnh</option><option value="excel">Excel</option><option value="manual">Nhập tay (không có tệp)</option><option value="other">Khác</option></select></div>
        <div className="field"><label htmlFor="df-iss">Ngày PHÁT HÀNH báo giá</label><input id="df-iss" name="issued_on" type="date" required defaultValue={v(d, "issued")} /></div>
        <div className="field"><label htmlFor="df-val">Ngày HẾT hiệu lực (nếu có)</label><input id="df-val" name="valid_until" type="date" defaultValue={v(d, "valid")} /></div>
        <div className="field"><label htmlFor="df-cur">Đơn vị tiền</label>
          <select id="df-cur" name="currency" defaultValue={v(d, "currency") || "VND"}><option>VND</option><option>USD</option><option>CNY</option></select></div>
        <div className="field"><label htmlFor="df-vat">Giá trên chứng từ</label>
          <select id="df-vat" name="vat_included" defaultValue={vat}><option value="">Chưa xác định VAT</option><option value="yes">ĐÃ gồm VAT</option><option value="no">CHƯA gồm VAT</option></select></div>
        <div className="field"><label htmlFor="df-rate">Thuế suất VAT % (bắt buộc nếu đã gồm)</label><input id="df-rate" name="vat_rate_pct" inputMode="decimal" defaultValue={rate} placeholder="vd 8" /></div>
        <div className="field"><label htmlFor="df-vatn">Căn cứ VAT</label><input id="df-vatn" name="vat_note" defaultValue={v(d, "vat_note")} placeholder="vd CEO xác nhận VAT 8% ngày ..." /></div>
        <div className="field"><label htmlFor="df-del">Điều kiện giao hàng</label><input id="df-del" name="delivery_terms" defaultValue={v(d, "delivery_terms")} placeholder="vd xuất kho Hà Nội / EXW" /></div>
        <div className="field"><label htmlFor="df-pay">Điều kiện thanh toán</label><input id="df-pay" name="payment_terms" defaultValue={v(d, "payment_terms")} /></div>
      </div>
      <div className="field"><label htmlFor="df-adj">Điều khoản điều chỉnh giá (chép nguyên văn)</label><textarea id="df-adj" name="adjustment_clause" rows={2} defaultValue={v(d, "adjustment_clause")} /></div>
      <div style={g}>
        <div className="field"><label htmlFor="df-cus">Nguồn đồng tham chiếu (để trống = theo quy tắc hãng)</label>
          <select id="df-cus" name="copper_series" defaultValue={v(d, "copper_series")}><option value="">Theo quy tắc hãng</option><option value="copper_lme">LME (copper_lme)</option><option value="copper_smm">SMM (copper_smm)</option><option value="copper_vn">Giá đồng trong nước (copper_vn)</option></select></div>
        <div className="field"><label htmlFor="df-cum">Kỳ tham chiếu đồng</label>
          <select id="df-cum" name="copper_mode" defaultValue={v(d, "copper_mode")}><option value="">Theo quy tắc hãng</option><option value="prev_month_avg">Bình quân tháng trước</option><option value="spot">Giá tại ngày báo giá</option><option value="stated">Giá đồng ghi trên chứng từ</option></select></div>
        <div className="field"><label htmlFor="df-cub">Giá đồng ghi trên chứng từ (nếu có)</label><input id="df-cub" name="copper_base_value" inputMode="decimal" defaultValue={v(d, "copper_base_value")} /></div>
        <div className="field"><label htmlFor="df-cuu">Đơn vị giá đồng đó</label><input id="df-cuu" name="copper_base_unit" defaultValue={v(d, "copper_base_unit")} placeholder="USD/t, CNY/t, VND/kg" /></div>
      </div>
      <div className="field"><label htmlFor="df-cun">Ghi chú nguồn đồng / kỳ đã dùng</label><input id="df-cun" name="copper_note" defaultValue={v(d, "copper_note")} /></div>
      <div className="field"><label htmlFor="df-note">Ghi chú</label><input id="df-note" name="note" defaultValue={v(d, "note")} /></div>
    </>
  );
}
