import type { PoolClient } from "pg";
import { withOrg } from "./db";

export interface AuditCtx {
  orgId: string;
  actor: string;
}

/** Append-only audit entry. Pass a client to write inside the caller's transaction. */
export async function audit(
  ctx: AuditCtx,
  action: string,
  targetType: string | null,
  targetId: string | null,
  result: "ok" | "denied" | "error" = "ok",
  detail: Record<string, unknown> = {},
  client?: PoolClient,
) {
  const sql = "insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, result, detail) values ($1,$2,$3,$4,$5,$6,$7)";
  const params = [ctx.orgId, ctx.actor, action, targetType, targetId, result, JSON.stringify(redact(detail))];
  if (client) await client.query(sql, params);
  else await withOrg({ orgId: ctx.orgId, actor: ctx.actor, role: "kmc_worker" }, (c) => c.query(sql, params));
}

const SECRET_KEYS = /pass|secret|token|key|authorization|cookie/i;
export function redact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, SECRET_KEYS.test(k) ? "[redacted]" : redact(x)]));
  }
  if (typeof v === "string") return redactSecretsInText(v);
  return v;
}

/** Strip anything that looks like an API key from free text (logs, prompts, model output). */
export function redactSecretsInText(s: string): string {
  return s
    .replace(/sk-(ant-)?[A-Za-z0-9_-]{16,}/g, "[redacted-key]")
    .replace(/\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g, "[redacted-jwt]")
    .replace(/\b[A-Za-z0-9]{4} [A-Za-z0-9]{4} [A-Za-z0-9]{4} [A-Za-z0-9]{4} [A-Za-z0-9]{4} [A-Za-z0-9]{4}\b/g, "[redacted-wp-app-password]");
}
