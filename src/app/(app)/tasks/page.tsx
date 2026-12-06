import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { createTaskAction } from "@/app/actions/core";
import { WORKFLOWS } from "@/core/workflows";
import { Flash, PageHead, Chip, TASK_STATUS, When, Empty } from "@/components/ui";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function TasksPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("task.read");
  const filter = typeof sp.filter === "string" ? sp.filter : "";
  const runs = await db(u, async (c) => (await c.query(`
    select r.id, r.workflow_id, r.title, r.created_at, r.created_by, r.due_at,
      count(t.*)::int total,
      count(t.*) filter (where t.status = 'succeeded')::int done,
      count(t.*) filter (where t.status in ('failed','blocked'))::int bad,
      count(t.*) filter (where t.status = 'needs_review')::int review,
      count(t.*) filter (where t.status in ('queued','running'))::int open,
      bool_or(t.status in ('queued','running','needs_review','blocked') and t.due_at < now()) overdue
    from kmc.tasks r join kmc.tasks t on t.root_id = r.id
    where r.id = r.root_id and r.parent_id is null
    group by r.id order by r.created_at desc limit 60`)).rows);
  const shown = filter === "overdue" ? runs.filter((r) => r.overdue) : filter === "attention" ? runs.filter((r) => r.bad || r.review) : runs;
  const status = (r: (typeof runs)[number]) => (r.bad ? "blocked" : r.review ? "needs_review" : r.open ? "running" : r.done === r.total ? "succeeded" : "queued");

  return (
    <>
      <Flash sp={sp} />
      <PageHead title="AI Team & nhiệm vụ" sub="Mỗi yêu cầu thành một chuỗi việc (DAG). Worker chạy nền, có lease, retry và hàng đợi lỗi." />

      {can(u.role, "task.create") && (
        <details className="card">
          <summary>Giao việc theo quy trình mẫu</summary>
          <form action={createTaskAction} encType="multipart/form-data" style={{ marginTop: 8 }}>
            <div className="field">
              <label htmlFor="wf">Quy trình</label>
              <select id="wf" name="workflow" defaultValue="W02">
                {["W02", "W03", "W01", "W09", "W10"].map((w) => <option key={w} value={w}>{w} — {WORKFLOWS[w].name}</option>)}
              </select>
            </div>
            <div className="field"><label htmlFor="title">Tên việc (tuỳ chọn)</label><input id="title" name="title" type="text" maxLength={120} /></div>
            <fieldset className="card tight"><legend className="muted">W02 — Đại lý</legend>
              <div className="field"><label htmlFor="prov">Tỉnh mục tiêu (cách nhau dấu phẩy)</label><input id="prov" name="provinces" type="text" placeholder="Hưng Yên, Hà Nội" /></div>
              <div className="field"><label htmlFor="csv">File CSV doanh nghiệp (cột: ten_doanh_nghiep, mst, website, dien_thoai, dia_chi, tinh, nhom, mo_ta, nguon)</label><input id="csv" name="csv" type="file" accept=".csv,text/csv" /></div>
              <div className="field"><label htmlFor="urls2">Hoặc website doanh nghiệp (mỗi dòng 1 URL)</label><textarea id="urls2" name="company_urls" /></div>
            </fieldset>
            <fieldset className="card tight"><legend className="muted">W03 — Bài SEO</legend>
              <div className="field"><label htmlFor="kw">Từ khóa</label><input id="kw" name="keyword" type="text" maxLength={200} /></div>
              <div className="field"><label htmlFor="aud">Đối tượng</label><select id="aud" name="audience"><option value="nha_thau">Nhà thầu PCCC/M&E</option><option value="dai_ly">Đại lý / NPP</option><option value="tu_van">Tư vấn thiết kế</option></select></div>
              <div className="field"><label htmlFor="sku">Mã SKU/dòng sản phẩm (nếu có)</label><input id="sku" name="product_sku" type="text" placeholder="LINE-KAVIX-F120" /></div>
              <div className="field"><label htmlFor="tu">URL đích (tuỳ chọn)</label><input id="tu" name="target_url" type="url" /></div>
            </fieldset>
            <fieldset className="card tight"><legend className="muted">W01 — Nghiên cứu</legend>
              <div className="field"><label htmlFor="q">Câu hỏi</label><input id="q" name="question" type="text" /></div>
              <div className="field"><label htmlFor="urls">URL nguồn công khai (mỗi dòng 1 URL)</label><textarea id="urls" name="urls" /></div>
            </fieldset>
            <fieldset className="card tight"><legend className="muted">W10 — Yêu cầu tự do</legend>
              <textarea name="request" placeholder="Chỉ dùng khi chọn W10" />
            </fieldset>
            <button className="primary full">Giao việc</button>
          </form>
        </details>
      )}

      <div className="row" style={{ marginBottom: 8 }}>
        <Link className={`btn small ${!filter ? "primary" : ""}`} href="/tasks">Tất cả</Link>
        <Link className={`btn small ${filter === "attention" ? "primary" : ""}`} href="/tasks?filter=attention">Cần xử lý</Link>
        <Link className={`btn small ${filter === "overdue" ? "primary" : ""}`} href="/tasks?filter=overdue">Quá hạn</Link>
      </div>
      <section className="card">
        {shown.length === 0 ? <Empty>Chưa có nhiệm vụ</Empty> : (
          <ul className="list">
            {shown.map((r) => (
              <li key={r.id}>
                <div className="row between">
                  <Link href={`/tasks/${r.id}`} className="item-title">{r.workflow_id} · {r.title}</Link>
                  <Chip map={TASK_STATUS} value={status(r)} />
                </div>
                <div className="muted">{r.done}/{r.total} bước xong{r.bad ? ` · ${r.bad} bị chặn/lỗi` : ""}{r.review ? ` · ${r.review} cần xem` : ""}{r.overdue ? " · QUÁ HẠN" : ""} · tạo <When d={r.created_at} /> bởi {String(r.created_by).replace(/^user:.*/, "người dùng")}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
