import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { tick } from "@/worker/tick";
import { withSystem } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Accept the CRON_SECRET env var (Vercel Cron) or the token generated inside the database (Supabase pg_cron). */
async function authorized(req: NextRequest): Promise<boolean> {
  const got = req.headers.get("authorization") ?? "";
  if (!got.startsWith("Bearer ") || got.length > 300) return false;
  const secret = process.env.CRON_SECRET;
  if (secret && secret.length >= 32) {
    const want = `Bearer ${secret}`;
    if (got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want))) return true;
  }
  const token = got.slice(7);
  if (token.length < 32) return false;
  try {
    return await withSystem("kmc_web", async (c) => (await c.query("select kmc.cron_token_ok($1) ok", [token])).rows[0].ok === true);
  } catch {
    return false; // fail closed
  }
}

/** Worker tick. Called every minute by Supabase pg_cron (pg_net); Vercel Cron (daily) works only when CRON_SECRET is set. */
export async function GET(req: NextRequest) {
  if (!(await authorized(req))) return NextResponse.json({ ok: false }, { status: 401 });
  const r = await tick();
  if (r.errors.length) console.error("[tick]", r.errors.join("; "));
  return NextResponse.json({ ok: r.errors.length === 0, ...r });
}
export const POST = GET;
