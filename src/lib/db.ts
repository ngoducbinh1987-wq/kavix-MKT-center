import { Pool, type PoolClient } from "pg";

declare global {
  var __kmcPool: Pool | undefined;
}

export function getPool(): Pool {
  if (!globalThis.__kmcPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalThis.__kmcPool = new Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX ?? 8) });
  }
  return globalThis.__kmcPool;
}

export type DbRole = "kmc_web" | "kmc_worker";
export interface OrgCtx {
  orgId: string;
  actor: string; // user:<uuid> | agent:A04 | system:worker | webhook:<provider>
  role?: DbRole;
}

/** Run fn inside one transaction with RLS context (app.org_id) and a least-privilege DB role. */
export async function withOrg<T>(ctx: OrgCtx, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const role = ctx.role ?? "kmc_web";
  const c = await getPool().connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${role}`);
    await c.query("select set_config('app.org_id', $1, true), set_config('app.actor', $2, true)", [ctx.orgId, ctx.actor]);
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** No org context: only SECURITY DEFINER functions are reachable (RLS hides every table). */
export async function withSystem<T>(role: DbRole, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await getPool().connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${role}`);
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

export async function closePool() {
  if (globalThis.__kmcPool) {
    await globalThis.__kmcPool.end();
    globalThis.__kmcPool = undefined;
  }
}
