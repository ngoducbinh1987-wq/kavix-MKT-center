/* KMC V3.2 Native — A01 nhận việc CEO giao (W10:plan): Claude dùng nguyên bản + ngữ cảnh đầy đủ + công cụ thật.
   Trả null khi chưa bật (org_settings.a01_brain.enabled) → research_director.a01Plan chạy cách cũ (đã sửa lỗi nhầm quảng cáo thành SEO). */
import { out, saveArtifact, type HandlerCtx } from "@/agents/ctx";
import type { AgentOutput } from "@/core/ai/schema";
import { openAssignment } from "@/core/ceo-assignments";
import { brainSettings } from "./settings";
import { runA01, evidenceLines, NATIVE_VERSION } from "./native";

export async function a01BrainPlan(h: HandlerCtx): Promise<AgentOutput | null> {
  const s = await h.db(brainSettings);
  if (!s.enabled) return null;
  const text = String(h.task.input_json.request ?? "").slice(0, 4000);
  const threadId = typeof h.task.input_json.thread_id === "string" ? h.task.input_json.thread_id : null;
  const r = await runA01(h, { mode: "assign", request: text, threadId });
  // Việc giao Agent và phiếu duyệt: báo cáo nhận việc tự liệt kê (kèm link, hạn). Ở đây chỉ thêm các việc khác có bằng chứng.
  const ev = evidenceLines(r.evidence.filter((e) => !e.rootId && !e.approvalId));
  const lines = [...r.reply.split("\n"), ...(ev.length ? ["", ...ev] : [])];
  const full = [...r.reply.split("\n"), "", ...evidenceLines(r.evidence)];
  const runs = r.evidence.filter((e) => e.rootId && e.status === "done").map((e) => ({ rootId: e.rootId!, workflowId: e.workflowId!, params: {} as Record<string, unknown> }));
  const approvals = r.evidence.filter((e) => e.approvalId).map((e) => ({ id: e.approvalId!, description: e.detail, workflowId: e.workflowId }));
  await h.db(async (c) => {
    await saveArtifact(c, h, "a01_native", "A01 — phân tích và hành động", { version: NATIVE_VERSION, model: r.model, turns: r.turns, cost_vnd: r.costVnd, stop: r.stop, reply: r.reply, evidence: r.evidence,
      tools: r.trace.map((x) => ({ name: x.name, input: x.input, ok: x.ok, ms: x.ms, result: x.result.slice(0, 1500) })) });
    await openAssignment(c, h.orgId, h.task.id, { request: text, runs, approvals, clarifications: [], notes: [], warnings: [], expert: lines });
  });
  return out({ status: "succeeded", summary: full.join("\n").slice(0, 3800), warnings: r.trace.filter((x) => !x.ok).map((x) => `${x.name}: ${x.result.slice(0, 200)}`) });
}
