import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { Flash, PageHead, Empty, Chip, CONTENT_STATUS, When } from "@/components/ui";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function ContentPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("content.read");
  const d = await db(u, async (c) => ({
    items: (await c.query(`select i.*, (select verdict from kmc.qa_checks q join kmc.content_versions v on v.id = q.artifact_ref where v.content_item_id = i.id order by q.reviewed_at desc limit 1) qa,
         (select url from kmc.publications p where p.content_item_id = i.id and p.url is not null order by p.updated_at desc limit 1) url
       from kmc.content_items i order by i.updated_at desc limit 100`)).rows,
    briefs: (await c.query("select a.id, a.title, a.created_at, t.root_id from kmc.artifacts a join kmc.tasks t on t.id = a.task_id where a.kind = 'content_brief' order by a.created_at desc limit 10")).rows,
    inv: (await c.query("select value from kmc.org_settings where key = 'site_inventory'")).rows[0]?.value,
  }));
  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Content Studio" sub="Brief → nháp → QA → duyệt đúng phiên bản → bản nháp WordPress. Không đăng live tự động.">
        <Link className="btn small" href="/content/hieu-qua">Hiệu quả bài đăng</Link>
        <Link className="btn small" href="/content/video">AI Video Studio</Link>
        <Link className="btn small primary" href="/tasks">+ Bài mới (W03)</Link>
      </PageHead>
      <section className="card">
        <h2>Nội dung</h2>
        {d.items.length === 0 ? <Empty>Chưa có nội dung. Giao việc W03 với từ khóa để Agent lập brief và viết nháp.</Empty> : (
          <ul className="list">{d.items.map((i) => (
            <li key={i.id}>
              <div className="row between"><Link className="item-title" href={`/content/${i.id}`}>{i.title}</Link><Chip map={CONTENT_STATUS} value={i.status} /></div>
              <div className="muted">v{i.current_version} · {i.channel}{i.keyword ? ` · từ khóa "${i.keyword}"` : ""}{i.qa ? ` · QA ${i.qa === "pass" ? "đạt" : "lỗi"}` : ""} · <When d={i.updated_at} />{i.url && <> · <a href={i.url} target="_blank" rel="noopener noreferrer">URL</a></>}</div>
            </li>
          ))}</ul>
        )}
      </section>
      {d.briefs.length > 0 && (
        <section className="card"><h2>Brief gần đây</h2>
          <ul className="list">{d.briefs.map((b) => <li key={b.id}><Link href={`/tasks/${b.root_id}`}>{b.title}</Link> <When d={b.created_at} /></li>)}</ul>
        </section>
      )}
      {d.inv && (
        <details className="card"><summary>Danh mục trang kavix.vn đã xác minh ({d.inv.urls?.length ?? 0} URL · {d.inv.source})</summary>
          <ul className="list">{(d.inv.pages ?? []).map((p: { url: string; title: string }) => <li key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.title}</a></li>)}</ul>
          {(d.inv.notes ?? []).map((n: string) => <p key={n} className="banner warn">{n}</p>)}
        </details>
      )}
    </>
  );
}
