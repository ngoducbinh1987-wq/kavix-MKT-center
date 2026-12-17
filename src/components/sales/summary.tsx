/* Sales Workspace — dải tóm tắt tác nghiệp + "Chi tiết chỉ số" (giữ đủ 17 chỉ số Tổng quan Sales cũ, bảng Zalo trưởng phòng,
   báo giá chờ duyệt không gắn hội thoại). Gọn trên màn hình chính, chi tiết mở khi cần. */
import Link from "next/link";
import { Hidden } from "@/components/ui";
import { fmtVnd, fmtDateTime } from "@/lib/util";
import type { SalesBoard } from "@/v41/dashboard";
import type { SalesKpis } from "@/v41/workspace";
import { approveSalesQuote } from "@/app/actions/sales";

/* eslint-disable @typescript-eslint/no-explicit-any -- hàng DB động (pg) */
type Row = Record<string, any>;
const na = (v: number | null, f: (n: number) => string = String) => (v === null ? "chưa xác định" : f(v));

export function SummaryStrip({ k, b, zalo, orphanQuotes, showCost, canPrice, waitingHref, zaloAdmin, zaloChat }: {
  k: SalesKpis; b: SalesBoard; zalo: { waiting: Row[]; overdue: Row[]; attention: Row[]; accounts: Row[] }; orphanQuotes: Row[]; showCost: boolean; canPrice: boolean; waitingHref: string; zaloAdmin: boolean; zaloChat: boolean;
}) {
  const tile = (label: string, v: string | number) => <div className="sw-tile"><span>{label}</span><b>{v}</b></div>;
  return (
    <section className="sw-sum" aria-label="Tóm tắt tác nghiệp">
      <div className="sw-sum-l">
        <Link href="/crm/leads" prefetch={false}><span>CRM:</span> <b>{k.crm_open}</b> cơ hội mở</Link>
        <Link href={waitingHref} scroll={false} prefetch={false}><span>Chờ trả lời</span> <b>{k.waiting}</b></Link>
        <span><span>Chờ Zalo</span> <b>{zalo.waiting.length}</b></span>
        <span><span>Báo giá chờ duyệt</span> <b>{k.quotes_pending}</b></span>
        <Link href="/crm/care" prefetch={false}><span>Việc chăm sóc mở</span> <b>{k.care_open}</b></Link>
        <span><span>Cơ hội cần can thiệp</span> <b>{zalo.attention.length}</b></span>
        {zalo.accounts.length > 0 && <Link href="/sales/zalo" className="sw-sum-alert" prefetch={false}>{zalo.accounts.length} nick Zalo mất kết nối</Link>}
      </div>
      <div className="sw-sum-r">
        {showCost && k.ai_cost_30d !== null && <span title="Chi phí soạn nháp Sales AI 30 ngày (chỉ CEO/quản trị thấy)"><span>Chi phí Sales AI 30 ngày</span> <b>{fmtVnd(k.ai_cost_30d)}</b></span>}
        <details className="sw-detail">
          <summary>Chi tiết chỉ số</summary>
          <div className="sw-detail-panel" role="dialog" aria-label="Chi tiết chỉ số Sales">
            <h3>Tổng quan Sales (toàn bộ, 30 ngày trừ khi ghi khác)</h3>
            <div className="sw-tiles">
              {tile("Khách mới (7 ngày)", b.khach_moi_7n)}{tile("Đang tư vấn", b.dang_tu_van)}{tile("Đã rõ nhu cầu", b.nhu_cau_xac_dinh)}{tile("Sắp lấy hàng", b.sap_lay_hang)}
              {tile("Cần chăm sóc", b.can_cham_soc)}{tile("Sales đang giữ (đã tiếp quản)", b.can_sales)}{tile("Cần Sales nhận (chưa ai nhận)", b.can_sales_nhan)}
              {tile("Heizka / cần xác minh giá", b.xu_ly_gia_rieng)}{tile("Báo giá chờ duyệt", b.bao_gia_cho_duyet)}{tile("Báo giá đã gửi", b.bao_gia_da_gui_30n)}
              {tile("Tỷ lệ chuyển đổi", na(b.ty_le_chuyen_doi, (x) => `${x}%`))}{tile("Doanh số (hội thoại 30 ngày)", na(b.doanh_so_30n, fmtVnd))}
              {showCost && <>{tile("Chi phí AI Sales", fmtVnd(b.chi_phi_ai_30n))}{tile("AI / hội thoại", na(b.chi_phi_moi_hoi_thoai, fmtVnd))}
                {tile("AI / lead đủ ĐK", na(b.chi_phi_moi_lead_du_dk, fmtVnd))}{tile("AI / cơ hội", na(b.chi_phi_moi_co_hoi, fmtVnd))}</>}
              {tile("Vi phạm bị chặn", b.vi_pham_30n)}{tile("CEO phải sửa nháp", na(b.ty_le_sua_cua_ceo, (x) => `${x}%`))}
            </div>
            {b.ly_do_mat.length > 0 && <p className="sw-muted">Lý do mất: {b.ly_do_mat.map((x) => `${x.ly_do} (${x.n})`).join(", ")}</p>}
            <p className="sw-muted">Cách đếm: KPI trên cùng tính theo hội thoại bạn được xem; CRM đếm theo hồ sơ khách (cơ hội), nên hai bên có thể khác số mà vẫn đúng.</p>

            <h3>Zalo — khách chờ trả lời ({zalo.waiting.length}){zaloChat && <> · <Link href="/sales/zalo/chat" prefetch={false} className="sw-h3-link">Màn hình chat Zalo nhân viên →</Link></>}{zaloAdmin && <> · <Link href="/sales/zalo" prefetch={false} className="sw-h3-link">Quản lý nick Zalo →</Link></>}</h3>
            {zalo.waiting.length === 0 ? <p className="sw-na">Không có.</p> : <ul className="sw-list">{zalo.waiting.map((w) => (
              <li key={w.conversation_id}><Link href={`/sales?c=${w.conversation_id}`} prefetch={false}>{w.display_name ?? "Khách"}</Link> · {w.owner_name ?? "chưa giao"} · khách nhắn {fmtDateTime(w.last_inbound_at)}
                {w.data_gap && <span className="sw-st amber">Kênh gián đoạn chưa đối soát — chưa kết luận Sales chậm</span>}</li>))}</ul>}
            <h3>Zalo — lịch hẹn / việc quá hạn ({zalo.overdue.length})</h3>
            {zalo.overdue.length === 0 ? <p className="sw-na">Không có.</p> : <ul className="sw-list">{zalo.overdue.map((o) => (
              <li key={o.id}><Link href={`/sales?c=${o.id}`} prefetch={false}>{o.display_name ?? "Khách"}</Link> · {o.owner_name ?? ""} · {o.next_action} · hạn {fmtDateTime(o.next_action_at)}</li>))}</ul>}
            <h3>Cơ hội cần can thiệp ({zalo.attention.length})</h3>
            {zalo.attention.length === 0 ? <p className="sw-na">Không có.</p> : <ul className="sw-list">{zalo.attention.map((o) => (
              <li key={o.id}><Link href={`/sales?c=${o.id}`} prefetch={false}>{o.display_name ?? "Khách"}</Link> · {o.owner_name ?? ""}{o.canh_bao_gia > 0 ? ` · ${o.canh_bao_gia} cảnh báo giá` : ""}{o.vuong_mac > 0 ? ` · ${o.vuong_mac} vướng mắc` : ""}</li>))}</ul>}
            {zalo.accounts.map((a) => <div key={a.id} className="sw-note warn">Nick {a.phone} ({a.full_name}): {a.status === "mismatch" ? "quét nhầm nick, chưa gán" : `mất kết nối từ ${fmtDateTime(a.disconnected_at)}`}</div>)}

            {orphanQuotes.length > 0 && <>
              <h3>Báo giá chờ duyệt chưa gắn hội thoại ({orphanQuotes.length})</h3>
              <ul className="sw-list">{orphanQuotes.map((q) => (
                <li key={q.id}><b>{q.quote_ref}</b> · {fmtVnd(q.amount_vnd)} · cần {q.required_role} duyệt
                  <div className="sw-muted">{(q.items as { sku: string; qty: number; unit_price: number }[]).map((x) => `${x.sku} × ${x.qty} @ ${fmtVnd(x.unit_price)}`).join("; ")}</div>
                  {canPrice && <form action={approveSalesQuote}><Hidden name="id" value={q.id} /><button className="small">Duyệt báo giá</button></form>}</li>))}</ul></>}
          </div>
        </details>
      </div>
    </section>
  );
}
