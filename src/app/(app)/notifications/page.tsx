import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { markNotificationsRead } from "@/app/actions/core";
import { PageHead, Empty, When } from "@/components/ui";

export default async function NotificationsPage() {
  const u = await requirePage();
  const rows = await db(u, async (c) => (await c.query("select * from kmc.notifications where user_id = $1 order by created_at desc limit 100", [u.userId])).rows);
  return (
    <>
      <PageHead title="Thông báo">
        {rows.some((r) => !r.read_at) && <form action={markNotificationsRead}><button className="small">Đánh dấu đã đọc</button></form>}
      </PageHead>
      <section className="card">
        {rows.length === 0 ? <Empty>Chưa có thông báo</Empty> : (
          <ul className="list">{rows.map((n) => (
            <li key={n.id} style={{ opacity: n.read_at ? 0.65 : 1 }}>
              {n.link?.startsWith("/") ? <Link href={n.link} className="item-title">{n.title}</Link> : <span className="item-title">{n.title}</span>}
              {!n.read_at && <span className="chip info" style={{ marginLeft: 6 }}>Mới</span>}
              {n.body && <div className="muted" style={{ wordBreak: "break-word", whiteSpace: "pre-line" }}>{n.body}</div>}
              <When d={n.created_at} />
            </li>
          ))}</ul>
        )}
      </section>
    </>
  );
}
