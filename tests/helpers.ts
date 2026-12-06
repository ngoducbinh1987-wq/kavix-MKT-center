import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import http from "node:http";
import { Client } from "pg";
import { closePool, withOrg } from "@/lib/db";
import { hashPassword } from "@/lib/auth-core";
import { seed } from "../scripts/seed";
import { runOnce } from "@/worker/runner";

export async function resetDb() {
  await closePool();
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  await c.query("drop schema if exists kmc cascade; drop schema if exists kmc_meta cascade;");
  for (const f of readdirSync(join(process.cwd(), "db/migrations")).filter((x) => x.endsWith(".sql")).sort()) {
    await c.query(readFileSync(join(process.cwd(), "db/migrations", f), "utf8"));
  }
  await c.end();
  const orgId = await seed(process.env.DATABASE_URL!, { quiet: true });
  return orgId;
}

/** Direct owner connection running as kmc_definer (test fixtures only). */
export async function asDefiner<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query("begin");
    await c.query("set local role kmc_definer");
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    await c.end();
  }
}

/** Table-owner connection with org context (for fixture operations the app roles are not allowed to do). */
export async function asOwner<T>(orgId: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query("select set_config('app.org_id', $1, false)", [orgId]);
    return await fn(c);
  } finally {
    await c.end();
  }
}

export async function makeUser(orgId: string, email: string, role: string, extra: { provinces?: string[]; salesLead?: boolean } = {}) {
  const hash = await hashPassword("Test-password-123");
  return asDefiner(async (c) =>
    (await c.query(
      "insert into kmc.users (org_id, email, full_name, role, password_hash, provinces, is_sales_lead) values ($1,$2,$3,$4,$5,$6,$7) returning id",
      [orgId, email, email.split("@")[0], role, hash, extra.provinces ?? [], extra.salesLead ?? false],
    )).rows[0].id as string,
  );
}

export const ctxOf = (orgId: string, actor = "system:test") => ({ orgId, actor });
export const q = <T = Record<string, unknown>>(orgId: string, sql: string, params: unknown[] = []) =>
  withOrg(ctxOf(orgId), async (c) => (await c.query(sql, params)).rows as T[]);

export async function drain(max = 50) {
  let n = 0;
  while (n < max && (await runOnce())) n++;
  return n;
}

export async function approveBudget(orgId: string, limit = 1_000_000) {
  await withOrg(ctxOf(orgId), async (c) => {
    for (const scope of ["ai:day", "ai:month", "ai:agent:A01:day", "ai:agent:A02:day", "ai:agent:A03:day", "ai:agent:A04:day", "ai:agent:A07:day", "ai:agent:A10:day"]) {
      await c.query(
        `insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by) values ($1,$2,$3,kmc.budget_period($2),'user:test-ceo')
         on conflict (org_id, scope, period_start) do update set limit_amount = excluded.limit_amount, approved_by = excluded.approved_by`,
        [orgId, scope, limit],
      );
    }
  });
}

export interface FakeServer {
  url: string;
  hits: { method: string; path: string; body: string; headers: http.IncomingHttpHeaders }[];
  close(): Promise<void>;
}

export async function fakeServer(handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse, hit: number) => void | Promise<void>): Promise<FakeServer> {
  const hits: FakeServer["hits"] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      hits.push({ method: req.method ?? "", path: req.url ?? "", body, headers: req.headers });
      void handler(req, body, res, hits.length);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    hits,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

export function anthropicReply(input: unknown, usage = { input_tokens: 1200, output_tokens: 300 }) {
  return JSON.stringify({ id: "msg_test", type: "message", role: "assistant", content: [{ type: "tool_use", id: "tu_1", name: "x", input }], usage });
}
