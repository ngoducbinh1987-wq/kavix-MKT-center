/* KMC V3 — Phễu khách hàng: từ hồ sơ doanh nghiệp tới đơn hàng, theo nhóm khách và tỉnh. Chỉ đọc. */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { CATEGORIES } from "@/core/dealer/normalize";
import { STAGE_LABEL } from "@/core/leads";
import { fmtDateTime, fmtVnd } from "@/lib/util";
import { PageHead, Empty, TIER_CLS } from "@/components/ui";
import { Meter } from "@/components/v3";

export default async function PipelinePage() {
  const u = await requirePage("crm.read");
  const d = await db(u, async (c) => {
    const q = async (s: string) => (await c.query(s)).rows;
    return {
      f: (await q(`select (select count(*)::int from kmc.companies where status not in ('rejected','merged')) profiles,
          (select count(*)::int from kmc.companies where verified_at is not null and status not in ('rejected','merged')) verified,
          (select count(*)::int from kmc.companies where outreach_approved and status not in ('rejected','merged')) approved,
          (select count(*)::int from kmc.leads where not is_test and stage not in ('lost','opted_out')) leads,
          (select count(*)::int from kmc.leads where not is_test and stage in ('qualified','assigned','rfq','quoted','sample','negotiating','won')) qualified,
          (select count(*)::int from kmc.leads where not is_test and stage in ('quoted','sample','negotiating','won')) quoted,
          (select count(*)::int from kmc.orders where status = 'confirmed') orders`))[0] as Record<string, number>,
      seg: await q(`select category, count(*)::int n, count(*) filter (where verified_at is not null)::int v, count(*) filter (where tier = 'A')::int a, count(*) filter (where created_at > now() - interval '7 days')::int w
                      from kmc.companies where status not in ('rejected','merged') group by 1 order by 2 desc`),
      leads: await q(`select l.id, coalesce(co.legal_name, l.contact_name, l.need, 'Lead') label, l.stage, l.province, l.lead_score, l.next_action, l.next_action_at, l.sla_due_at from kmc.leads l left join kmc.companies co on co.id = l.company_id
                        where not l.is_test and l.stage not in ('won','lost','opted_out') order by l.lead_score desc nulls last, l.created_at desc limit 20`),
      hot: await q(`select id, legal_name, province, category, tier, fit_score, verified_at, outreach_approved, next_action from kmc.companies where status not in ('rejected','merged') and tier = 'A' order by verified_at nulls last, fit_score desc limit 15`),
      val: (await q("select coalesce(sum(actual_revenue),0)::float v, count(*)::int n from kmc.orders where status = 'confirmed'"))[0] as { v: number; n: number },
    };
  });
  const steps: [string, number, string][] = [["Hồ sơ có nguồn", d.f.profiles, "/crm"], ["Đã xác minh", d.f.verified, "/crm"], ["Anh cho phép liên hệ", d.f.approved, "/crm"], ["Lead thật", d.f.leads, "/crm/leads"], ["Đủ điều kiện", d.f.qualified, "/crm/leads"], ["Đã báo giá", d.f.quoted, "/crm/leads"], ["Đơn hàng", d.f.orders, "/crm/leads"]];
  const top = Math.max(1, ...steps.map((s) => s[1]));
  const stuck = steps.findIndex((s, i) => i > 0 && s[1] === 0 && steps[i - 1][1] > 0);
  return (
    <>
      <PageHead title="Phễu khách hàng" sub={d.val.n ? `${d.val.n} đơn, ${fmtVnd(d.val.v)}` : "Chưa có đơn được xác nhận"}><Link className="btn small" href="/crm">Danh sách doanh nghiệp</Link></PageHead>
      <section className="card">
        <h2>Từ hồ sơ tới đơn hàng</h2>
        {stuck > 0 && <div className="banner warn">Đang nghẽn ở bước <b>{steps[stuck][0]}</b>: có {steps[stuck - 1][1]} ở bước trước nhưng chưa ai qua bước này.{steps[stuck][0] === "Anh cho phép liên hệ" ? " Anh duyệt liên hệ các doanh nghiệp hạng A bên dưới thì Sales mới gọi được." : ""}</div>}
        {steps.map(([l, v, href]) => <div key={l} style={{ marginBottom: 6 }}><div className="row between"><Link href={href}>{l}</Link><b>{v}</b></div><Meter value={v} max={top} good /></div>)}
      </section>
      <div className="grid two">
        <section className="card"><h2>Theo nhóm khách</h2>
          <div className="table-wrap"><table><thead><tr><th>Nhóm</th><th className="num">Hồ sơ</th><th className="num">Mới 7 ngày</th><th className="num">Xác minh</th><th className="num">Hạng A</th></tr></thead>
            <tbody>{d.seg.map((s) => <tr key={s.category ?? "?"}><td>{CATEGORIES[s.category as keyof typeof CATEGORIES] ?? "Chưa rõ"}</td><td className="num">{s.n}</td><td className="num">{s.w}</td><td className="num">{s.v}</td><td className="num">{s.a}</td></tr>)}</tbody></table></div>
        </section>
        <section className="card"><h2>Lead đang mở</h2>
          {d.leads.length ? <ul className="list">{d.leads.map((l) => <li key={l.id}><Link href={`/crm/leads/${l.id}`} className="item-title">{l.label}</Link> <span className="chip info">{STAGE_LABEL[l.stage]}</span><div className="muted">{l.province ?? "Chưa rõ tỉnh"}{l.next_action ? ` · ${l.next_action}` : ""}{l.next_action_at ? ` · ${fmtDateTime(l.next_action_at)}` : ""}</div></li>)}</ul> : <Empty>Chưa có lead thật. Lead vào từ form kavix.vn hoặc Sales nhập.</Empty>}
        </section>
      </div>
      <section className="card"><h2>Doanh nghiệp hạng A</h2>
        {d.hot.length ? <ul className="list">{d.hot.map((x) => <li key={x.id}><Link href={`/crm/companies/${x.id}`} className="item-title">{x.legal_name}</Link> <span className={`chip ${TIER_CLS[x.tier]}`}>{x.tier} · {x.fit_score}</span> {x.verified_at ? <span className="chip ok">Đã xác minh</span> : <span className="chip warn">Chưa xác minh</span>} {x.outreach_approved && <span className="chip ok">Được liên hệ</span>}<div className="muted">{CATEGORIES[x.category as keyof typeof CATEGORIES]} · {x.province}{x.next_action ? ` · ${x.next_action}` : ""}</div></li>)}</ul> : <Empty>Chưa có.</Empty>}
      </section>
    </>
  );
}
