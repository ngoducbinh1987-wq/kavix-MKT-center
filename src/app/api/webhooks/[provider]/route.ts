import { NextResponse } from "next/server";
import { withOrg, withSystem } from "@/lib/db";
import { sha256 } from "@/lib/util";
import { verifyWebhook, rateLimited } from "@/core/webhook";
import { InboundLeadSchema, ingestInboundLead, looksLikeSpam } from "@/core/leads";
import { kickAfterResponse } from "@/worker/kick-after";

const PROVIDERS = new Set(["website_form"]);

/** POST /api/webhooks/:provider — signed inbound events (W06). Idempotent on event_id. Never auto-replies. */
export async function POST(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  if (!PROVIDERS.has(provider)) return NextResponse.json({ error: "UNKNOWN_PROVIDER" }, { status: 404 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (rateLimited(`wh:${provider}:${ip}`)) return NextResponse.json({ error: "RATE_LIMIT" }, { status: 429 });
  const raw = await req.text();
  if (raw.length > 64_000) return NextResponse.json({ error: "TOO_LARGE" }, { status: 413 });
  const v = verifyWebhook(raw, req.headers.get("x-kmc-timestamp"), req.headers.get("x-kmc-signature"), process.env[`WEBHOOK_SECRET_${provider.toUpperCase()}`]);
  if (!v.ok) return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401 });
  const slug = new URL(req.url).searchParams.get("org") ?? process.env.DEFAULT_ORG_SLUG ?? "kavix";
  const orgId: string | null = await withSystem("kmc_web", async (c) => (await c.query("select kmc.org_id_by_slug($1) id", [slug])).rows[0]?.id ?? null);
  if (!orgId) return NextResponse.json({ error: "UNKNOWN_ORG" }, { status: 404 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "BAD_JSON" }, { status: 400 }); }
  const parsed = InboundLeadSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "VALIDATION", message: parsed.error.issues.map((i) => i.path.join(".")).join(",") }, { status: 422 });
  const ctx2 = { orgId, actor: `webhook:${provider}`, role: "kmc_web" as const };
  if (looksLikeSpam(parsed.data)) {
    await withOrg(ctx2, (c) => c.query("insert into kmc.webhook_events (org_id, provider, external_event_id, payload_hash, status) values ($1,$2,$3,$4,'failed') on conflict do nothing", [orgId, provider, parsed.data.event_id, sha256(raw)]));
    return NextResponse.json({ ok: true, ignored: "spam" }, { status: 202 });
  }
  try {
    const r = await withOrg(ctx2, (c) => ingestInboundLead(c, orgId, provider, sha256(raw), parsed.data));
    await withOrg(ctx2, (c) => c.query("update kmc.integrations set health = 'ok', last_sync_at = now(), last_error = null, mode = case when mode = 'disabled' then 'read' else mode end where provider = $1", [provider]));
    kickAfterResponse();
    return NextResponse.json({ ok: true, duplicate: r.duplicate, merged: r.merged });
  } catch (e) {
    console.error("[webhook]", e instanceof Error ? e.message : e);
    await withOrg(ctx2, (c) => c.query("insert into kmc.dead_letters (org_id, source_type, source_id, reason, payload) values ($1,'webhook',gen_random_uuid(),$2,$3)", [orgId, String((e as Error).message).slice(0, 300), JSON.stringify({ event_id: parsed.data.event_id })])).catch(() => undefined);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 }); // sender retries; event_id makes the retry idempotent
  }
}
