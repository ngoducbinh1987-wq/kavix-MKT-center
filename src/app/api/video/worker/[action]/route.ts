import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { bearerOk, defaultOrg } from "@/v3/auth";
import { AppError } from "@/lib/util";
import { workerAction } from "@/video/worker_api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Cửa API của Video Worker (VPS). Mã VIDEO_WORKER_TOKEN (≥ 32 ký tự); thiếu mã → cửa đóng. */
export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  if (!bearerOk(req.headers.get("authorization"), process.env.VIDEO_WORKER_TOKEN)) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "BAD_JSON" }, { status: 400 }); }
  const orgId = await defaultOrg();
  if (!orgId) return NextResponse.json({ error: "UNKNOWN_ORG" }, { status: 404 });
  try {
    return NextResponse.json(await workerAction(orgId, (await params).action, body));
  } catch (e) {
    if (e instanceof ZodError) return NextResponse.json({ error: "VALIDATION", issues: e.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422 });
    if (e instanceof AppError) return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
    throw e;
  }
}
