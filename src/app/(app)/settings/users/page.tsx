import { requirePage, db } from "@/lib/session";
import { ROLE_LABEL, type Role } from "@/lib/rbac";
import { userStatusAction } from "@/app/actions/domain";
import { Flash, PageHead, BackLink, Hidden, When } from "@/components/ui";
import { CreateUser } from "./CreateUser";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function UsersPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("user.manage");
  const users = await db(u, async (c) => (await c.query("select * from kmc.users order by role, full_name")).rows);
  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/settings">Cài đặt</BackLink>
      <PageHead title="Người dùng & phân quyền" sub="CEO · Quản trị · Marketing · Sales · Kỹ thuật · Chỉ xem. Mọi quyền ghi kiểm tra ở máy chủ." />
      <CreateUser isCeo={u.role === "ceo"} />
      <section className="card">
        <div className="table-wrap"><table><thead><tr><th>Người dùng</th><th>Vai trò</th><th>Tỉnh phụ trách</th><th>Đăng nhập gần nhất</th><th>Trạng thái</th></tr></thead>
          <tbody>{users.map((x) => (
            <tr key={x.id}>
              <td>{x.full_name}<div className="muted">{x.email}</div></td>
              <td>{ROLE_LABEL[x.role as Role]}{x.is_sales_lead && " (trưởng)"}</td>
              <td>{x.role === "sales" ? (
                <form action={userStatusAction} className="row"><Hidden name="id" value={x.id} /><Hidden name="status" value={x.status} />
                  <input type="text" name="provinces" defaultValue={x.provinces.join(", ")} aria-label="Tỉnh phụ trách" style={{ minWidth: 140 }} /><button className="small">Lưu</button></form>
              ) : "—"}</td>
              <td>{x.last_login_at ? <When d={x.last_login_at} /> : "—"}</td>
              <td>{x.id !== u.userId && (
                <form action={userStatusAction}><Hidden name="id" value={x.id} /><Hidden name="status" value={x.status === "active" ? "disabled" : "active"} />
                  <button className={`small ${x.status === "active" ? "" : "primary"}`}>{x.status === "active" ? "Khóa" : "Mở khóa"}</button></form>
              )}{x.id === u.userId && <span className="muted">Bạn</span>}</td>
            </tr>
          ))}</tbody></table></div>
      </section>
    </>
  );
}
