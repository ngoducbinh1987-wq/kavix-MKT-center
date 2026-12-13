/* KMC V4 — A02 Kiểm soát viên độc lập (mã nội bộ A12), đặc tả §VI, §XIV Level 2.
   - Chỉ kích hoạt theo rủi ro (needsIndependentReview) — không kiểm mọi việc.
   - Đọc DỮ LIỆU GỐC: work item, nhật ký trạng thái, bằng chứng, SOP, ngân sách, chi phí AI liên quan.
   - OpenAI API (CEO duyệt D-003). Không có key/ngân sách/lỗi → UNAVAILABLE và chuyển CEO (không bỏ qua kiểm soát).
   - Tối đa 1 vòng sửa: REVISE lần 2 → CEO. BLOCK → CEO quyết. Kết quả ghi audit_findings (chỉ thêm) + cảnh báo CEO khi nghiêm trọng. */
import { z } from "zod";
import { withOrg } from "@/lib/db";
import { generateStructured, type AgentConfigRow } from "@/core/ai/gateway";
import { notifyRoles } from "@/agents/ctx";
import { transition, type State } from "./workitems";
import { sopById } from "./sops";

const ACTOR = "agent:A12";
export const A12_ROUTES = { cheap: { provider: "openai", model: "gpt-6.1-terra" }, strong: { provider: "openai", model: "gpt-6.2-sol" } };

export const Verdict = z.object({
  verdict: z.enum(["PASS", "REVISE", "BLOCK"]),
  severity: z.enum(["info", "low", "medium", "high", "critical"]),
  findings: z.array(z.object({ van_de: z.string(), can_cu: z.string(), cach_sua: z.string() })).max(15),
  notify_ceo: z.boolean(),
});
export type Verdict = z.infer<typeof Verdict>;

export interface AuditResult { verdict: Verdict["verdict"] | "UNAVAILABLE"; state: State; findingId: string; reason?: string }

/** Nơi đi tiếp sau kết luận (thuần, để kiểm thử). */
export function nextState(v: Verdict["verdict"] | "UNAVAILABLE", w: { requires_ceo: boolean; a02_rounds: number }): State {
  if (v === "PASS") return w.requires_ceo ? "PENDING_APPROVAL" : "APPROVED";
  if (v === "REVISE") return w.a02_rounds < 1 ? "PLANNING" : "PENDING_APPROVAL";
  return "PENDING_APPROVAL"; // BLOCK hoặc không kiểm được → CEO quyết, không tự chạy
}

export async function auditWorkItem(orgId: string, workItemId: string, opts: { mock?: () => Verdict } = {}): Promise<AuditResult> {
  const ctx = { orgId, actor: ACTOR, role: "kmc_worker" as const };
  const src = await withOrg(ctx, async (c) => {
    const w = (await c.query("select * from kmc.work_items where id = $1", [workItemId])).rows[0];
    if (!w) throw new Error("WORK_ITEM_NOT_FOUND");
    if (w.state !== "PENDING_REVIEW") throw new Error(`Chỉ kiểm việc ở PENDING_REVIEW (đang ${w.state})`);
    const log = (await c.query("select from_state, to_state, actor, note, created_at from kmc.work_item_log where work_item_id = $1 order by id", [workItemId])).rows;
    // Trần AI theo kỳ hiện tại; trần quảng cáo: bản CEO duyệt mới nhất đang hiệu lực (giống src/v31/ads/guard.ts).
    const budgets = (await c.query(`select scope, limit_amount, spent, reserved, approved_by, period_start from kmc.budgets
       where approved_by is not null and scope in ('ai:day','ai:month') and period_start = kmc.budget_period(scope)
       union all
       select * from (select distinct on (scope) scope, limit_amount, spent, reserved, approved_by, period_start from kmc.budgets
         where approved_by is not null and scope like 'ads:%' and period_start <= (now() at time zone 'Asia/Ho_Chi_Minh')::date order by scope, period_start desc) a`)).rows;
    const adDaily = (await c.query(`select platform, date, sum(spend_vnd)::bigint chi_vnd from kmc.ad_daily
       where level = 'campaign' and date >= (now() at time zone 'Asia/Ho_Chi_Minh')::date - 14 group by platform, date order by platform, date`)).rows;
    const cfg = (await c.query("select * from kmc.agent_configs where agent_id = 'A12' and is_current")).rows[0] as AgentConfigRow | undefined;
    return { w, log, budgets, adDaily, cfg };
  });
  const sources = [{ table: "work_items", id: workItemId }, { table: "work_item_log", rows: src.log.length }, { table: "budgets", rows: src.budgets.length }, { table: "ad_daily", rows: src.adDaily.length }, { sop: src.w.sop_id }];

  let v: Verdict | null = null, reason = "", cost = 0, model: string | null = null;
  if (!src.cfg?.enabled) reason = "Chưa cấu hình kiểm soát viên A12";
  else {
    try {
      const r = await generateStructured({
        orgId, taskId: null, maxCostVnd: 3000, config: src.cfg, toolName: "a12_audit", schema: Verdict, routeOverride: A12_ROUTES, tier: "strong", noCache: true,
        instructions: "Kiểm soát độc lập nhiệm vụ dưới đây theo SOP và dữ liệu gốc. Kết luận PASS/REVISE/BLOCK.",
        data: { nhiem_vu: src.w, nhat_ky_trang_thai: src.log, sop: sopById(src.w.sop_id) ?? "không tìm thấy SOP", ngan_sach_da_duyet: src.budgets, chi_quang_cao_theo_ngay_14_ngay: src.adDaily,
          ghi_chu_nguon: "Trần ads:* trong ngan_sach_da_duyet chỉ dùng limit_amount; cột spent/reserved của ads:* không được cập nhật (hệ thống tính chi quảng cáo từ chi_quang_cao_theo_ngay_14_ngay). Không coi spent=0 của ads:* là sai lệch.", luot_kiem_truoc: src.w.a02_rounds },
        mock: opts.mock,
      });
      if (r.mode === "unavailable") reason = r.reason;
      else { v = r.output; cost = r.costVnd; model = r.model; }
    } catch (e) { reason = (e as Error).message.slice(0, 300); }
  }

  const verdict = v?.verdict ?? "UNAVAILABLE";
  const rounds = Math.min(2, Number(src.w.a02_rounds) + (v ? 1 : 0));
  const to = nextState(verdict, { requires_ceo: src.w.requires_ceo, a02_rounds: Number(src.w.a02_rounds) });
  return withOrg(ctx, async (c) => {
    const notify = !v || v.notify_ceo || ["high", "critical"].includes(v.severity) || verdict === "BLOCK";
    const f = (await c.query(
      `insert into kmc.audit_findings (org_id, work_item_id, subject, verdict, severity, findings, checked_sources, model, cost_vnd, notify_ceo, created_by)
       values ($1,$2,'work_item',$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [orgId, workItemId, verdict, v?.severity ?? "medium", JSON.stringify(v?.findings ?? [{ van_de: "Không kiểm soát được", can_cu: reason, cach_sua: "CEO quyết hoặc chờ A02 khả dụng" }]),
        JSON.stringify(sources), model, cost, notify, ACTOR])).rows[0].id as string;
    await transition(c, workItemId, to, v ? { a02_verdict: v.verdict, a02_rounds: rounds } : {});
    if (notify) await notifyRoles(c, orgId, ["ceo"], "a02_finding", `Kiểm soát độc lập: ${verdict} — ${String(src.w.title).slice(0, 80)}`,
      v ? v.findings.map((x) => `• ${x.van_de}`).join("\n").slice(0, 1500) : `Không kiểm được: ${reason}. Việc chờ anh quyết.`, "/tasks", `a12:${f}`);
    return { verdict, state: to, findingId: f, reason: reason || undefined };
  });
}
