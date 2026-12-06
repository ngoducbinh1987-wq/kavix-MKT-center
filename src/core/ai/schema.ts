import { z } from "zod";

/** Standard agent output contract (spec "Output chuẩn"). Every handler returns this shape. */
export const EvidenceSchema = z.object({
  source_ref: z.string().min(1),
  captured_at: z.string().min(1),
  fact: z.string().min(1),
  confidence: z.number().min(0).max(1),
  is_inference: z.boolean().default(false),
});

export const ProposedActionSchema = z.object({
  type: z.string(),
  description: z.string(),
  owner_role: z.string().optional(),
  due_in_hours: z.number().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

export const AgentOutputSchema = z.object({
  status: z.enum(["succeeded", "needs_review", "blocked", "failed"]),
  summary: z.string(),
  artifacts: z.array(z.object({ kind: z.string(), title: z.string(), ref: z.string().optional(), body: z.unknown().optional() })).default([]),
  evidence: z.array(EvidenceSchema).default([]),
  claim_ids: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
  missing_inputs: z.array(z.string()).default([]),
  proposed_actions: z.array(ProposedActionSchema).default([]),
});
export type AgentOutput = z.infer<typeof AgentOutputSchema>;

/** Actions an agent may PROPOSE. Proposals are stored only; nothing is executed from model output. */
export const PROPOSABLE_ACTIONS = new Set(["create_task", "request_approval", "flag_for_review", "assign_sales", "update_brief"]);

export function sanitizeProposals(out: AgentOutput): AgentOutput {
  const kept = [];
  const warnings = [...out.warnings];
  for (const a of out.proposed_actions) {
    if (PROPOSABLE_ACTIONS.has(a.type)) kept.push(a);
    else warnings.push(`Đã chặn đề xuất hành động không nằm trong allowlist: "${a.type}"`);
  }
  return { ...out, proposed_actions: kept, warnings };
}

/** Notification text for a task that needs a person: what happened, what the agent proposes, what is still missing. */
export function notificationBody(out: Pick<AgentOutput, "summary" | "proposed_actions" | "missing_inputs">): string {
  const parts = [out.summary];
  if (out.proposed_actions.length) parts.push("", "Đề xuất:", ...out.proposed_actions.slice(0, 6).map((a, i) => `${i + 1}. ${a.description}`));
  if (out.missing_inputs.length) parts.push("", "Cần bổ sung:", ...out.missing_inputs.slice(0, 6).map((m) => `- ${m}`));
  return parts.join("\n").slice(0, 3000);
}
