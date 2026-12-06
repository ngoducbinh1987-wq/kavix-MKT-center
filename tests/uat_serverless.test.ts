import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { withOrg, closePool, connOptions } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, asDefiner } from "./helpers";
import { createWorkflowRun } from "@/core/workflows";
import { login } from "@/lib/auth-core";
import { sha256 } from "@/lib/util";
import { GET as cronTick } from "@/app/api/cron/tick/route";

/** Vercel mode: bounded tick instead of a long-running worker, cron endpoint auth, shared login throttle, TLS options. */

let org: string;
const SECRET = "x".repeat(40);

beforeAll(async () => {
  org = await resetDb();
  await makeUser(org, "ceo@test.vn", "ceo");
});
afterAll(async () => { delete process.env.CRON_SECRET; await closePool(); });

const req = (auth?: string) => new NextRequest("http://localhost/api/cron/tick", { headers: auth ? { authorization: auth } : {} });

describe("Serverless worker", () => {
  it("cron endpoint fails closed: no secret configured / wrong secret → 401", async () => {
    delete process.env.CRON_SECRET;
    expect((await cronTick(req(`Bearer ${SECRET}`))).status).toBe(401);
    process.env.CRON_SECRET = SECRET;
    expect((await cronTick(req("Bearer wrong"))).status).toBe(401);
    expect((await cronTick(req())).status).toBe(401);
    // no Vault locally → DB token check is false (fail closed)
    expect((await cronTick(req(`Bearer ${"y".repeat(64)}`))).status).toBe(401);
  });

  it("one tick runs the whole DAG of a workflow (no long-running process)", async () => {
    process.env.CRON_SECRET = SECRET;
    const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: "test", runKey: "tick-1" }));
    const res = await cronTick(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.tasks).toBeGreaterThan(0);
    const st = await q<{ status: string }>(org, "select status from kmc.tasks where root_id = $1", [run.rootId]);
    expect(st.every((x) => x.status === "succeeded")).toBe(true);
    // idle tick does nothing (no model calls, no tasks)
    const idle = await (await cronTick(req(`Bearer ${SECRET}`))).json();
    expect(idle.tasks).toBe(0);
  });

  it("login throttle is shared through the database (works across instances)", async () => {
    // simulate 5 failures recorded by OTHER instances for this email
    await asDefiner((c) => c.query("insert into kmc.login_failures (key_hash) select $1 from generate_series(1,5)", [sha256("email:ceo@test.vn")]));
    expect(await login("ceo@test.vn", "Test-password-123", "ua", "203.0.113.9")).toBeNull(); // blocked even with the right password
    await asDefiner((c) => c.query("delete from kmc.login_failures"));
    expect(await login("ceo@test.vn", "Test-password-123", "ua", "203.0.113.9")).not.toBeNull();
    // failures are stored as hashes only
    await login("ceo@test.vn", "wrong", "ua", "203.0.113.9");
    const rows = await asDefiner(async (c) => (await c.query("select key_hash from kmc.login_failures")).rows);
    expect(rows.length).toBe(2);
    expect(JSON.stringify(rows)).not.toContain("ceo@test.vn");
  });

  it("TLS: Supabase hosts are encrypted; CA verification when DB_SSL_CA is set; local stays plain", () => {
    expect(connOptions("postgres://u:p@127.0.0.1:5432/db").ssl).toBeUndefined();
    const s = connOptions("postgresql://u:p@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=require");
    expect(s.ssl).toEqual({ rejectUnauthorized: false });
    expect(s.connectionString).not.toContain("sslmode");
    process.env.DB_SSL_CA = "-----BEGIN CERTIFICATE-----\\nAAA\\n-----END CERTIFICATE-----";
    expect(connOptions("postgresql://u:p@db.x.supabase.co:5432/postgres").ssl).toMatchObject({ rejectUnauthorized: true });
    delete process.env.DB_SSL_CA;
  });
});
