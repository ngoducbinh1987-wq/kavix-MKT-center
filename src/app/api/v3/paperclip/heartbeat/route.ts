import { NextResponse } from "next/server";
import { z } from "zod";
import { bearerOk, defaultOrg } from "@/v3/auth";
import { handleHeartbeat } from "@/v3/paperclip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.object({ agentId: z.string().min(1).max(80), runId: z.string().min(1).max(80), context: z.record(z.string(), z.unknown()).nullish() });

/** Paperclip HTTP adapter → một nhịp của một vị trí. Lỗi nghiệp vụ trả 200 (đã ghi nhật ký) để Paperclip không gọi dồn; lỗi quyền trả 401. */
export async function POST(req: Request) {
  if (!bearerOk(req.headers.get("authorization"), process.env.V3_PAPERCLIP_TOKEN)) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const raw = await req.text();
  if (raw.length > 256_000) return NextResponse.json({ error: "TOO_LARGE" }, { status: 413 });
  let j: unknown;
  try { j = JSON.parse(raw); } catch { return NextResponse.json({ error: "BAD_JSON" }, { status: 400 }); }
  const p = Body.safeParse(j);
  if (!p.success) return NextResponse.json({ error: "VALIDATION" }, { status: 422 });
  const orgId = await defaultOrg();
  if (!orgId) return NextResponse.json({ error: "UNKNOWN_ORG" }, { status: 404 });
  const ctx = p.data.context ?? {};
  const issueId = [ctx.issueId, ctx.taskId].find((x): x is string => typeof x === "string" && x.length > 0) ?? null;
  return NextResponse.json(await handleHeartbeat(orgId, { agentId: p.data.agentId, runId: p.data.runId, issueId }));
}
