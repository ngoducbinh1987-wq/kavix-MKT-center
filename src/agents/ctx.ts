import type { PoolClient } from "pg";
import type { AgentConfigRow, GenerateInput, GenerateResult } from "@/core/ai/gateway";
import type { AgentOutput } from "@/core/ai/schema";
import { hashJson } from "@/lib/util";

export interface TaskRow {
  id: string;
  org_id: string;
  root_id: string;
  parent_id: string | null;
  workflow_id: string | null;
  step_key: string | null;
  agent_id: string;
  title: string;
  objective: string;
  input_json: Record<string, unknown>;
  max_cost_vnd: string | number;
  qa_rounds: number;
  attempts: number;
  max_attempts: number;
  owner_user_id: string | null;
  created_by: string;
  campaign_id: string | null;
  idempotency_key: string;
  due_at: Date;
}

export interface Usage {
  calls: number;
  cacheHits: number;
  escalations: number;
  real: number;
  mock: number;
  provider: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  costVnd: number;
  requestIds: string[];
}

export interface HandlerCtx {
  task: TaskRow;
  config: AgentConfigRow;
  orgId: string;
  actor: string;
  db<T>(fn: (c: PoolClient) => Promise<T>): Promise<T>;
  llm<T>(a: Omit<GenerateInput<T>, "orgId" | "taskId" | "maxCostVnd" | "config">): Promise<GenerateResult<T>>;
  usage: Usage;
  checkpoint(): Promise<void>;
}

export type Handler = (h: HandlerCtx) => Promise<AgentOutput>;

export function out(p: Partial<AgentOutput> & Pick<AgentOutput, "status" | "summary">): AgentOutput {
  return { artifacts: [], evidence: [], claim_ids: [], warnings: [], missing_inputs: [], proposed_actions: [], ...p };
}

/** Save an artifact row (used to pass results between DAG steps). */
export async function saveArtifact(c: PoolClient, h: HandlerCtx, kind: string, title: string, body: unknown): Promise<string> {
  const r = await c.query(
    "insert into kmc.artifacts (org_id, task_id, kind, title, body, hash, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id",
    [h.orgId, h.task.id, kind, title, JSON.stringify(body), hashJson(body), h.actor],
  );
  return r.rows[0].id;
}

/** Latest artifact of a kind produced inside the same workflow run (root) or its parent run. */
export async function runArtifact<T = Record<string, unknown>>(c: PoolClient, h: HandlerCtx, kind: string): Promise<{ id: string; body: T; hash: string } | null> {
  const r = await c.query(
    `select a.id, a.body, a.hash from kmc.artifacts a join kmc.tasks t on t.id = a.task_id
      where t.root_id = $1 and a.kind = $2 order by a.created_at desc limit 1`,
    [h.task.root_id, kind],
  );
  return r.rows[0] ?? null;
}

export async function notifyRoles(c: PoolClient, orgId: string, roles: string[], kind: string, title: string, body: string, link: string, dedupe: string) {
  await c.query(
    `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
     select $1, u.id, $3, $4, $5, $6, $7 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = any($2)
     on conflict do nothing`,
    [orgId, roles, kind, title, body, link, dedupe],
  );
}

/** Optional AI features (cost control). Defaults: only the steps where AI adds real value are on. */
export interface AiFeatures { brief_outline: boolean; ceo_narrative: boolean; qa_ai_review: boolean }
export async function aiFeatures(c: PoolClient): Promise<AiFeatures> {
  const v = (await c.query("select value from kmc.org_settings where key = 'ai_features'")).rows[0]?.value ?? {};
  return { brief_outline: v.brief_outline === true, ceo_narrative: v.ceo_narrative === true, qa_ai_review: v.qa_ai_review !== false };
}

/** A task is "non-urgent" (eligible for the cheaper Batch API) when its deadline is more than 12 hours away. */
/** Batch (cheaper, may take hours) only for background work. Anything the CEO asked for or approved runs now. */
export const nonUrgent = (h: HandlerCtx) => (h.task.input_json as { priority?: string } | null)?.priority !== "ceo" && new Date(h.task.due_at).getTime() - Date.now() > 12 * 3600_000;
