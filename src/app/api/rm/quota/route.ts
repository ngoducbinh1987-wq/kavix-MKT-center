import { NextResponse } from "next/server";
import { defaultOrg } from "@/v3/auth";
import { withOrg } from "@/lib/db";
import { AppError } from "@/lib/util";
import { ingestQuota, verifySignature, MAX_BODY } from "@/rm/ingest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Bộ thu statusLine (deploy/rm/kmc-statusline.mjs) gửi số đo Max. Chữ ký HMAC + chống phát lại; chỉ ghi được bảng số đo. */
export async function POST(req: Request) {
  const body = (await req.text()).slice(0, MAX_BODY + 1);
  const bad = verifySignature(process.env.RM_QUOTA_INGEST_SECRET, { ts: req.headers.get("x-kmc-ts"), nonce: req.headers.get("x-kmc-nonce"), sig: req.headers.get("x-kmc-sig") }, body);
  if (bad) return NextResponse.json({ ok: false, error: bad }, { status: 401 });
  const orgId = await defaultOrg();
  if (!orgId) return NextResponse.json({ ok: false, error: "UNKNOWN_ORG" }, { status: 404 });
  try {
    const r = await withOrg({ orgId, actor: "system:rm-quota", role: "kmc_worker" }, (c) => ingestQuota(c, orgId, req.headers.get("x-kmc-nonce")!, body));
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    const code = e instanceof AppError ? e.code : "ERROR";
    return NextResponse.json({ ok: false, error: code }, { status: code === "REPLAY" ? 409 : 400 });
  }
}
