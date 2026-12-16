/* KMC 4.1 — Khung chat với khách (dùng chung: trang lead và trang Bán hàng). CEO gõ = CEO duyệt = gửi ngay qua cổng gửi DB
   (vẫn chặn: cửa sổ 24 giờ Messenger, khách xin ngừng, kill switch, nội dung có giá phải gắn báo giá đã duyệt).
   Tin CEO gửi được lưu làm mẫu để Sales AI học giọng văn. */
import { When, Hidden } from "@/components/ui";
import { approveSalesMessage, rejectSalesMessage, sendHumanReply } from "@/app/actions/sales";

export interface ChatMsg { id: string; direction: string; author_kind: string; author_ref?: string | null; body: string; status: string; platform_at: string | Date; block_reason: string | null; original_body: string | null }
export interface ChatConv { id: string; channel: string; mode: string; opted_out: boolean; last_inbound_at: string | Date | null; display_name: string | null }
/** Tệp đính kèm (Zalo…): version_check = verified | name_only | mismatch | none. */
export interface ChatFile { id: string; message_id: string; kind: string; file_name: string | null; fetch_status: string; version_check: string; quote_ref: string | null }
const VCHECK: Record<string, string> = { verified: "Đúng bản báo giá đã duyệt", name_only: "Chưa xác minh phiên bản", mismatch: "KHÁC bản báo giá đã duyệt" };
const FETCH: Record<string, string> = { pending: "đang tải", too_large: "quá 10 MB, không lưu", failed: "không tải được", no_source: "nhà cung cấp không gửi tệp" };

const WHO: Record<string, string> = { customer: "Khách", sales_ai: "Bản nháp AI", human: "Kavix", system: "Báo giá" };
const WHO_ZALO: Record<string, string> = { ...WHO, human: "Sales (Zalo điện thoại)" };
const ST: Record<string, string> = { sent: "đã gửi", pending_approval: "chờ duyệt", approved: "đã duyệt, chưa gửi", queued: "đang gửi", rejected: "đã bỏ",
  superseded: "đã thay", blocked: "bị chặn", failed: "gửi lỗi", received: "" };

export function SalesChat({ conv, msgs, back, canSend: canSendIn, files = [] }: { conv: ChatConv; msgs: ChatMsg[]; back?: string; canSend: boolean; files?: ChatFile[] }) {
  // Zalo cá nhân giai đoạn 1: chỉ đồng bộ, Sales trả lời trên điện thoại (DB cũng chặn gửi).
  const canSend = canSendIn && conv.channel !== "zalo";
  const shown = msgs.filter((m) => m.direction === "in" || m.status === "sent" || m.author_kind === "human" || ["pending_approval", "approved", "queued", "blocked", "failed"].includes(m.status));
  const draft = [...msgs].reverse().find((m) => m.author_kind === "sales_ai" && m.status === "pending_approval");
  const in24 = conv.channel !== "messenger" || (conv.last_inbound_at != null && Date.now() - new Date(conv.last_inbound_at).getTime() < 24 * 3600_000);
  const bubble = (m: ChatMsg) => {
    const out = m.direction === "out";
    return (
      <div key={m.id} id={`m-${m.id}`} style={{ display: "flex", justifyContent: out ? "flex-end" : "flex-start", margin: "6px 0" }}>
        <div style={{ maxWidth: "78%", padding: "8px 12px", borderRadius: 14, background: out ? (m.status === "sent" ? "#0b7d3e" : "#e8efe9") : "#f0f0f0",
          color: out && m.status === "sent" ? "#fff" : "inherit", border: m.author_kind === "sales_ai" ? "1px dashed #0b7d3e" : "none" }}>
          <div style={{ whiteSpace: "pre-line" }}>{m.body}</div>
          {files.filter((f) => f.message_id === m.id).map((f) => (
            <div key={f.id} style={{ fontSize: 12, marginTop: 4 }}>
              {f.fetch_status === "stored" ? <a href={`/api/sales/files/${f.id}`} target="_blank" rel="noopener" style={{ color: "inherit", textDecoration: "underline" }}>{f.kind === "image" ? "Xem ảnh" : `Mở ${f.file_name ?? "tệp"}`}</a> : <span>{f.file_name ?? f.kind}: {FETCH[f.fetch_status] ?? f.fetch_status}</span>}
              {f.kind === "pdf" && f.version_check !== "none" && <b> · {VCHECK[f.version_check]}{f.quote_ref ? ` (${f.quote_ref})` : ""}</b>}
            </div>))}
          <div style={{ fontSize: 11, opacity: 0.75, marginTop: 2 }}>
            {m.author_ref?.startsWith("meta:") ? "Meta (tự động)" : (conv.channel === "zalo" ? WHO_ZALO : WHO)[m.author_kind] ?? m.author_kind}{ST[m.status] ? ` · ${ST[m.status]}` : ""} · <When d={m.platform_at} />
          </div>
          {m.block_reason && m.status !== "sent" && <div style={{ fontSize: 12, marginTop: 2 }}>{m.block_reason}</div>}
        </div>
      </div>);
  };
  return (
    <div id="chat">
      <div style={{ maxHeight: 460, overflowY: "auto", padding: 4, border: "1px solid #eee", borderRadius: 10 }}>
        {shown.length === 0 ? <p className="muted">Chưa có tin nhắn.</p> : shown.filter((m) => m.id !== draft?.id).map(bubble)}
      </div>
      {conv.opted_out && <div className="banner bad">Khách đã xin ngừng liên hệ — hệ thống chặn mọi tin gửi đi.</div>}
      {conv.channel === "zalo" && <p className="muted">Zalo cá nhân: KMC chỉ ghi nhận. Sales trả lời khách trên Zalo điện thoại.</p>}
      {!conv.opted_out && !in24 && <p className="muted">Quá 24 giờ từ tin cuối của khách: Messenger không cho trang nhắn tiếp. Gọi điện/Zalo cho khách.</p>}
      {canSend && !conv.opted_out && draft && (
        <form action={approveSalesMessage} className="stack" style={{ marginTop: 8 }}>
          <Hidden name="id" value={draft.id} /><Hidden name="c" value={conv.id} />{back && <Hidden name="back" value={back} />}
          <label className="muted">Bản nháp AI gợi ý (sửa thoải mái rồi gửi; bản anh sửa được lưu để AI học)</label>
          <textarea name="body" rows={3} defaultValue={draft.body} style={{ width: "100%" }} />
          <div style={{ display: "flex", gap: 6 }}>
            <button className="small primary">Gửi bản này</button>
            <button className="small ghost" formAction={rejectSalesMessage} name="note" value="CEO tự trả lời trên khung chat">Bỏ bản nháp</button>
          </div>
        </form>)}
      {canSend && !conv.opted_out && (
        <form action={sendHumanReply} className="stack" style={{ marginTop: 8 }}>
          <Hidden name="c" value={conv.id} />{back && <Hidden name="back" value={back} />}
          <textarea name="body" rows={3} style={{ width: "100%" }} placeholder="Nhắn cho khách…" required />
          <button className="small primary">Gửi</button>
        </form>)}
    </div>);
}
