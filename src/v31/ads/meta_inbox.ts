/* V4 (SOP-06) — Tin nhắn Messenger của trang Kavix Việt Nam → lead CRM.
   Vì sao: chiến dịch "Tin nhắn" tạo hội thoại Messenger, không tạo lead form → webhook leadgen không bắn, CRM 0 lead
   trong khi Meta báo hội thoại/lead (PoC 13/12/2026). Ở đây CHỈ ĐỌC hộp thư (Conversations API, mã trang), không gửi tin.
   Mỗi hội thoại có tin của khách = một lead (event_id meta_msg:<id>, chống trùng ở webhook_events). Có số điện thoại trong
   tin của khách thì ghi số (chuẩn hóa như CRM) để gộp với lead cùng số. Thiếu quyền (pages_messaging) → báo lỗi rõ, không đoán. */
import type { PoolClient } from "pg";
import { createHash } from "node:crypto";
import { ingestInboundLead, InboundLeadSchema } from "@/core/leads";
import { META_VERSION, metaPageToken, type MetaAdsConfig } from "./meta";
import { normalizePhone } from "@/core/dealer/normalize";

type Fetch = typeof fetch;
export interface InboxMessage { id: string; message?: string; created_time: string; from?: { id: string; name?: string } }
export interface InboxConversation { id: string; updated_time: string; participants?: { data: { id: string; name?: string }[] }; messages?: { data: InboxMessage[] } }

export async function metaPageConversations(cfg: MetaAdsConfig, since: Date, f: Fetch = fetch): Promise<InboxConversation[]> {
  if (!cfg.pageId) throw new Error("Chưa có mã trang Facebook");
  const token = await metaPageToken(cfg, f);
  const out: InboxConversation[] = [];
  let url: string | null = `https://graph.facebook.com/${META_VERSION}/${cfg.pageId}/conversations?` + new URLSearchParams({
    platform: "messenger", limit: "50", fields: "id,updated_time,participants,messages.limit(20){id,message,created_time,from}",
  });
  for (let page = 0; url && page < 10; page++) {
    const res: Response = await f(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
    const body = await res.json().catch(() => ({})) as { data?: InboxConversation[]; paging?: { next?: string }; error?: { message?: string; code?: number } };
    if (!res.ok || body.error) {
      const m = body.error?.message ?? `HTTP ${res.status}`;
      throw new Error(/permission|pages_messaging|\(#200\)|\(#10\)/i.test(m) ? `Thiếu quyền đọc tin nhắn trang (pages_messaging): ${m}`.slice(0, 300) : `Meta: ${m}`.slice(0, 300));
    }
    let older = false;
    for (const cv of body.data ?? []) { if (new Date(cv.updated_time) < since) { older = true; break; } out.push(cv); }
    url = older ? null : body.paging?.next ?? null;
  }
  return out;
}

/** Hội thoại → lead (thuần, để kiểm thử). null nếu khách chưa nhắn gì. */
export function conversationToLead(cv: InboxConversation, pageId: string) {
  const customer = cv.participants?.data.find((p) => p.id !== pageId);
  const mine = (cv.messages?.data ?? []).filter((m) => m.from?.id && m.from.id !== pageId && (m.message ?? "").trim())
    .sort((a, b) => a.created_time.localeCompare(b.created_time));
  if (!customer || !mine.length) return null;
  const text = mine.map((m) => m.message!.trim()).join(" | ");
  const phone = (text.match(/(?:\+?84|0)[\s.-]?\d(?:[\s.-]?\d){7,9}/g) ?? []).map((p) => normalizePhone(p)).find(Boolean) ?? null;
  return {
    event_id: `meta_msg:${cv.id}`.slice(0, 120), form: "contact" as const, contact_name: (customer.name ?? "Khách Messenger").slice(0, 120),
    phone, email: null, company_name: null, province: null, need: `Tin nhắn Messenger: ${text}`.slice(0, 2000),
    product_interest: "Cáp tín hiệu PCCC KAVIX", consent: false, utm: { utm_source: "facebook", utm_medium: "messenger" },
    page_url: null, submitted_at: mine[0].created_time,
  };
}

/** Kéo hộp thư từ lần trước (mặc định 3 ngày) → lead. Ghi mốc và lỗi vào org_settings 'meta_inbox'. */
export async function syncMetaInbox(c: PoolClient, orgId: string, cfg: MetaAdsConfig, now = new Date(), f: Fetch = fetch) {
  const st = (await c.query("select value from kmc.org_settings where key = 'meta_inbox'")).rows[0]?.value ?? {};
  const since = st.synced_at ? new Date(new Date(st.synced_at).getTime() - 3600_000) : new Date(now.getTime() - 3 * 86400_000);
  const save = (v: Record<string, unknown>) => c.query(
    `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'meta_inbox',$2,'approved','system:ads')
     on conflict (org_id, key) do update set value = kmc.org_settings.value || excluded.value, updated_at = now()`, [orgId, JSON.stringify(v)]);
  const convs = await metaPageConversations(cfg, since, f); // lỗi: nơi gọi ghi vào meta_inbox.last_error
  let created = 0, merged = 0, skipped = 0;
  for (const cv of convs) {
    const l = conversationToLead(cv, cfg.pageId!);
    const p = l && InboundLeadSchema.safeParse(l);
    if (!p || !p.success) { skipped++; continue; }
    const r = await ingestInboundLead(c, orgId, "meta_messenger", createHash("sha256").update(cv.id + cv.updated_time).digest("hex"), p.data, { platform: "meta", campaign_id: null });
    if (r.duplicate) {
      skipped++;
      // Khách để lại số sau tin đầu: bổ sung số cho lead chưa có số (không ghi đè).
      if (p.data.phone && r.leadId) await c.query("update kmc.leads set contact_phone = $2 where id = $1 and contact_phone is null", [r.leadId, p.data.phone]);
    } else if (r.merged) merged++; else created++;
  }
  await save({ synced_at: now.toISOString(), last_error: null, conversations: convs.length, created, merged });
  return { conversations: convs.length, created, merged, skipped };
}
