import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { SideNav, BottomNav } from "@/components/Nav";
import { ROLE_LABEL } from "@/lib/rbac";
import { logoutAction } from "@/app/actions/core";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const u = await requirePage();
  const { unread, pending, ks } = await db(u, async (c) => ({
    unread: (await c.query("select count(*)::int n from kmc.notifications where user_id = $1 and read_at is null", [u.userId])).rows[0].n as number,
    pending: (await c.query("select count(*)::int n from kmc.approvals where status = 'pending' and expires_at > now()")).rows[0].n as number,
    ks: (await c.query("select scope, reason from kmc.control_flags where active order by scope")).rows as { scope: string; reason: string }[],
  }));
  return (
    <>
      <header className="topbar">
        <Link href="/" className="brand" style={{ textDecoration: "none" }}>KAVIX <span>AI</span></Link>
        <span className="chip info" title="Môi trường">{(process.env.APP_ENV ?? "dev").toUpperCase()}</span>
        <div className="spacer" />
        <Link href="/notifications" className="bell" aria-label={`Thông báo (${unread} chưa đọc)`}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" /></svg>
          {unread > 0 && <b>{unread > 99 ? "99+" : unread}</b>}
        </Link>
        <span className="who" title={u.email}>{u.fullName} · {ROLE_LABEL[u.role]}</span>
        <form action={logoutAction}><button className="small ghost" type="submit">Thoát</button></form>
      </header>
      {ks.length > 0 && (
        <div className="banner bad" style={{ margin: 0, borderRadius: 0 }} role="alert">
          KILL SWITCH ĐANG BẬT: {ks.map((k) => `${k.scope}${k.reason ? ` (${k.reason})` : ""}`).join(", ")} — hệ thống không chạy việc mới / không ghi ra ngoài.
        </div>
      )}
      <div className="shell">
        <SideNav pending={pending} role={u.role} />
        <main className="content">{children}</main>
      </div>
      <BottomNav pending={pending} role={u.role} />
    </>
  );
}
