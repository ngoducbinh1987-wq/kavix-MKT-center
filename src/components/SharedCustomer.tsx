/* Khối "Data khách hàng chung" (migration 0035) cho trang lead và hồ sơ doanh nghiệp trong CRM. */
import { When } from "@/components/ui";
import type { SharedCustomer } from "@/core/customers";

export function SharedCustomerBox({ s }: { s: SharedCustomer | null }) {
  if (!s) return <p className="muted" style={{ marginTop: 8 }}>Chưa có trong data khách hàng chung (sẽ tự thêm khi có số di động).</p>;
  return (
    <div style={{ marginTop: 12 }}>
      <h3>Data khách hàng chung</h3>
      {s.bought_heizka && <div className="banner warn">Khách đã mua Heizka — chăm sóc như khách cũ, không đưa vào quảng cáo tìm khách mới.</div>}
      <dl className="kv">
        <dt>Mã KH</dt><dd>{s.ma_kh ?? "— (chỉ có trong danh sách đã mua Heizka)"}</dd>
        {s.quality_tier && <><dt>Hạng chất lượng</dt><dd><strong>{s.quality_tier}</strong>{s.quality_score != null && ` · ${s.quality_score} điểm`}{s.quality_reason && <div className="muted">{s.quality_reason}</div>}</dd></>}
        {s.potential && <><dt>Mức tiềm năng</dt><dd>{s.potential}</dd></>}
        {s.kavix_status && <><dt>Trạng thái Kavix</dt><dd>{s.kavix_status}</dd></>}
        {s.customer_group && <><dt>Nhóm</dt><dd>{s.customer_group}</dd></>}
        {(s.heizka_status || s.heizka_sale) && <><dt>Lịch sử Heizka</dt><dd>{[s.heizka_status, s.heizka_sale && `sale ${s.heizka_sale}`].filter(Boolean).join(" · ")}</dd></>}
        {s.origin_sources && <><dt>Nguồn data</dt><dd>{s.origin_sources}</dd></>}
        {s.note && <><dt>Ghi chú</dt><dd>{s.note}</dd></>}
        {s.update_source && <><dt>Cập nhật gần nhất</dt><dd>{s.update_source}{s.updated_by ? ` · ${s.updated_by}` : ""} {s.updated_at && <When d={s.updated_at} />}</dd></>}
      </dl>
    </div>
  );
}
