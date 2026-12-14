import { NextResponse } from "next/server";
import { withOrg, withSystem } from "@/lib/db";
import { rateLimited } from "@/core/webhook";
import { zaloProvider } from "@/v41/zalo/provider";
import { handleEvent } from "@/v41/zalo/sync";

/** POST /api/webhooks/zalo — sự kiện Zalo cá nhân từ nhà cung cấp (ZaChat). Xác thực chữ ký theo tài liệu nhà cung cấp,
 *  chống trùng theo mã sự kiện + mã tin. Chỉ ghi nhận, không trả lời khách. Lỗi → 500 để nhà cung cấp gửi lại (an toàn nhờ chống trùng). */
export async function POST(req: Request) {
  const p = await zaloProvider();
  if (!p) return NextResponse.json({ error: "ZALO_NOT_CONFIGURED" }, { status: 503 });
  if (rateLimited("wh:zalo", 1200)) return NextResponse.json({ error: "RATE_LIMIT" }, { status: 429 });
  const raw = await req.text();
  if (raw.length > 256_000) return NextResponse.json({ error: "TOO_LARGE" }, { status: 413 });
  const v = p.verifyWebhook(raw, req.headers);
  if (!v.ok) return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401 });
  let ev;
  try { ev = p.parseWebhook(raw); } catch { return NextResponse.json({ error: "BAD_JSON" }, { status: 400 }); }
  const slug = new URL(req.url).searchParams.get("org") ?? process.env.DEFAULT_ORG_SLUG ?? "kavix";
  const orgId: string | null = await withSystem("kmc_web", async (c) => (await c.query("select kmc.org_id_by_slug($1) id", [slug])).rows[0]?.id ?? null);
  if (!orgId) return NextResponse.json({ error: "UNKNOWN_ORG" }, { status: 404 });
  try {
    const r = await withOrg({ orgId, actor: `webhook:zalo_${p.name}`, role: "kmc_web" }, (c) => handleEvent(c, orgId, p, ev, raw));
    return NextResponse.json({ ok: true, duplicate: r.duplicate });
  } catch (e) {
    console.error("[webhook:zalo]", e instanceof Error ? e.message.slice(0, 200) : "error");
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
