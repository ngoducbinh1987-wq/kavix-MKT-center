/* Hồ sơ cơ hội từ hội thoại (Zalo và kênh khác): nhu cầu cáp, khối lượng, hạn giao, vướng mắc, việc tiếp theo, người phụ trách, hạn xử lý.
   Mỗi kết luận dẫn về tin gốc (#m-<mã tin>). Thiếu → "Chưa đủ thông tin". */
import { When, Hidden } from "@/components/ui";
import { setZaloScope, setZaloLead } from "@/app/actions/zalo";
import type { Profile, Slot } from "@/v41/profile";
import type { Insights } from "@/v41/zalo/analysis";

const NA = <span className="muted">Chưa đủ thông tin</span>;
const FIELDS: [Slot, string][] = [["san_pham", "Nhu cầu cáp"], ["quy_cach", "Quy cách"], ["so_luong", "Khối lượng"], ["thoi_diem_lay_hang", "Hạn giao / lấy hàng"]];

export interface PanelConv {
  id: string; channel: string; work_scope?: string; profile: Profile; insights?: Insights | null; next_action: string | null; next_action_at: string | Date | null;
  owner_name?: string | null; zalo_phone?: string | null; zalo_status?: string | null;
}

/** insightsOnly: chỉ hiện vướng mắc/cảnh báo giá + thao tác (Sales Workspace đã có ô nhu cầu, việc tiếp theo, người phụ trách ở hồ sơ). */
export function ZaloConvPanel({ conv, back, canEdit, leads, currentLead, insightsOnly = false }: { conv: PanelConv; back: string; canEdit: boolean; leads?: { id: string; label: string; stage: string }[]; currentLead?: string | null; insightsOnly?: boolean }) {
  const p = conv.profile ?? {};
  const ins = conv.insights ?? {};
  const ref = (src?: string | null) => (src ? <a href={`#m-${src}`} className="muted"> (tin gốc)</a> : null);
  return (
    <div className="stack" style={{ marginBottom: 8 }}>
      {conv.channel === "zalo" && <p className="muted">Zalo {conv.zalo_phone ?? ""} · Sales: {conv.owner_name ?? "chưa rõ"}{conv.zalo_status && conv.zalo_status !== "linked" ? ` · nick: ${conv.zalo_status === "disconnected" ? "đang mất kết nối (dữ liệu có thể thiếu)" : conv.zalo_status}` : ""}</p>}
      <dl className="kv">
        {!insightsOnly && FIELDS.map(([k, label]) => (
          <div key={k} style={{ display: "contents" }}><dt>{label}</dt><dd>{p[k] ? <>{p[k]!.v}{p[k]!.s === "inferred" ? " (suy luận)" : ""}{ref(p[k]!.src)}</> : NA}</dd></div>))}
        <dt>Vướng mắc</dt><dd>{ins.vuong_mac?.length ? ins.vuong_mac.slice(-3).map((x, i) => <div key={i}>{x.text}{ref(x.src)}</div>) : NA}</dd>
        {ins.canh_bao_gia?.length ? (<><dt>Cảnh báo giá</dt><dd>{ins.canh_bao_gia.slice(-3).map((x, i) => <div key={i} className="bad">{x.text}{ref(x.src)}</div>)}</dd></>) : null}
        {!insightsOnly && <>
        <dt>Việc tiếp theo</dt><dd>{conv.next_action ?? NA}</dd>
        <dt>Hạn xử lý</dt><dd>{conv.next_action_at ? <When d={conv.next_action_at} /> : NA}</dd>
        <dt>Người phụ trách</dt><dd>{conv.owner_name ?? NA}</dd></>}
      </dl>
      {canEdit && conv.channel === "zalo" && leads && leads.length > 1 && (
        <form action={setZaloLead} style={{ display: "flex", gap: 6 }}>
          <Hidden name="c" value={conv.id} /><Hidden name="back" value={back} />
          <select name="lead_id" defaultValue={currentLead ?? ""} aria-label="Cơ hội">{leads.map((l) => <option key={l.id} value={l.id}>{l.label} · {l.stage}</option>)}</select>
          <button className="small ghost">Gắn đúng cơ hội</button>
        </form>)}
      {canEdit && conv.channel === "zalo" && (
        <form action={setZaloScope}>
          <Hidden name="c" value={conv.id} /><Hidden name="back" value={back} /><Hidden name="scope" value={conv.work_scope === "excluded" ? "work" : "excluded"} />
          <button className="small ghost">{conv.work_scope === "excluded" ? "Đưa lại vào phạm vi công việc" : "Không phải hội thoại công việc (ngừng lưu)"}</button>
        </form>)}
    </div>);
}
