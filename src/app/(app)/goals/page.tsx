/* KMC V3 — Mục tiêu: KPI tuần thử nghiệm + mục tiêu tháng. CEO sửa số tại đây; CMO AI điều chỉnh khối lượng theo nhịp và ngân sách. */
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { ensureGoals, goalStatus, METRICS, type GoalStatus } from "@/core/engine/goals";
import { setGoalAction } from "@/app/actions/v3";
import { Flash, PageHead, Hidden } from "@/components/ui";
import { Meter } from "@/components/v3";

const n = (x: number) => Math.round(x).toLocaleString("vi-VN");
export default async function GoalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage();
  const goals = await db(u, async (c) => { const out: GoalStatus[] = []; for (const g of await ensureGoals(c, u.orgId)) out.push(await goalStatus(c, g)); return out; });
  const edit = can(u.role, "budget.set");
  const block = (title: string, rows: GoalStatus[], note: string) => (
    <section className="card">
      <h2>{title}</h2><p className="muted">{note}</p>
      <div className="table-wrap"><table><thead><tr><th>Chỉ số</th><th className="num">Thực tế</th><th className="num">Mục tiêu</th><th>Tiến độ</th><th>Nhịp</th>{edit && <th>Sửa</th>}</tr></thead>
        <tbody>{rows.map((g) => (
          <tr key={g.id}><td>{METRICS[g.metric]}</td><td className="num">{n(g.actual)}</td><td className="num">{g.target === null ? "Đo nền" : n(g.target)}</td>
            <td style={{ minWidth: 90 }}>{g.target ? <Meter value={g.actual} max={g.target} good={g.direction !== "max"} /> : null}</td>
            <td>{g.target === null ? "—" : g.behind ? <span className="chip warn">{g.direction === "max" ? "Vượt nhịp" : "Chậm nhịp"}</span> : <span className="chip ok">Đúng nhịp</span>}</td>
            {edit && <td>{g.metric === "ai_cost_vnd" ? <span className="muted">Cài đặt → Ngân sách</span> : <form action={setGoalAction} className="row"><Hidden name="id" value={g.id} /><input type="number" name="target" min={0} max={1000000000} defaultValue={g.target ?? ""} aria-label={`Mục tiêu ${METRICS[g.metric]}`} style={{ width: 100 }} /><button className="small">Lưu</button></form>}</td>}
          </tr>))}</tbody></table></div>
    </section>
  );
  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Mục tiêu" sub="Số thực tế đếm từ dữ liệu thật. Không đạt thì CMO AI chẩn đoán và đổi cách làm, không tạo dữ liệu cho đủ." />
      {block("Tuần này", goals.filter((g) => g.period === "week"), "Chậm nhịp: đã qua 25% tuần mà chưa đạt 70% số lẽ ra phải có.")}
      {block("Tháng này", goals.filter((g) => g.period === "month"), "Ô trống = đo nền, chưa đặt chỉ tiêu.")}
    </>
  );
}
