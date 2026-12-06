import { NextResponse } from "next/server";
import { withSystem } from "@/lib/db";

export async function GET() {
  try {
    await withSystem("kmc_web", (c) => c.query("select 1"));
    return NextResponse.json({ ok: true, env: process.env.APP_ENV ?? "unknown" });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
