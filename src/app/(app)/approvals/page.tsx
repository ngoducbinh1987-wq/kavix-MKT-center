import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can, type Permission } from "@/lib/rbac";
import { Flash, PageHead, Empty, Chip, APPROVAL_STATUS, ACTION_LABEL, When } from "@/components/ui";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function ApprovalsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("approval.read");
  const all = sp.all === "1";
  const rows = await db(u, async (c) => (await c.query(
    `select a.*, u.full_name requester, v.full_name approver from kmc.approvals a left join kmc.users u on u.id = a.requested_by_user left join kmc.users v on v.id = a.approver_id
     where ($1 or (a.status = 'pending' and a.expires_at > now())) order by a.created_at desc limit 100`, [all])).rows);
  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Hộp phê duyệt" sub="Duyệt chính xác một phiên bản (hash). Sửa nội dung sau khi duyệt → phải duyệt lại.">
        <Link className="btn small" href={all ? "/approvals" : "/approvals?all=1"}>{all ? "Chỉ chờ duyệt" : "Xem tất cả"}</Link>
      </PageHead>
      <section className="card">
        {rows.length === 0 ? <Empty>Không có yêu cầu chờ duyệt</Empty> : (
          <ul className="list">{rows.map((a) => (
            <li key={a.id}>
              <div className="row between"><Link className="item-title" href={`/approvals/${a.id}`}>{a.summary}</Link><Chip map={APPROVAL_STATUS} value={a.status} /></div>
              <div className="muted">{ACTION_LABEL[a.action_type] ?? a.action_type} · đề xuất bởi {a.requester ?? `Agent ${a.requested_by_agent}`} · <When d={a.created_at} />{a.status === "pending" && (can(u.role, `approval.decide.${a.action_type}` as Permission) ? " · bạn có quyền duyệt" : " · không thuộc quyền bạn")}{a.approver ? ` · ${a.approver}` : ""}</div>
            </li>
          ))}</ul>
        )}
      </section>
    </>
  );
}
