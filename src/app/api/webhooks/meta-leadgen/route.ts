import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { withOrg, withSystem } from "@/lib/db";
import { sha256 } from "@/lib/util";
import { InboundLeadSchema, ingestInboundLead } from "@/core/leads";
import { metaAdsConfigFromEnv, metaFetchLead, metaLeadToInbound, metaWebhookVerifyToken, verifyMetaSignature } from "@/v31/ads/meta";
import { kickAfterResponse } from "@/worker/kick-after";

/* V3.1 — Facebook Lead Ads → CRM KMC trong vài giây. Meta gọi webhook "leadgen" của trang Kavix Việt Nam.
   GET: xác minh đăng ký (META_WEBHOOK_VERIFY_TOKEN). POST: kiểm chữ ký X-Hub-Signature-256 (META_APP_SECRET),
   đọc lead bằng META_PAGE_TOKEN (leads_retrieval), ghi vào CRM, chống trùng theo mã lead. Không trả lời khách tự động. */

export async function GET(req: Request) {
  const u = new URL(req.url);
  const want = metaWebhookVerifyToken();
  const got = u.searchParams.get("hub.verify_token") ?? "";
  const ok = !!want && want.length === got.length && timingSafeEqual(Buffer.from(want), Buffer.from(got));
  if (u.searchParams.get("hub.mode") === "subscribe" && ok) return new NextResponse(u.searchParams.get("hub.challenge") ?? "", { status: 200 });
  return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
}

type Change = { field?: string; value?: { leadgen_id?: string; page_id?: string; ad_id?: string; adgroup_id?: string; form_id?: string } };

export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 256_000) return NextResponse.json({ error: "TOO_LARGE" }, { status: 413 });
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"))) return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401 });
  let body: { object?: string; entry?: { id?: string; changes?: Change[] }[] };
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "BAD_JSON" }, { status: 400 }); }
  const cfg = metaAdsConfigFromEnv();
  const pageId = cfg?.pageId;
  const ids = (body.entry ?? []).flatMap((e) => (e.changes ?? []).filter((ch) => ch.field === "leadgen" && ch.value?.leadgen_id && (!pageId || (ch.value.page_id ?? e.id) === pageId)).map((ch) => ch.value!.leadgen_id!));
  if (!ids.length) return NextResponse.json({ ok: true, leads: 0 });
  if (!cfg) return NextResponse.json({ error: "NOT_CONFIGURED" }, { status: 503 });
  const orgId: string | null = await withSystem("kmc_web", async (c) => (await c.query("select kmc.org_id_by_slug($1) id", [process.env.DEFAULT_ORG_SLUG ?? "kavix"])).rows[0]?.id ?? null);
  if (!orgId) return NextResponse.json({ error: "UNKNOWN_ORG" }, { status: 404 });
  const ctx = { orgId, actor: "webhook:meta_lead_ads", role: "kmc_web" as const };
  let n = 0;
  for (const id of ids.slice(0, 20)) {
    try {
      const lead = await metaFetchLead(cfg, id);
      const parsed = InboundLeadSchema.safeParse(metaLeadToInbound(lead));
      if (!parsed.success) throw new Error(`Lead Meta ${id} sai dữ liệu: ${parsed.error.issues.map((i) => i.path.join(".")).join(",")}`);
      await withOrg(ctx, (c) => ingestInboundLead(c, orgId, "meta_lead_ads", sha256(JSON.stringify(lead)), parsed.data, { platform: "meta", campaign_id: lead.campaign_id ?? null }));
      n++;
    } catch (e) {
      // Không trả lỗi cho Meta với lead hỏng (tránh gửi lại mãi); ghi vào hàng lỗi để xử lý.
      await withOrg(ctx, (c) => c.query("insert into kmc.dead_letters (org_id, source_type, source_id, reason, payload) values ($1,'webhook',gen_random_uuid(),$2,$3)",
        [orgId, String((e as Error).message).slice(0, 300), JSON.stringify({ leadgen_id: id })])).catch(() => undefined);
    }
  }
  if (n) await withOrg(ctx, (c) => c.query("update kmc.integrations set health = 'ok', last_sync_at = now(), last_error = 'Lead Ads → CRM', mode = 'read' where provider = 'facebook'")).catch(() => undefined);
  kickAfterResponse();
  return NextResponse.json({ ok: true, leads: n });
}
