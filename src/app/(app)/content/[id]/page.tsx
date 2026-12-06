import { notFound } from "next/navigation";
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { saveVersionAction, runQaAction, requestContentApprovalAction, publishStagingAction, markPublishedManuallyAction } from "@/app/actions/domain";
import { renderMarkdownToHtml } from "@/core/content";
import { Flash, PageHead, BackLink, Hidden, When, Chip, CONTENT_STATUS, APPROVAL_STATUS, Diff } from "@/components/ui";
import type { Finding } from "@/core/qa/rules";

type P = Promise<{ id: string }>;
type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function ContentItemPage({ params, searchParams }: { params: P; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requirePage("content.read");
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await db(u, async (c) => {
    const item = (await c.query("select * from kmc.content_items where id = $1", [id])).rows[0];
    if (!item) return null;
    const versions = (await c.query("select * from kmc.content_versions where content_item_id = $1 order by version desc", [id])).rows;
    const v = versions[0];
    const qa = v ? (await c.query("select * from kmc.qa_checks where artifact_ref = $1 order by reviewed_at desc limit 1", [v.id])).rows[0] : null;
    const approvals = (await c.query("select a.*, u.full_name approver from kmc.approvals a left join kmc.users u on u.id = a.approver_id where target_id = $1 order by created_at desc", [id])).rows;
    const pubs = (await c.query("select * from kmc.publications where content_item_id = $1 order by created_at desc", [id])).rows;
    const outbox = (await c.query("select status, last_error, external_id, updated_at from kmc.outbox where target_id = $1 order by created_at desc limit 5", [id])).rows;
    const claims = v?.claim_ids?.length ? (await c.query("select id, code, statement, status from kmc.claims where id = any($1)", [v.claim_ids])).rows : [];
    return { item, versions, v, qa, approvals, pubs, outbox, claims };
  });
  if (!d || !d.v) notFound();
  const { item, v, qa } = d;
  const findings = (qa?.findings ?? []) as Finding[];
  const qaFresh = qa && qa.hash === v.hash;
  const approvedNow = d.approvals.find((a) => a.status === "approved" && a.artifact_hash === v.hash);
  const pendingNow = d.approvals.find((a) => a.status === "pending" && a.artifact_hash === v.hash);
  const prev = d.versions[1];

  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/content">Content Studio</BackLink>
      <PageHead title={v.title} sub={<>v{v.version} · hash <code>{v.hash.slice(0, 16)}</code> · <When d={v.created_at} /> {v.meta?.generated_by === "rules" && <span className="chip">Bản khung, không AI</span>}{v.meta?.generated_by === "mock" && <span className="chip mock">MOCK</span>}</>}>
        <Chip map={CONTENT_STATUS} value={item.status} />
      </PageHead>

      <section className="card">
        <div className="row between"><h2>QA {qaFresh ? "" : "(chưa chạy cho phiên bản này)"}</h2>{qaFresh && <span className={`chip ${qa.verdict === "pass" ? "ok" : "bad"}`}>{qa.verdict === "pass" ? "ĐẠT" : "LỖI"} · {qa.mode}</span>}</div>
        {qaFresh && findings.length > 0 && <ul className="list">{findings.map((f, i) => <li key={i}><span className={`chip ${f.severity === "fail" ? "bad" : "warn"}`}>{f.rule}</span> {f.message}</li>)}</ul>}
        {qaFresh && findings.length === 0 && <p className="muted">Không có phát hiện.</p>}
        <div className="row" style={{ marginTop: 8 }}>
          {can(u.role, "content.edit") && <form action={runQaAction}><Hidden name="id" value={id} /><button className="small">Chạy QA</button></form>}
          {can(u.role, "content.request_approval") && qaFresh && qa.verdict === "pass" && !approvedNow && !pendingNow && (
            <form action={requestContentApprovalAction}><Hidden name="id" value={id} /><button className="small primary">Gửi duyệt</button></form>
          )}
          {pendingNow && <Link className="btn small" href={`/approvals/${pendingNow.id}`}>Đang chờ duyệt →</Link>}
          {approvedNow && can(u.role, "content.request_approval") && (
            <form action={publishStagingAction}><Hidden name="id" value={id} /><button className="small primary">Tạo bản nháp trên WordPress (không đăng live)</button></form>
          )}
          <a className="btn small" href={`/api/content/${id}/export?format=html`}>Xuất HTML</a>
          <a className="btn small" href={`/api/content/${id}/export?format=md`}>Xuất Markdown</a>
        </div>
        {approvedNow && can(u.role, "content.request_approval") && (
          <details style={{ marginTop: 8 }}><summary className="muted">Đã đăng thủ công lên kavix.vn? Ghi nhận URL thật</summary>
            <form action={markPublishedManuallyAction} className="row"><Hidden name="id" value={id} /><input type="url" name="url" placeholder="https://kavix.vn/..." required style={{ flex: "1 1 220px" }} /><button className="small">Ghi nhận</button></form>
          </details>
        )}
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Xem trước</h2>
          <div className="muted">Meta title: {v.meta?.meta_title ?? "—"}<br />Meta description: {v.meta?.meta_description ?? "—"}<br />Slug: {v.meta?.slug ?? "—"} · URL đích: {item.target_url ?? "bài mới"}</div>
          <div className="divider" />
          <div className="preview" dangerouslySetInnerHTML={{ __html: renderMarkdownToHtml(v.body) }} />
          {d.claims.length > 0 && (<><div className="divider" /><h3>Claim sử dụng</h3><ul className="list">{d.claims.map((c) => <li key={c.id}><span className={`chip ${c.status === "approved" ? "ok" : "bad"}`}>{c.code}</span> {c.statement}</li>)}</ul></>)}
        </section>
        <section className="card">
          {can(u.role, "content.edit") ? (
            <>
              <h2>Sửa (tạo phiên bản mới)</h2>
              <p className="muted">Mọi chỉnh sửa tạo hash mới và làm mất hiệu lực phê duyệt cũ.</p>
              <form action={saveVersionAction}>
                <Hidden name="id" value={id} />
                <div className="field"><label htmlFor="t">Tiêu đề</label><input id="t" name="title" type="text" defaultValue={v.title} required /></div>
                <div className="field"><label htmlFor="mt">Meta title</label><input id="mt" name="meta_title" type="text" defaultValue={v.meta?.meta_title ?? ""} /></div>
                <div className="field"><label htmlFor="md">Meta description</label><input id="md" name="meta_description" type="text" defaultValue={v.meta?.meta_description ?? ""} /></div>
                <div className="field"><label htmlFor="sl">Slug</label><input id="sl" name="slug" type="text" defaultValue={v.meta?.slug ?? ""} /></div>
                <div className="field"><label htmlFor="b">Nội dung (Markdown)</label><textarea id="b" name="body" className="code" defaultValue={v.body} required /></div>
                <button className="primary full">Lưu phiên bản mới</button>
              </form>
            </>
          ) : <p className="muted">Bạn chỉ có quyền xem.</p>}
        </section>
      </div>

      {prev && (<section className="card"><h2>Thay đổi so với v{prev.version}</h2><Diff before={prev.body} after={v.body} /></section>)}

      <section className="card">
        <h2>Phê duyệt & xuất bản</h2>
        <ul className="list">
          {d.approvals.map((a) => <li key={a.id}><Link href={`/approvals/${a.id}`}>{a.summary}</Link> <Chip map={APPROVAL_STATUS} value={a.status} /> <span className="muted">hash {a.artifact_hash.slice(0, 10)}{a.approver ? ` · ${a.approver}` : ""}</span></li>)}
          {d.pubs.map((p) => <li key={p.id}>Xuất bản {p.environment}: <b>{p.status}</b>{p.external_id && ` · ID ${p.external_id}`}{p.url && <> · <a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></>}</li>)}
          {d.outbox.map((o, i) => <li key={i} className="muted">Hàng đợi gửi: {o.status}{o.last_error ? ` — ${o.last_error}` : ""}</li>)}
          {d.approvals.length + d.pubs.length === 0 && <li className="muted">Chưa có</li>}
        </ul>
      </section>
    </>
  );
}
