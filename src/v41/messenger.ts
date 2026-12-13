/* KMC 4.1 — Messenger cho Sales Inbox.
   - Đọc: dùng lại metaPageConversations (V4, chỉ đọc). Mỗi tin của khách → sales_messages (chống trùng theo mã tin Meta); tin trang gửi
     ngoài KMC → coi như Sales đã tiếp quản. Gắn hội thoại với lead CRM do V4 tạo (webhook_events meta_msg:<id>).
   - Gửi: Send API, messaging_type RESPONSE (chỉ trong 24 giờ từ tin cuối của khách — DB đã chặn ngoài cửa sổ).
     Chỉ bộ gửi outbox gọi hàm này, sau khi kiểm lại kmc.sales_assert_sendable trong cùng giao dịch. */
import type { PoolClient } from "pg";
import { META_VERSION, metaPageToken, type MetaAdsConfig } from "@/v31/ads/meta";
import { metaPageConversations, type InboxConversation } from "@/v31/ads/meta_inbox";
import { upsertConversation, ingestInbound, ingestPageOutbound } from "./inbox";

type Fetch = typeof fetch;

export async function recordConversation(c: PoolClient, orgId: string, cv: InboxConversation, pageId: string) {
  const customer = cv.participants?.data.find((p) => p.id !== pageId);
  if (!customer) return { messages: 0 };
  const lead = (await c.query("select result_ref from kmc.webhook_events where provider = 'meta_messenger' and external_event_id = $1", [`meta_msg:${cv.id}`.slice(0, 120)])).rows[0]?.result_ref ?? null;
  const conv = await upsertConversation(c, orgId, { channel: "messenger", externalThreadId: cv.id, customerExtId: customer.id, displayName: customer.name ?? null, leadId: lead });
  let n = 0;
  const msgs = [...(cv.messages?.data ?? [])].sort((a, b) => a.created_time.localeCompare(b.created_time));
  for (const m of msgs) {
    const text = (m.message ?? "").trim();
    if (m.from?.id && m.from.id !== pageId) { if (text && (await ingestInbound(c, orgId, conv.id, { externalMsgId: m.id, body: text, platformAt: m.created_time })).inserted) n++; }
    else if (m.from?.id === pageId) { if ((await ingestPageOutbound(c, orgId, conv.id, { externalMsgId: m.id, body: text || "(tệp/ảnh)", platformAt: m.created_time })).inserted) n++; }
  }
  return { conversationId: conv.id, messages: n };
}

/** Đồng bộ hộp thư → Sales Inbox. Chỉ đọc Meta, chỉ ghi bảng Sales (không gửi gì). */
export async function syncSalesInbox(c: PoolClient, orgId: string, cfg: MetaAdsConfig, since: Date, f: Fetch = fetch) {
  const convs = await metaPageConversations(cfg, since, f);
  let messages = 0;
  for (const cv of convs) messages += (await recordConversation(c, orgId, cv, cfg.pageId!)).messages;
  return { conversations: convs.length, messages };
}

export class UnknownSendOutcome extends Error {}

/** Gửi 1 tin văn bản. Lỗi mạng/timeout sau khi đã gửi yêu cầu = kết quả không rõ → không gửi lại mù, đối chiếu hộp thư trước. */
export async function sendMessenger(cfg: MetaAdsConfig, psid: string, text: string, f: Fetch = fetch): Promise<{ messageId: string }> {
  const token = await metaPageToken(cfg, f);
  let res: Response;
  try {
    res = await f(`https://graph.facebook.com/${META_VERSION}/${cfg.pageId}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ recipient: { id: psid }, messaging_type: "RESPONSE", message: { text } }),
    });
  } catch (e) {
    throw new UnknownSendOutcome(`Không rõ đã gửi chưa: ${(e as Error).message}`.slice(0, 300));
  }
  const j = await res.json().catch(() => ({})) as { message_id?: string; error?: { message?: string; code?: number } };
  if (!res.ok || j.error || !j.message_id) {
    if (res.status >= 500) throw new UnknownSendOutcome(`Meta ${res.status}: ${j.error?.message ?? "lỗi máy chủ"}`.slice(0, 300));
    throw new Error(`Meta từ chối gửi: ${j.error?.message ?? res.status}`.slice(0, 300));
  }
  return { messageId: j.message_id };
}

/** Đối chiếu kết quả không rõ: tin trang có cùng nội dung sau thời điểm xếp hàng → đã gửi. */
export async function findSentCopy(cfg: MetaAdsConfig, threadId: string, text: string, after: Date, f: Fetch = fetch): Promise<string | null> {
  const token = await metaPageToken(cfg, f);
  const r = await f(`https://graph.facebook.com/${META_VERSION}/${threadId}?fields=messages.limit(20){id,message,created_time,from}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
  const j = await r.json().catch(() => ({})) as { messages?: { data?: { id: string; message?: string; created_time: string; from?: { id: string } }[] } };
  const hit = (j.messages?.data ?? []).find((m) => m.from?.id === cfg.pageId && (m.message ?? "").trim() === text.trim() && new Date(m.created_time) >= new Date(after.getTime() - 60_000));
  return hit?.id ?? null;
}
