/* KMC — Tổng quan điều hành V2 (CEO Executive Dashboard, 17/12/2026). Kết quả kinh doanh → việc cần điều hành → mục tiêu → tín hiệu → hiệu quả AI.
   Chỉ SQL đọc (ceoView + executive.ts), KHÔNG gọi AI khi mở/lọc/mở chi tiết. Duyệt, giao việc, gửi tin vẫn qua trang gốc và guard hiện có.
   Thiết kế & định nghĩa số liệu: docs/exec-dashboard/README.md. */
import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { ceoView } from "@/v3/ceo";
import { aiCostView, buildActions, crmCareCounts, goalView, unreadNoticeGroups, type ActionGroup } from "@/v3/executive";
import { vnTimeDayMonth } from "@/v3/exec-format";
import { ictDate } from "@/lib/util";
import { weekStart } from "@/core/engine/goals";
import { Flash, ACTION_LABEL } from "@/components/ui";
import { positionOf } from "@/v3/positions";
import { DecisionCenter } from "@/components/exec/client";
import { ExecutiveKpiStrip, SecondaryStrip, WeeklyGoals, MarketSignals, AIResourceSummary, DailyActivityStrip } from "@/components/exec/sections";
import { QuickTask } from "./tasks/QuickTask";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function CeoHome({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage();
  const data = await db(u, async (c) => {
    if (!(await c.query("select to_regclass('kmc.positions') t")).rows[0].t) return null;
    const d = await ceoView(c);
    const crm = can(u.role, "crm.read") ? await crmCareCounts(c, { userId: u.userId, role: u.role, orgId: u.orgId }) : null;
    return { d, crm, notices: await unreadNoticeGroups(c, u.userId), ai: await aiCostView(c) };
  });
  if (!data) redirect("/system");   // database chưa lên 0030 → giữ màn hình V2.3
  const { d, crm, notices, ai } = data;
  const un = d.money.units;
  const wastePct = un.total > 0 ? Math.round(((un.waste + un.evals) / un.total) * 100) : null;
  const now = new Date();
  const weekEnd = new Date(Date.parse(weekStart(ictDate(now)) + "T00:00:00Z") - 7 * 3600_000 + 7 * 86_400_000);
  const actions = buildActions({
    decisions: d.decisions.map((a) => ({ ...a, owner: positionOf(a.requested_by_agent)?.name ?? a.requested_by_agent, typeLabel: ACTION_LABEL[a.action_type] ?? a.action_type })),
    crm, leadsMonth: d.stats.leads, qualifiedMonth: d.stats.qualified, money: d.money, team: d.team, ai, wastePct, notices, now,
  });
  const counts = Object.fromEntries((["ceo", "sales", "ai", "notice"] as ActionGroup[]).map((g) => [g, actions.filter((a) => a.group === g).length])) as Record<ActionGroup, number>;
  counts.ceo = d.decisions_total; counts.notice = notices.total;
  const critical = actions.filter((a) => a.level === "critical").length;
  const updated = vnTimeDayMonth(now);
  return (
    <div className="ex">
      <Flash sp={sp} />
      <header className="ex-head">
        <div><h1>Tổng quan điều hành</h1><p>Kết quả kinh doanh · việc cần điều hành · hiệu quả AI · cập nhật {updated} (giờ VN)</p></div>
        <Link className="btn small primary" href="/reports">Báo cáo điều hành</Link>
      </header>

      <ExecutiveKpiStrip d={d} crm={crm} ai={ai} isCeo={u.role === "ceo"} />
      <SecondaryStrip d={d} crm={crm} />

      <div className="ex-grid">
        <section className="ex-panel ex-decide" aria-labelledby="ex-dec-h">
          <div className="ex-phead">
            <h2 id="ex-dec-h">Việc cần điều hành</h2>
            {critical > 0 && <span className="ex-tag bad">{critical} nghiêm trọng</span>}
            <Link href="/notifications" className="ex-more">Thông báo{notices.total ? <span className="ex-hide-sm"> ({notices.total > 999 ? "999+" : notices.total} chưa đọc)</span> : ""} ›</Link>
          </div>
          <DecisionCenter items={actions} counts={counts} />
          <div className="ex-pfoot"><span>Quy tắc cố định, không dùng AI · duyệt và giao việc vẫn qua trang gốc</span><Link href="/approvals">Mở phê duyệt ›</Link></div>
        </section>
        <WeeklyGoals goals={goalView(d.kpi)} weekEnd={weekEnd} />
        <MarketSignals items={d.opportunities} />
        <AIResourceSummary d={d} ai={ai} wastePct={wastePct} />
      </div>

      <DailyActivityStrip d={d} quickTask={can(u.role, "task.create") ? <QuickTask bare /> : null} />
      <p className="ex-foot">Số liệu tính trực tiếp từ dữ liệu KMC khi mở trang; không gọi AI. Thiếu dữ liệu hiện “Chưa xác định”/N/A, không thay bằng 0.</p>
    </div>
  );
}
