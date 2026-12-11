import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAction, db } from "@/lib/session";
import { examSummary, startExam } from "@/v32/exam";

/** GET ?batch=… → bảng điểm thi tuyển A01. POST {batch, cases?, contestants?} → tạo đợt thi (chỉ quản trị). */
export async function GET(req: Request) {
  let u;
  try { u = await requireAction("report.read"); } catch { return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 }); }
  const batch = new URL(req.url).searchParams.get("batch") ?? "";
  if (!/^[a-z0-9._-]{3,60}$/i.test(batch)) return NextResponse.json({ error: "batch?" }, { status: 400 });
  return NextResponse.json(await db(u, (c) => examSummary(c, batch)), { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  let u;
  try { u = await requireAction("integration.manage"); } catch { return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 }); }
  const p = z.object({ batch: z.string().regex(/^[a-z0-9._-]{3,60}$/i), cases: z.array(z.string().max(10)).max(80).optional(), contestants: z.array(z.enum(["a01", "legacy", "direct"])).min(1).max(3).optional() }).safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "INVALID" }, { status: 400 });
  const n = await db(u, (c) => startExam(c, u.orgId, { batch: p.data.batch, caseIds: p.data.cases, contestants: p.data.contestants, by: `user:${u.userId}` }));
  return NextResponse.json({ created: n });
}
