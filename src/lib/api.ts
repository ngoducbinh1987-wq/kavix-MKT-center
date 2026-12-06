import "server-only";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError } from "./util";
import { audit } from "./audit";
import type { SessionUser } from "./auth-core";

/** JSON route wrapper: maps AppError → HTTP status, audits denials in a separate transaction, hides internals. */
export function apiHandler<A extends unknown[]>(fn: (...a: A) => Promise<unknown>) {
  return async (...a: A) => {
    try {
      const out = await fn(...a);
      return NextResponse.json(out ?? { ok: true });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function errorResponse(e: unknown) {
  if (e instanceof AppError) return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
  if (e instanceof ZodError) return NextResponse.json({ error: "VALIDATION", message: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 422 });
  console.error("[api] unexpected", e instanceof Error ? e.message : e);
  return NextResponse.json({ error: "INTERNAL", message: "Lỗi hệ thống" }, { status: 500 });
}

/** Record a denied action (the business transaction was rolled back, so this is written separately). */
export async function auditDenied(u: SessionUser, e: unknown) {
  if (e instanceof AppError && (e.status === 403 || e.status === 409)) {
    const d = (e.detail ?? {}) as { audit?: string; target?: string };
    await audit({ orgId: u.orgId, actor: `user:${u.userId}` }, d.audit ?? "action", "action", d.target ?? null, "denied", { code: e.code }).catch(() => undefined);
  }
}
