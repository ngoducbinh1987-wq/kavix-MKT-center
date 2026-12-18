/* Màn hình chat Zalo nhân viên kiểu Zalo Web — CEO và Quản trị (D41-18, CEO duyệt 17/12 cho Quản trị). Cột 1: nick của từng nhân viên; cột 2: cuộc chat; cột 3: tin nhắn, ảnh, PDF.
   Chỉ đọc (Sales trả lời trên điện thoại). Trang tự cập nhật mỗi 5 giây. */
import Link from "next/link";
import { canViewAllZalo } from "@/v41/zalo/access";
import { redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { PageHead, Empty, BackLink } from "@/components/ui";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ZaloConvPanel } from "@/components/ZaloConvPanel";
import { ceoChatScreen } from "@/v41/zalo/ceo_chat";

const ST: Record<string, string> = { linked: "Đang kết nối", disconnected: "Mất kết nối", revoked: "Đã thu hồi", mismatch: "Quét nhầm", expired: "Hết hạn", pending: "Chờ quét" };
const VCHECK: Record<string, string> = { verified: "khớp đúng bản báo giá đã duyệt", mismatch: "KHÔNG khớp báo giá đã duyệt", name_only: "chỉ khớp tên tệp, nội dung khác" };
const tz = "Asia/Ho_Chi_Minh";
const hm = (d: Date | string) => new Date(d).toLocaleTimeString("vi-VN", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
const day = (d: Date | string) => new Date(d).toLocaleDateString("vi-VN", { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
const short = (d: Date | string) => {
  const x = new Date(d);
  return day(x) === day(new Date()) ? hm(x) : x.toLocaleDateString("vi-VN", { timeZone: tz, day: "2-digit", month: "2-digit" });
};
const preview = (body: string | null, type: string | null, dir: string | null) =>
  `${dir === "out" ? "Bạn: " : ""}${body?.trim() ? body.trim().slice(0, 60) : type === "photo" ? "[Hình ảnh]" : type === "file" ? "[Tệp]" : type ? `[${type}]` : ""}`;

const col: React.CSSProperties = { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: "var(--radius)", overflowY: "auto", minHeight: 0 };
const row = (on: boolean): React.CSSProperties => ({ display: "block", padding: "10px 12px", borderBottom: "1px solid var(--line)", textDecoration: "none", color: "inherit", background: on ? "var(--brand-soft)" : undefined });

export default async function ZaloChatScreen({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  if (!canViewAllZalo({ role: u.role })) redirect("/sales?denied=zalo.chat");
  const d = await db(u, (c) => ceoChatScreen(c, { userId: u.userId, role: u.role, orgId: u.orgId }, { accountId: sp.a, convId: sp.c, q: sp.q }));
  const href = (o: { a?: string | null; c?: string | null }) => {
    const p = new URLSearchParams();
    if (o.a) p.set("a", o.a);
    if (o.c) p.set("c", o.c);
    if (d.q) p.set("q", d.q);
    return `/sales/zalo/chat?${p}`;
  };
  const filesOf = (mid: string) => d.files.filter((f) => f.message_id === mid);
  let lastDay = "";
  return (
    <>
      <BackLink href="/sales">Bán hàng</BackLink>
      <PageHead title="Chat Zalo nhân viên" sub="Chỉ CEO xem được. Chỉ đọc: Sales trả lời khách trên Zalo điện thoại. Nhóm chat và cuộc chat Sales đánh dấu riêng tư không được lưu." />
      <AutoRefresh active everyMs={5000} quiet />
      {d.accounts.length === 0 ? <Empty>Chưa có nick Zalo nào được kết nối. <Link href="/sales/zalo">Kết nối nick</Link></Empty> : (
        <div style={{ display: "grid", gridTemplateColumns: "220px 300px minmax(0,1fr)", gap: 10, height: "calc(100vh - var(--nav-h) - 150px)", minHeight: 480 }}>
          <nav style={col} aria-label="Nhân viên">
            {d.accounts.map((a) => (
              <Link key={a.id} href={href({ a: a.id })} style={row(a.id === d.accountId)}>
                <div style={{ fontWeight: 600 }}>{a.full_name}</div>
                <div className="muted" style={{ fontSize: 13 }}>{a.phone} · <span className={a.status === "linked" ? "ok" : "bad"}>{ST[a.status] ?? a.status}</span></div>
                <div className="muted" style={{ fontSize: 12 }}>{a.convs} cuộc chat{a.waiting ? <> · <b className="bad">{a.waiting} chờ trả lời</b></> : null}</div>
              </Link>))}
          </nav>
          <section style={col} aria-label="Cuộc chat">
            <form style={{ padding: 8, borderBottom: "1px solid var(--line)", position: "sticky", top: 0, background: "var(--panel)" }}>
              {d.accountId && <input type="hidden" name="a" value={d.accountId} />}
              <input name="q" defaultValue={d.q} placeholder="Tìm theo tên khách" aria-label="Tìm theo tên khách" style={{ width: "100%" }} />
            </form>
            {d.convs.length === 0 ? <div style={{ padding: 12 }}><Empty>Nick này chưa có cuộc chat 1-1 nào được lưu.</Empty></div> : d.convs.map((cv) => (
              <Link key={cv.id} href={href({ a: d.accountId, c: cv.id })} style={row(cv.id === d.convId)}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                  <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cv.display_name ?? "Khách"}</b>
                  <span className="muted" style={{ fontSize: 12, flex: "none" }}>{cv.last_at ? short(cv.last_at) : ""}</span>
                </div>
                <div className="muted" style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{preview(cv.last_body, cv.last_type, cv.last_dir)}</div>
                <div style={{ fontSize: 12 }}>
                  {cv.waiting && <span className="bad">Chờ Sales trả lời · </span>}
                  {cv.work_scope === "excluded" && <span className="muted">Riêng tư, ngừng lưu · </span>}
                  {!cv.lead_id && <span className="muted">Chưa gắn cơ hội</span>}
                </div>
              </Link>))}
          </section>
          <section style={{ ...col, display: "flex", flexDirection: "column" }} aria-label="Tin nhắn">
            {!d.conv ? <div style={{ padding: 16 }}><Empty>Chọn một cuộc chat để xem.</Empty></div> : (
              <>
                <header style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                  <b>{d.conv.display_name ?? "Khách"}</b> <span className="muted">· Sales {d.conv.owner_name ?? "chưa rõ"} · Zalo {d.conv.zalo_phone}</span>
                  {d.conv.lead_id && <> · <Link href={`/crm/leads/${d.conv.lead_id}`}>Cơ hội: {d.conv.lead_name ?? "xem"}</Link></>}
                  <details style={{ marginTop: 6 }}><summary className="muted" style={{ cursor: "pointer" }}>Hồ sơ cơ hội từ cuộc chat</summary>
                    <ZaloConvPanel conv={d.conv} back={href({ a: d.accountId, c: d.convId })} canEdit={false} />
                  </details>
                </header>
                <div style={{ flex: 1, overflowY: "auto", padding: "10px 14px", background: "var(--bg)", display: "flex", flexDirection: "column-reverse" }}>
                  <div>
                    {d.msgs.length === 0 && <Empty>Chưa có tin nhắn.</Empty>}
                    {d.msgs.map((m) => {
                      const dd = day(m.platform_at as Date);
                      const sep = dd !== lastDay ? (lastDay = dd) : null;
                      const out = m.direction === "out";
                      return (
                        <div key={m.id as string} id={`m-${m.id}`}>
                          {sep && <div className="muted" style={{ textAlign: "center", fontSize: 12, margin: "10px 0" }}>{sep}</div>}
                          <div style={{ display: "flex", justifyContent: out ? "flex-end" : "flex-start", margin: "4px 0" }}>
                            <div style={{ maxWidth: "72%", padding: "8px 10px", borderRadius: 12, background: out ? "var(--info-soft)" : "var(--panel)", border: "1px solid var(--line)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                              {(m.body as string | null)?.trim() ? <div>{m.body as string}</div> : null}
                              {filesOf(m.id as string).map((f) => (
                                <div key={f.id as string} style={{ marginTop: 4 }}>
                                  {f.fetch_status === "stored" && f.kind === "image"
                                    ? <a href={`/api/sales/files/${f.id}`} target="_blank" rel="noreferrer"><img src={`/api/sales/files/${f.id}`} alt="Ảnh trong chat" style={{ maxWidth: 260, maxHeight: 260, borderRadius: 8, display: "block" }} /></a>
                                    : f.fetch_status === "stored"
                                      ? <a href={`/api/sales/files/${f.id}`} target="_blank" rel="noreferrer">📄 {(f.file_name as string) ?? "Tệp"}</a>
                                      : <span className="muted">[{f.kind === "image" ? "Ảnh" : "Tệp"} chưa tải được]</span>}
                                  {f.kind === "pdf" && f.version_check && f.version_check !== "none" ? <div style={{ fontSize: 12 }} className={f.version_check === "verified" ? "ok" : "bad"}>
                                    {f.quote_ref ? `Báo giá ${f.quote_ref}: ` : ""}{VCHECK[f.version_check as string] ?? (f.version_check as string)}</div> : null}
                                </div>))}
                              {!(m.body as string | null)?.trim() && filesOf(m.id as string).length === 0 && <span className="muted">[{(m.msg_type as string) ?? "tin"}]</span>}
                              <div className="muted" style={{ fontSize: 11, textAlign: "right", marginTop: 2 }}>{hm(m.platform_at as Date)}</div>
                            </div>
                          </div>
                        </div>);
                    })}
                  </div>
                </div>
                <footer className="muted" style={{ padding: "8px 14px", borderTop: "1px solid var(--line)", fontSize: 13 }}>Chỉ xem. Sales trả lời khách trên Zalo điện thoại.</footer>
              </>)}
          </section>
        </div>)}
    </>);
}
