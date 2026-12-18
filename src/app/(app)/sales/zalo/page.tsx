/* Quản lý nick Zalo công việc của Sales: kết nối, xác minh, thu hồi, bàn giao, gián đoạn. Chỉ CEO/Quản trị. */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { PageHead, Empty, When, Flash, Hidden, BackLink } from "@/components/ui";
import { zaloProvider, zaloProviderStatus } from "@/v41/zalo/provider";
import { LINK_TTL_MIN, pollQrLink } from "@/v41/zalo/accounts";
import { AutoRefresh } from "@/components/AutoRefresh";
import { startZaloLink, checkZaloLinks, manualVerifyZalo, revokeZalo, handoverZalo } from "@/app/actions/zalo";

const QR_ST: Record<string, string> = { starting: "Đang tạo QR…", waiting_scan: "Chờ Sales quét QR", scanned: "Đã quét, chờ xác nhận trên điện thoại", connected: "Đã đăng nhập, đang xác minh số", unverifiable: "Không tra được số để xác minh" };
const ST: Record<string, string> = { pending: "Chờ quét QR", linked: "Đang kết nối", mismatch: "Quét nhầm nick", expired: "Hết hạn, chưa quét", disconnected: "Mất kết nối", revoked: "Đã thu hồi" };
const GAP: Record<string, string> = { open: "Đang gián đoạn", pending_reconcile: "Đã nối lại, chờ đối soát", reconciled: "Đã lấy bù xong", failed: "Lấy bù lỗi" };

export default async function ZaloAccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("integration.manage");
  const st = zaloProviderStatus();
  const p = await zaloProvider();
  const d = await db(u, async (c) => ({
    users: (await c.query("select id, full_name, role from kmc.users where status = 'active' and role in ('sales','ceo','admin') order by role <> 'sales', full_name")).rows,
    accounts: (await c.query(
      `select a.*, u.full_name from kmc.zalo_accounts a join kmc.users u on u.id = a.user_id
        order by (a.status in ('pending','linked','disconnected','mismatch')) desc, a.updated_at desc limit 50`)).rows,
    gaps: (await c.query(
      `select g.*, a.phone from kmc.zalo_gaps g join kmc.zalo_accounts a on a.id = g.account_id order by g.started_at desc limit 20`)).rows,
  }));
  // Cầu nối tự host: QR lấy trực tiếp từ cầu nối mỗi lần trang cập nhật (không lưu ảnh QR); kết quả quét được ghi ngay.
  const qrs: Record<string, { qr: string | null; state: string | null; error?: string }> = {};
  if (p?.qrLinkViaApi) {
    for (const a of d.accounts.filter((x) => x.status === "pending" && x.link_session_id)) {
      try {
        const r = await db(u, (c) => pollQrLink(c, { userId: u.userId, role: u.role, orgId: u.orgId }, a.id, p));
        if (r.status !== "pending") { a.status = r.status; a.link_state = r.state; } else qrs[a.id] = { qr: r.qr, state: r.state };
      } catch (e) { qrs[a.id] = { qr: null, state: a.link_state, error: (e as Error).message.slice(0, 160) }; }
    }
  }
  const pending = d.accounts.filter((a) => a.status === "pending");
  // Số cũ (thu hồi/hết hạn/từ chối) không xóa được (nhật ký, DB chặn xóa) → ẩn vào mục thu gọn.
  const LIVE = ["pending", "linked", "disconnected", "mismatch"];
  const cur = d.accounts.filter((a) => LIVE.includes(a.status));
  const past = d.accounts.filter((a) => !LIVE.includes(a.status));
  let free: { id: string; name: string | null; zaloUid: string }[] = [];
  let providerErr = "";
  if (p && !p.qrLinkViaApi && pending.length) {
    try {
      const bound = new Set(d.accounts.filter((a) => ["linked", "disconnected"].includes(a.status)).map((a) => a.provider_account_id));
      free = (await p.listAccounts()).filter((a) => !bound.has(a.id));
    } catch (e) { providerErr = (e as Error).message.slice(0, 200); }
  }
  return (
    <>
      <BackLink href="/sales">Bán hàng</BackLink>
      <PageHead title="Nick Zalo công việc của Sales" sub="Giai đoạn 1: KMC chỉ đồng bộ và phân tích. Sales trả lời khách trên Zalo điện thoại." />
      <Flash sp={sp} />
      {!st.configured ? (
        <div className="banner bad">Chưa cấu hình nhà cung cấp. Thiếu: {st.missing.join(", ")} (đặt trong biến môi trường của máy chủ, không nhập vào đây).</div>
      ) : <p className="muted">Nhà cung cấp: {st.name === "zachat" ? "ZaChat (không chính thức từ Zalo; có rủi ro khóa nick)"
          : st.name === "zalocrm" ? "Cầu nối Zalo tự host trên VPS Kavix (không chính thức từ Zalo; có rủi ro khóa nick; phiên Zalo được mã hóa trên cầu nối)" : st.name}. Webhook: <code>/api/webhooks/zalo</code></p>}
      <AutoRefresh active={Object.keys(qrs).length > 0} everyMs={4000} />

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Kết nối Zalo cho nhân viên</h2>
        <form action={startZaloLink} className="stack">
          <select name="user_id" aria-label="Nhân viên" required>{d.users.map((x) => <option key={x.id} value={x.id}>{x.full_name} ({x.role})</option>)}</select>
          <input name="phone" inputMode="tel" placeholder="Số điện thoại công ty cấp" required />
          <button className="primary" disabled={!st.configured}>Kết nối Zalo</button>
        </form>
        {p?.qrLinkViaApi ? (
          <p className="muted">Sau khi bấm: mã QR hiện ngay bên dưới, trong danh sách nick. Sales mở Zalo trên điện thoại công việc, vào Quét mã QR và quét mã này, rồi xác nhận đăng nhập.
            Mã tự đổi khoảng 100 giây một lần, tối đa {LINK_TTL_MIN} phút. Cầu nối và KMC đều dùng chính nick vừa quét tra lại số được cấp. Chỉ khi uid khớp, nick mới được gán cho Sales.
            Quét nhầm nick thì phiên đó bị hủy ngay, không lưu dữ liệu.</p>
        ) : (
          <p className="muted">Sau khi bấm: Sales mở ứng dụng ZaChat → thêm nick Zalo cá nhân → quét mã QR <b>hiện trong ZaChat</b> bằng Zalo trên điện thoại công việc và xác nhận
            (ZaChat không cấp mã QR qua API nên KMC không hiển thị QR). Trong {LINK_TTL_MIN} phút, KMC dùng chính nick vừa liên kết tra số được cấp; uid khớp mới gán cho Sales.</p>
        )}
        {pending.length > 0 && <form action={checkZaloLinks}><button className="small">Kiểm tra kết nối ngay</button></form>}
        {providerErr && <div className="banner bad">Nhà cung cấp lỗi: {providerErr}</div>}
      </section>

      <section className="card" style={{ marginBottom: 12 }}>
        <h2>Danh sách nick</h2>
        {cur.length === 0 ? <Empty>Chưa có nick nào đang dùng.</Empty> : <table className="table"><tbody>{cur.map((a) => (
          <tr key={a.id}>
            <td><b>{a.phone}</b> · {a.full_name}<div className="muted">{ST[a.status] ?? a.status}{a.display_name ? ` · nick "${a.display_name}"` : ""}
              {a.verify_method === "manual_admin" ? " · xác minh thủ công" : a.verify_method ? " · xác minh tự động (tra số)" : ""}
              {a.status === "pending" && a.link_expires_at && <> · hạn <When d={a.link_expires_at} /></>}
              {a.disconnect_reason && ` · ${a.disconnect_reason}`}{a.revoke_note && ` · ${a.revoke_note}`}</div>
              {qrs[a.id] && (
                <div style={{ marginTop: 8 }}>
                  <div><b>{QR_ST[qrs[a.id].state ?? ""] ?? qrs[a.id].state}</b></div>
                  {qrs[a.id].qr && <img src={qrs[a.id].qr!} alt={`Mã QR đăng nhập Zalo cho số ${a.phone}`} width={220} height={220} style={{ background: "#fff", padding: 8, borderRadius: 8 }} />}
                  {qrs[a.id].error && <div className="banner bad">Cầu nối lỗi: {qrs[a.id].error}</div>}
                </div>)}
              {a.status === "mismatch" && <div className="banner warn">Nick vừa quét không phải số {a.phone}. Không lưu dữ liệu nick này.{a.provider === "zalocrm" ? " Phiên nick đó đã bị hủy." : " Gỡ nick nhầm trong ZaChat."} Bấm Kết nối lại và quét bằng đúng nick.</div>}
              {a.status === "disconnected" && <div className="banner warn">Mất kết nối từ <When d={a.disconnected_at} />. {a.provider === "zalocrm" ? "Cầu nối tự kết nối lại sau 30 giây đến 5 phút. Nếu quá 10 phút vẫn mất: Thu hồi rồi Kết nối Zalo lại" : "Sales quét lại QR trong ZaChat"}; KMC sẽ lấy bù và đối soát.</div>}
            </td>
            <td>
              {a.status === "pending" && free.length > 0 && (
                <form action={manualVerifyZalo} className="stack"><Hidden name="id" value={a.id} />
                  <select name="provider_account_id" aria-label="Nick bên nhà cung cấp">{free.map((x) => <option key={x.id} value={x.id}>{x.name ?? x.id}</option>)}</select>
                  <button className="small ghost">Xác minh thủ công (đã đối chiếu trên điện thoại)</button></form>)}
              {["linked", "disconnected"].includes(a.status) && (<>
                <form action={handoverZalo} className="stack"><Hidden name="id" value={a.id} />
                  <select name="to_user" aria-label="Bàn giao cho">{d.users.filter((x) => x.id !== a.user_id).map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}</select>
                  <input name="note" placeholder="Lý do bàn giao" required /><button className="small ghost">Bàn giao</button></form>
              </>)}
              {["pending", "linked", "disconnected", "mismatch"].includes(a.status) && (
                <form action={revokeZalo} className="stack" style={{ marginTop: 6 }}><Hidden name="id" value={a.id} />
                  <input name="note" placeholder="Lý do thu hồi" required /><button className="small ghost">Thu hồi</button></form>)}
            </td>
          </tr>))}</tbody></table>}
        {past.length > 0 && (
          <details style={{ marginTop: 10 }}><summary className="muted">Số cũ đã thu hồi / hết hạn ({past.length}) — ẩn khỏi danh sách, giữ làm nhật ký</summary>
            <table className="table"><tbody>{past.map((a) => (
              <tr key={a.id}><td><b>{a.phone}</b> · {a.full_name}<div className="muted">{ST[a.status] ?? a.status}{a.display_name ? ` · nick "${a.display_name}"` : ""}{a.disconnect_reason && ` · ${a.disconnect_reason}`}{a.revoke_note && ` · ${a.revoke_note}`}</div></td></tr>))}
            </tbody></table></details>)}
      </section>

      <section className="card">
        <h2>Gián đoạn và lấy bù</h2>
        {d.gaps.length === 0 ? <Empty>Chưa có gián đoạn.</Empty> : <ul className="list">{d.gaps.map((g) => (
          <li key={g.id}>{g.phone}: <When d={g.started_at} /> → {g.ended_at ? <When d={g.ended_at} /> : "chưa nối lại"} · <b>{GAP[g.status]}</b>{g.detail?.kind === "initial_backfill" && <span className="muted"> (lấy lịch sử chat khi vừa kết nối, không phải gián đoạn)</span>}
            {g.detail?.stored != null && <span className="muted"> · lấy bù {g.detail.stored} tin mới / {g.detail.seen} tin đã quét</span>}
            {g.detail?.last_error && <span className="muted"> · lỗi: {g.detail.last_error}</span>}</li>))}</ul>}
        <p className="muted">Khoảng gián đoạn chưa đối soát xong không được dùng để kết luận Sales chậm phản hồi. <Link href="/sales">Về Bán hàng</Link></p>
      </section>
    </>
  );
}
