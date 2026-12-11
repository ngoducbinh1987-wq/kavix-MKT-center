import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { companyVerifyAction, companyAssignAction } from "@/app/actions/domain";
import { CATEGORIES } from "@/core/dealer/normalize";
import { Flash, PageHead, BackLink, Hidden, When, TIER_CLS } from "@/components/ui";
import { findSharedCustomer } from "@/core/customers";
import { SharedCustomerBox } from "@/components/SharedCustomer";

type P = Promise<{ id: string }>;
type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function CompanyPage({ params, searchParams }: { params: P; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await db(u, async (c) => {
    const co = (await c.query("select c.*, u.full_name owner_name from kmc.companies c left join kmc.users u on u.id = c.owner_user_id where c.id = $1", [id])).rows[0];
    if (!co) return null;
    const ev = (await c.query("select * from kmc.company_evidence where company_id = $1 order by captured_at desc", [id])).rows;
    const leads = (await c.query("select id, stage, need, created_at from kmc.leads where company_id = $1 order by created_at desc", [id])).rows;
    const sales = (await c.query("select id, full_name from kmc.users where role = 'sales' and status = 'active' order by full_name")).rows;
    const merged = (await c.query("select id, legal_name from kmc.companies where merged_into = $1", [id])).rows;
    const shared = await findSharedCustomer(c, { phone: co.business_phone, taxCode: co.tax_code });
    return { co, ev, leads, sales, merged, shared };
  });
  if (!d) notFound();
  const { co } = d;
  const parts = (co.score_breakdown?.parts ?? []) as { part: string; points: number; max: number; reason: string }[];

  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/crm">Đại lý & khách hàng</BackLink>
      <PageHead title={co.legal_name} sub={<>{co.province ?? "Chưa rõ tỉnh"} · {co.category ? CATEGORIES[co.category as keyof typeof CATEGORIES] : "Chưa rõ nhóm"}</>}>
        {co.tier && <span className={`chip ${TIER_CLS[co.tier]}`}>Hạng {co.tier} · {co.fit_score}/100</span>}
      </PageHead>
      {co.status === "merged" && <div className="banner warn">Đã gộp vào hồ sơ khác — <Link href={`/crm/companies/${co.merged_into}`}>mở hồ sơ chính</Link></div>}

      <div className="grid two">
        <section className="card">
          <h2>Thông tin</h2>
          <dl className="kv">
            <dt>Mã số DN</dt><dd>{co.tax_code ?? "—"}</dd>
            <dt>Tên miền</dt><dd>{co.domain ?? "—"}</dd>
            <dt>Điện thoại DN</dt><dd>{co.business_phone ?? "—"}</dd>
            <dt>Địa chỉ</dt><dd>{co.address ?? "—"}</dd>
            <dt>Mô tả</dt><dd>{co.description ?? "—"}</dd>
            <dt>Phụ trách</dt><dd>{co.owner_name ?? "Chưa giao"}{co.owner_reason && <div className="muted">{co.owner_reason}</div>}</dd>
            <dt>Trạng thái</dt><dd>{co.status}{co.verified_at && <> · xác minh <When d={co.verified_at} /></>}</dd>
            <dt>Tiếp cận</dt><dd>{co.outreach_approved ? "Sales đã duyệt (Sales tự liên hệ)" : "Chưa duyệt — không liên hệ"}</dd>
          </dl>
          {d.merged.length > 0 && <p className="muted">Đã gộp: {d.merged.map((m) => m.legal_name).join("; ")}</p>}
          <SharedCustomerBox s={d.shared} />
          <div className="row" style={{ marginTop: 10 }}>
            {can(u.role, "company.verify") && co.status !== "verified" && <form action={companyVerifyAction}><Hidden name="id" value={id} /><Hidden name="what" value="verify" /><button className="small primary">Xác nhận đã xác minh</button></form>}
            {can(u.role, "company.verify") && co.status === "verified" && !co.outreach_approved && <form action={companyVerifyAction}><Hidden name="id" value={id} /><Hidden name="what" value="outreach" /><button className="small primary">Duyệt tiếp cận</button></form>}
            {can(u.role, "company.verify") && co.status !== "rejected" && <form action={companyVerifyAction}><Hidden name="id" value={id} /><Hidden name="what" value="reject" /><button className="small">Loại</button></form>}
          </div>
          {can(u.role, "company.assign") && (
            <form action={companyAssignAction} className="row" style={{ marginTop: 10 }}>
              <Hidden name="id" value={id} />
              <select name="owner" defaultValue={co.owner_user_id ?? ""} aria-label="Sales phụ trách" style={{ flex: "1 1 160px" }}>
                <option value="">— Bỏ giao —</option><option value="auto">Tự động theo quy tắc</option>
                {d.sales.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
              </select>
              <button className="small">Phân công</button>
            </form>
          )}
        </section>
        <section className="card">
          <h2>Điểm phù hợp ({co.score_breakdown?.rule_version ?? "—"})</h2>
          <div className="table-wrap"><table><tbody>
            {parts.map((p) => <tr key={p.part}><td>{p.part}<div className="muted">{p.reason}</div></td><td className="num">{p.points}/{p.max}</td></tr>)}
          </tbody></table></div>
          {co.score_breakdown?.missing?.length > 0 && <div className="banner warn" style={{ marginTop: 8 }}>Thiếu, cần xác minh: {co.score_breakdown.missing.join(", ")}</div>}
        </section>
      </div>

      <section className="card">
        <h2>Nguồn ({d.ev.length})</h2>
        <ul className="list">{d.ev.map((e) => (
          <li key={e.id}><a href={e.source_url} target="_blank" rel="noopener noreferrer nofollow" style={{ wordBreak: "break-all" }}>{e.source_name ?? e.source_url}</a> <When d={e.captured_at} /><div>{e.fact}</div></li>
        ))}</ul>
      </section>

      <section className="card">
        <div className="row between"><h2>Lead liên quan</h2>{can(u.role, "lead.create") && <Link className="btn small" href={`/crm/leads?new=1&company=${id}`}>+ Tạo lead</Link>}</div>
        {d.leads.length === 0 ? <p className="muted">Chưa có lead. Doanh nghiệp tìm được chưa phải lead có nhu cầu.</p> : (
          <ul className="list">{d.leads.map((l) => <li key={l.id}><Link href={`/crm/leads/${l.id}`}>{l.need ?? "(không ghi nhu cầu)"}</Link> <span className="chip">{l.stage}</span> <When d={l.created_at} /></li>)}</ul>
        )}
      </section>
    </>
  );
}
