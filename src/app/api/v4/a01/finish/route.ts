import { NextResponse } from "next/server";
import { bearerOk, defaultOrg } from "@/v3/auth";
import { finishRun, RunFinish } from "@/v4/a01_api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Kết thúc một lượt chạy A01: đóng phiên, ghi sổ (gói Max: 0 đ chi phí biên, token nếu có). */
export async function POST(req: Request) {
  if (!bearerOk(req.headers.get("authorization"), process.env.V4_A01_TOKEN)) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  let j: unknown;
  try { j = await req.json(); } catch { return NextResponse.json({ error: "BAD_JSON" }, { status: 400 }); }
  const p = RunFinish.safeParse(j);
  if (!p.success) return NextResponse.json({ error: "VALIDATION" }, { status: 422 });
  const orgId = await defaultOrg();
  if (!orgId) return NextResponse.json({ error: "UNKNOWN_ORG" }, { status: 404 });
  return NextResponse.json(await finishRun(orgId, p.data));
}
