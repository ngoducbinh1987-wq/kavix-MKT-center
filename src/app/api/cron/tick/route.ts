import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { tick } from "@/worker/tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return false; // fail closed when not configured
  const got = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

/** Worker tick. Called every minute by Supabase pg_cron (pg_net) and daily by Vercel Cron as a backstop. */
export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const r = await tick();
  if (r.errors.length) console.error("[tick]", r.errors.join("; "));
  return NextResponse.json({ ok: r.errors.length === 0, ...r });
}
export const POST = GET;
