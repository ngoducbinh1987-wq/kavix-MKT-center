/* KMC V3.2 — A01 nhận việc CEO giao (W10:plan) bằng bộ não mới.
   Trả null khi bộ não chưa bật hoặc AI không gọi được → research_director.a01Plan chạy cách cũ (đã sửa lỗi nhầm quảng cáo thành SEO). */
import { out, saveArtifact, type HandlerCtx } from "@/agents/ctx";
import type { AgentOutput } from "@/core/ai/schema";
import { openAssignment } from "@/core/ceo-assignments";
import { brainSettings, checkPlan, executePlan, renderBrief, rememberDecisions, think, BRAIN_VERSION } from "./brain";

export async function a01BrainPlan(h: HandlerCtx): Promise<AgentOutput | null> {
  const s = await h.db(brainSettings);
  if (!s.enabled) return null;
  const text = String(h.task.input_json.request ?? "").slice(0, 3000);
  const threadId = typeof h.task.input_json.thread_id === "string" ? h.task.input_json.thread_id : null;
  const t = await think(h, text);
  if (!t.plan) return null;
  const plan = t.plan;
  const checked = await h.db((c) => checkPlan(c, plan, text, t.ctx._status));
  const ev = await h.db((c) => executePlan(c, h, checked.steps, { request: text, threadId }));
  await h.db((c) => rememberDecisions(c, h.orgId, h.task.id, text, plan, ev));
  const lines = renderBrief(plan, ev, checked.warnings);
  const runs = ev.filter((e) => e.rootId && e.status === "done").map((e) => ({ rootId: e.rootId!, workflowId: e.workflowId!, params: {} as Record<string, unknown> }));
  const approvals = ev.filter((e) => e.approvalId).map((e) => ({ id: e.approvalId!, description: e.detail, workflowId: e.workflowId }));
  await h.db(async (c) => {
    await saveArtifact(c, h, "a01_brain", "A01 — phân tích và quyết định", { version: BRAIN_VERSION, model: t.model, complexity: t.complexity, domains: t.domains, plan, checked: checked.steps.map((x) => ({ cap: x.cap.id, verdict: x.verdict, reason: x.reason, params: x.params })), evidence: ev, warnings: checked.warnings });
    await openAssignment(c, h.orgId, h.task.id, { request: text, runs, approvals, clarifications: [], notes: [], warnings: [], expert: lines });
  });
  const acted = ev.filter((e) => ["done", "approval", "human", "duplicate"].includes(e.status)).length;
  return out({
    status: acted || plan.loai !== "giao_viec" ? "succeeded" : "needs_review",
    summary: lines.join("\n").slice(0, 3800),
    warnings: [...checked.warnings, ...ev.filter((e) => e.status === "failed").map((e) => e.detail)],
    artifacts: [{ kind: "dag_plan", title: "Kế hoạch A01", body: { model: t.model, steps: checked.steps.map((x) => ({ cap: x.cap.id, verdict: x.verdict })) } }],
  });
}
