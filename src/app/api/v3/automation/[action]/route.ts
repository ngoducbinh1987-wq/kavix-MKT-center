import { NextResponse } from "next/server";
import { withOrg } from "@/lib/db";
import { AppError } from "@/lib/util";
import { bearerOk, defaultOrg } from "@/v3/auth";
import { GET_ACTIONS, POST_ACTIONS } from "@/v3/automation";
import { rateLimited } from "@/core/webhook";
import { kickAfterResponse } from "@/worker/kick-after";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Ctx = { params: Promise<{ action: string }> };
const denied = () => NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

async function guard(req: Request) {
  if (!bearerOk(req.headers.get("authorization"), process.env.V3_AUTOMATION_TOKEN)) return null;
  return defaultOrg();
}

export async function GET(req: Request, ctx: Ctx) {
  const orgId = await guard(req);
  if (!orgId) return denied();
  const fn = GET_ACTIONS[(await ctx.params).action];
  if (!fn) return NextResponse.json({ error: "UNKNOWN_ACTION" }, { status: 404 });
  return NextResponse.json(await withOrg({ orgId, actor: "system:n8n", role: "kmc_worker" }, (c) => fn(c, orgId)));
}

export async function POST(req: Request, ctx: Ctx) {
  const orgId = await guard(req);
  if (!orgId) return denied();
  const name = (await ctx.params).action;
  const fn = POST_ACTIONS[name];
  if (!fn) return NextResponse.json({ error: "UNKNOWN_ACTION" }, { status: 404 });
  if (rateLimited(`n8n:${name}`, 120)) return NextResponse.json({ error: "RATE_LIMIT" }, { status: 429 });
  const raw = await req.text();
  if (raw.length > 4_000_000) return NextResponse.json({ error: "TOO_LARGE" }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "BAD_JSON" }, { status: 400 }); }
  try {
    const r = await withOrg({ orgId, actor: "system:n8n", role: "kmc_worker" }, (c) => fn(c, orgId, body));
    if (name === "trigger") kickAfterResponse();
    return NextResponse.json(r);
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
    console.error("[v3/automation]", name, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
