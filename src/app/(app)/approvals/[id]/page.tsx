import Link from "next/link";
import { Fragment } from "react";
import { notFound } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { can, type Permission } from "@/lib/rbac";
import { decideApprovalAction } from "@/app/actions/core";
import { renderMarkdownToHtml, latestVersion } from "@/core/content";
import { Flash, PageHead, BackLink, Hidden, When, Chip, APPROVAL_STATUS, ACTION_LABEL, Diff } from "@/components/ui";
import type { Finding } from "@/core/qa/rules";
import { fmtVnd } from "@/lib/util";
import { WORKFLOWS } from "@/core/workflows";

const PARAM_LABEL: Record<string, string> = { keyword: "Từ khóa", audience: "Đối tượng", provinces: "Tỉnh", product_sku: "Mã SP", priority: "Ưu tiên" };

type P = Promise<{ id: string }>;
type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function ApprovalPage({ params, searchParams }: { params: P; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requirePage("approval.read");
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await db(u, async (c) => {
    const a = (await c.query("select a.*, r.full_name requester, v.full_name approver from kmc.approvals a left join kmc.users r on r.id = a.requested_by_user left join kmc.users v on v.id = a.approver_id where a.id = $1", [id])).rows[0];
    if (!a) return null;
    let v = null, prev = null, qa = null, claim = null, item = null, cost = null;
    if (a.target_type === "content_item") {
      item = (await c.query("select * from kmc.content_items where id = $1", [a.target_id])).rows[0];
      v = (await c.query("select * from kmc.content_versions where content_item_id = $1 and hash = $2 order by version desc limit 1", [a.target_id, a.artifact_hash])).rows[0];
      if (v) prev = (await c.query("select * from kmc.content_versions where content_item_id = $1 and version < $2 order by version desc limit 1", [a.target_id, v.version])).rows[0];
      if (v) qa = (await c.query("select * from kmc.qa_checks where artifact_ref = $1 and hash = $2 order by reviewed_at desc limit 1", [v.id, v.hash])).rows[0];
      const latest = await latestVersion(c, a.target_id);
      if (latest && latest.hash !== a.artifact_hash) a.stale = true;
      cost = (await c.query("select coalesce(sum(r.cost_vnd),0) s from kmc.agent_runs r join kmc.tasks t on t.id = r.task_id where t.root_id = (select root_id from kmc.tasks where id = $1)", [item?.task_id])).rows[0]?.s;
    }
    if (a.target_type === "claim") claim = (await c.query("select cl.*, p.sku, p.name pname from kmc.claims cl left join kmc.products p on p.id = cl.product_id where cl.id = $1", [a.target_id])).rows[0];
    return { a, v, prev, qa, claim, item, cost };
  });
  if (!d) notFound();
  const { a } = d;
  const mayDecide = a.status === "pending" && can(u.role, `approval.decide.${a.action_type}` as Permission) && a.requested_by_user !== u.userId && !a.stale;
  const findings = (d.qa?.findings ?? []) as Finding[];

  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/approvals">Hộp phê duyệt</BackLink>
      <PageHead title={a.summary} sub={<>{ACTION_LABEL[a.action_type]} · đề xuất bởi {a.requester ?? `Agent ${a.requested_by_agent}`} · <When d={a.created_at} /> · hết hạn <When d={a.expires_at} /></>}>
        <Chip map={APPROVAL_STATUS} value={a.status} />
      </PageHead>
      {a.stale && <div className="banner bad">Nội dung đã được sửa sau khi gửi duyệt. Yêu cầu này không còn hiệu lực.</div>}

      <section className="card">
        <h2>Phạm vi</h2>
        <dl className="kv">
          <dt>Đối tượng</dt><dd>{a.target_type === "content_item" ? <Link href={`/content/${a.target_id}`}>{d.item?.title}</Link> : a.target_type === "task" ? <Link href={`/tasks/${a.target_id}`}>Kế hoạch</Link> : a.target_type} </dd>
          <dt>Hash</dt><dd><code>{a.artifact_hash}</code></dd>
          <dt>Kênh / môi trường</dt><dd>{a.scope?.channel ?? "—"} / {a.scope?.env ?? "—"}{a.scope?.wp_status ? ` (WordPress: ${a.scope.wp_status === "draft" ? "bản nháp" : a.scope.wp_status})` : ""}</dd>
          {a.action_type === "publish_social" && (<><dt>Đăng lên</dt><dd>Trang Facebook {a.scope?.page}, khung 09:00 thứ Ba/Năm/Bảy gần nhất còn trống</dd><dt>Đường dẫn kèm bài</dt><dd>{String(a.scope?.link ?? "—")}</dd></>)}
          <dt>Một lần</dt><dd>{a.scope?.once ? "Có" : "Không"}</dd>
          {d.cost !== null && (<><dt>Chi phí AI đã dùng</dt><dd>{fmtVnd(d.cost)}</dd></>)}
          {a.approver && (<><dt>Người quyết định</dt><dd>{a.approver} · <When d={a.decided_at} />{a.decision_note && <div>{a.decision_note}</div>}</dd></>)}
        </dl>
      </section>

      {d.v && (
        <>
          <section className="card">
            <div className="row between"><h2>QA</h2>{d.qa && <span className={`chip ${d.qa.verdict === "pass" ? "ok" : "bad"}`}>{d.qa.verdict === "pass" ? "ĐẠT" : "LỖI"} · {d.qa.rule_version}</span>}</div>
            {findings.length ? <ul className="list">{findings.map((f, i) => <li key={i}><span className={`chip ${f.severity === "fail" ? "bad" : "warn"}`}>{f.rule}</span> {f.message}</li>)}</ul> : <p className="muted">Không có phát hiện.</p>}
          </section>
          <section className="card"><h2>Nội dung v{d.v.version}</h2>
            <div className="muted">Meta: {d.v.meta?.meta_title} — {d.v.meta?.meta_description}</div>
            <div className="divider" />
            {a.action_type === "publish_social" && d.v.meta?.photo && (
              <div style={{ marginBottom: 12 }}>
                <img src={`/api/content/versions/${d.v.id}/photo`} alt="Ảnh đăng kèm bài (đã chỉnh, logo + hotline)" style={{ maxWidth: 360, width: "100%", borderRadius: 8 }} />
                {d.v.meta.photo.kind === "creative"
                  ? <div className="muted">Ảnh Creative Studio dựng từ ảnh gốc {d.v.meta.photo.sku} (sản phẩm thật, Product Lock). {d.v.meta.photo.ai?.description ?? ""}. <Link href={`/creative?tab=edit&doc=${d.v.meta.photo.doc_id}`}>Xem thiết kế</Link></div>
                  : <div className="muted">Ảnh đăng kèm: khung 4:5, đã cân sáng, logo + hotline. AI kiểm: {d.v.meta.photo.ai ? (d.v.meta.photo.ai.ok ? "đạt" : `chưa đạt (${(d.v.meta.photo.ai.issues ?? []).join("; ")})`) : "chưa kiểm"}. Ảnh gốc: <a href={d.v.meta.photo.src_url} target="_blank" rel="noreferrer">kavix.vn</a></div>}
              </div>
            )}
            {a.action_type === "publish_social" ? <div className="preview" style={{ whiteSpace: "pre-wrap" }}>{d.v.body}</div> : <div className="preview" dangerouslySetInnerHTML={{ __html: renderMarkdownToHtml(d.v.body) }} />}
          </section>
          {d.prev && <section className="card"><h2>Khác biệt so với v{d.prev.version}</h2><Diff before={d.prev.body} after={d.v.body} /></section>}
        </>
      )}
      {a.action_type === "escalation" && (
        <section className="card"><h2>Vướng mắc cần CEO quyết</h2>
          <p style={{ whiteSpace: "pre-line" }}>{a.scope?.summary}</p>
          <p className="muted">Agent {a.scope?.agent_id ?? "—"} · trạng thái {a.scope?.status} · <Link href={`/tasks/${a.scope?.root_id ?? a.target_id}`}>Xem chuỗi việc</Link></p>
          {a.scope?.missing?.length ? (<><h3>Còn thiếu</h3><ul>{(a.scope.missing as string[]).map((m, i) => <li key={i}>{m}</li>)}</ul></>) : null}
          {a.scope?.runnable?.length ? (<><h3>Duyệt sẽ chạy ngay</h3><ul>{(a.scope.runnable as { description: string }[]).map((r, i) => <li key={i}>{r.description}</li>)}</ul></>) : null}
          {a.scope?.assign?.length ? (<><h3>Duyệt sẽ giao việc</h3><ul>{(a.scope.assign as { description: string; owner_role: string }[]).map((r, i) => <li key={i}>{r.description} <span className="muted">· {r.owner_role}</span></li>)}</ul></>) : null}
          {a.scope?.waiting?.length ? (<><h3>Đang chờ duyệt ở mục khác</h3><ul>{(a.scope.waiting as string[]).map((r, i) => <li key={i}>{r}</li>)}</ul></>) : null}
          {a.scope?.retry ? <p><b>Duyệt</b> = cho chạy lại bước bị dừng.</p> : null}
          <p className="muted">Từ chối (ghi lý do) = dừng chuỗi việc này theo chỉ đạo của CEO.</p>
        </section>
      )}
      {a.action_type === "run_plan" && (
        <section className="card"><h2>Việc sẽ chạy khi duyệt</h2>
          <dl className="kv">
            <dt>Quy trình</dt><dd>{a.scope?.workflow_id} · {WORKFLOWS[a.scope?.workflow_id]?.name ?? "—"}</dd>
            {Object.entries((a.scope?.params ?? {}) as Record<string, unknown>).map(([k, v]) => (<Fragment key={k}><dt>{PARAM_LABEL[k] ?? k}</dt><dd>{Array.isArray(v) ? v.join(", ") : String(v)}</dd></Fragment>))}
            <dt>Thuộc kế hoạch</dt><dd><Link href={`/tasks/${a.target_id}`}>Xem kế hoạch của Giám đốc AI</Link></dd>
            {a.scope?.run_root_id && (<><dt>Đang chạy</dt><dd><Link href={`/tasks/${a.scope.run_root_id}`}>Theo dõi tiến độ →</Link></dd></>)}
          </dl>
          <p className="muted">Duyệt = cho phép chạy ngay. Kết quả cuối (bài nháp, danh sách…) vẫn quay lại đây để anh duyệt trước khi đăng/gửi.</p>
        </section>
      )}
      {d.claim && (
        <section className="card"><h2>Claim cần duyệt</h2>
          <dl className="kv">
            <dt>Mã</dt><dd>{d.claim.code}</dd><dt>SKU</dt><dd>{d.claim.sku ?? "Cấp thương hiệu"}</dd><dt>Loại</dt><dd>{d.claim.claim_type}</dd>
            <dt>Nội dung</dt><dd><b>{d.claim.statement}</b></dd><dt>Tiêu chuẩn</dt><dd>{d.claim.standard_ref ?? "—"}</dd><dt>Chứng cứ</dt><dd>{d.claim.evidence_ref}</dd><dt>Hiệu lực đến</dt><dd>{d.claim.valid_until ?? "—"}</dd>
          </dl>
          <p className="muted">Kỹ thuật/QC chỉ duyệt khi đã đối chiếu biên bản thử nghiệm/chứng nhận gốc, đúng SKU và phiên bản.</p>
        </section>
      )}

      {mayDecide ? (
        <section className="card">
          <h2>Quyết định</h2>
          <form action={decideApprovalAction} className="stack">
            <Hidden name="id" value={a.id} /><Hidden name="hash" value={a.artifact_hash} /><Hidden name="decision" value="approve" />
            <textarea name="note" placeholder="Ghi chú khi duyệt (không bắt buộc)" maxLength={1000} />
            <button className="primary full">Duyệt phiên bản này</button>
          </form>
          <details style={{ marginTop: 12 }}>
            <summary className="muted">Từ chối…</summary>
            <form action={decideApprovalAction} className="stack" style={{ marginTop: 8 }}>
              <Hidden name="id" value={a.id} /><Hidden name="hash" value={a.artifact_hash} /><Hidden name="decision" value="reject" />
              <textarea name="note" placeholder="Lý do từ chối (bắt buộc)" maxLength={1000} required minLength={5} />
              <button className="danger full">Xác nhận từ chối</button>
            </form>
          </details>
        </section>
      ) : a.status === "pending" && !a.stale ? (
        <p className="muted">{a.requested_by_user === u.userId ? "Bạn là người đề xuất nên không được tự duyệt." : "Vai trò của bạn không có quyền duyệt loại này."}</p>
      ) : null}
    </>
  );
}
