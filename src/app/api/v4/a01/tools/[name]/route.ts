import { NextResponse } from "next/server";
import { bearerOk, defaultOrg } from "@/v3/auth";
import { runTool, ToolCall } from "@/v4/a01_api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** A01 gọi một công cụ. Lỗi nghiệp vụ trả 200 + ok:false (để Claude tự xử lý); lỗi quyền 401; dữ liệu sai 422. */
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  if (!bearerOk(req.headers.get("authorization"), process.env.V4_A01_TOKEN)) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const raw = await req.text();
  if (raw.length > 128_000) return NextResponse.json({ error: "TOO_LARGE" }, { status: 413 });
  let j: unknown;
  try { j = JSON.parse(raw); } catch { return NextResponse.json({ error: "BAD_JSON" }, { status: 400 }); }
  const p = ToolCall.safeParse(j);
  const { name } = await params;
  if (!p.success || !/^[a-z0-9_]{2,40}$/.test(name)) return NextResponse.json({ error: "VALIDATION" }, { status: 422 });
  const orgId = await defaultOrg();
  if (!orgId) return NextResponse.json({ error: "UNKNOWN_ORG" }, { status: 404 });
  return NextResponse.json(await runTool(orgId, name, p.data));
}
