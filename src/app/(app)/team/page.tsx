/* KMC V3 — 7 vị trí nhân sự AI: trách nhiệm, kỹ năng, công cụ, chuẩn đầu ra, KPI, ngân sách. Mã cũ A01–A11 và lịch sử giữ nguyên. */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { POSITIONS } from "@/v3/positions";
import { SKILLS } from "@/v3/skills";
import { setPositionCapAction } from "@/app/actions/v3";
import { fmtVnd } from "@/lib/util";
import { Flash, PageHead, Hidden } from "@/components/ui";
import { Meter } from "@/components/v3";

type Row = { position_id: string; agents: string; done_30d: number; stuck_30d: number; cost_month: number; waste_month: number; month_cap_vnd: number };
export default async function TeamPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("ops.read");
  const rows = await db(u, async (c) => (await c.query("select position_id, agents, done_30d, stuck_30d, cost_month::float, waste_month::float, month_cap_vnd::float from kmc.v3_position_performance order by sort")).rows as Row[]);
  const total = rows.reduce((s, r) => s + r.month_cap_vnd, 0);
  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Nhân sự AI" sub={`7 vị trí · tổng hạn mức vị trí ${fmtVnd(total)} / tháng. Lịch sử của 11 mã cũ giữ nguyên.`}>
        {can(u.role, "settings.read") && <Link className="btn small" href="/settings/agents">Model & cấu hình</Link>}
      </PageHead>
      {POSITIONS.map((p) => {
        const r = rows.find((x) => x.position_id === p.id);
        return (
          <section className="card" key={p.id} id={p.id}>
            <div className="row between"><h2>{p.name}</h2><span className="muted">Mã cũ: {p.agents.join(", ")}</span></div>
            <p>{p.mission}</p>
            {r && <div className="kpis">
              <div><b>{r.done_30d}</b><span>việc xong, 30 ngày</span></div>
              <div><b>{r.stuck_30d}</b><span>việc vướng</span></div>
              <div><b>{fmtVnd(r.cost_month)}</b><span>chi AI tháng này / {fmtVnd(r.month_cap_vnd)}</span></div>
              <div><b>{fmtVnd(r.waste_month)}</b><span>trả cho lượt gọi lỗi</span></div>
            </div>}
            {r && <Meter value={r.cost_month} max={r.month_cap_vnd} />}
            <dl className="kv" style={{ marginTop: 8 }}>
              <dt>Đo bằng</dt><dd>{p.kpi}</dd>
              <dt>Chuẩn đầu ra</dt><dd>{p.output}</dd>
              <dt>Kỹ năng</dt><dd>{p.skills.map((s) => SKILLS.find((x) => x.id === s)?.name ?? s).join(", ")}</dd>
              <dt>Công cụ</dt><dd>{p.tools.join(", ")}</dd>
              <dt>Không được tự làm</dt><dd>{p.cannot}</dd>
            </dl>
            {can(u.role, "budget.set") && r && (
              <form action={setPositionCapAction} className="row" style={{ marginTop: 8 }}>
                <Hidden name="position" value={p.id} />
                <input type="number" name="cap" min={0} max={2000000} step={10000} defaultValue={r.month_cap_vnd} aria-label={`Hạn mức tháng của ${p.name}`} style={{ flex: "0 1 160px" }} />
                <button className="small">Đổi hạn mức tháng</button>
              </form>
            )}
          </section>
        );
      })}
    </>
  );
}
