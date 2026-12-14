/* Bộ kết nối ZaChat (https://zachat.vn/docs/tich-hop-crm, đọc 13/12/2026). Đã đối chiếu theo tài liệu, CHƯA chạy với tài khoản thật.
   - Webhook: X-ZaChat-Signature = "sha256=" + hex(HMAC_SHA256(secret, `${X-ZaChat-Timestamp}.${raw}`)), lệch > 5 phút → từ chối.
     Giao ít nhất một lần, có thể trùng → chống trùng theo data.id (tin) và id (sự kiện).
   - message.received (direction in) / message.sent (direction out; source null = gửi từ điện thoại/app ZaChat).
   - account.status_changed: is_online + reason (authorization_revoked | kicked | duplicate_login | restore_failed).
   - Lấy bù: GET /accounts/{id}/threads?cursor=sync_cursor; GET …/threads/{tid}/messages?before=. Link media có hạn → tải ngay.
   Điểm tài liệu chưa nêu rõ (đánh dấu để kiểm khi có tài khoản thật): khung trả về của lookup-phone và của danh sách tin. */
import { hmacHex, safeEqual } from "@/lib/util";
import type { ZaloProvider, ZaloEvent, ZaloMessage, ZaloAccountInfo } from "./provider";

type Fetch = typeof fetch;
interface Cfg { apiKey: string; webhookSecret: string; baseUrl?: string; fetch?: Fetch }

interface ZcMsg {
  id: string | number; account_id: string; thread_id: string | number; is_group?: boolean; direction: "in" | "out";
  sender?: { zalo_id?: string | null; name?: string | null } | null; type?: string | null; text?: string | null;
  media?: { url?: string | null; file_name?: string | null; mime_type?: string | null; file_size?: number | null } | null;
  is_recalled?: boolean; timestamp: number;
}

export function toMessage(d: ZcMsg): ZaloMessage {
  const m = d.media && d.media.url ? { url: d.media.url, fileName: d.media.file_name ?? null, mimeType: d.media.mime_type ?? null, size: d.media.file_size ?? null } : null;
  return {
    id: String(d.id), accountId: String(d.account_id), threadId: String(d.thread_id), isGroup: !!d.is_group, direction: d.direction === "out" ? "out" : "in",
    senderUid: d.sender?.zalo_id ?? null, senderName: d.sender?.name ?? null, type: d.type ?? "text", text: d.text ?? null, media: m,
    at: new Date(Number(d.timestamp)), recalled: !!d.is_recalled,
  };
}

export function verifyZachatSignature(raw: string, ts: string | null, sig: string | null, secret: string, now = Date.now()) {
  if (!secret) return { ok: false, reason: "secret not configured" };
  if (!ts || !sig) return { ok: false, reason: "missing signature headers" };
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > 300) return { ok: false, reason: "timestamp outside 5 minute window" };
  return safeEqual("sha256=" + hmacHex(secret, `${ts}.${raw}`), sig) ? { ok: true } : { ok: false, reason: "bad signature" };
}

export function parseZachat(raw: string): ZaloEvent {
  const j = JSON.parse(raw) as { id: string; event: string; created_at: number; account_id: string; channel?: string; data: Record<string, unknown> };
  const eventId = String(j.id);
  // Chỉ Zalo cá nhân. Zalo OA là kênh khác, không thuộc phạm vi này.
  if (j.channel && j.channel !== "zalo_personal") return { kind: "ignored", eventId, event: `${j.event}:${j.channel}` };
  if (j.event === "message.received" || j.event === "message.sent") return { kind: "message", eventId, message: toMessage(j.data as unknown as ZcMsg) };
  if (j.event === "account.status_changed") {
    const d = j.data as { account_id?: string; is_online?: boolean; reason?: string | null };
    return { kind: "status", eventId, accountId: String(d.account_id ?? j.account_id), online: !!d.is_online, reason: d.reason ?? null, at: new Date(Number(j.created_at)) };
  }
  return { kind: "ignored", eventId, event: j.event };
}

export function zachatProvider(cfg: Cfg): ZaloProvider {
  const base = (cfg.baseUrl ?? "https://api.zachat.vn/api/v1").replace(/\/$/, "");
  const f = cfg.fetch ?? fetch;
  const call = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const r = await f(`${base}${path}`, { ...init, headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json", ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(20_000) });
    const j = await r.json().catch(() => ({})) as T & { error?: { code?: string; message?: string } };
    if (!r.ok) throw new Error(`ZaChat ${r.status}: ${j.error?.code ?? ""} ${j.error?.message ?? ""}`.trim().slice(0, 300));
    return j;
  };
  return {
    name: "zachat",
    qrLinkViaApi: false,
    verifyWebhook: (raw, h, now) => verifyZachatSignature(raw, h.get("x-zachat-timestamp"), h.get("x-zachat-signature"), cfg.webhookSecret, now),
    parseWebhook: parseZachat,
    async listAccounts(): Promise<ZaloAccountInfo[]> {
      const j = await call<{ data: { id: string; zalo_id: string; name?: string; channel?: string; is_online?: boolean }[] }>("/accounts");
      return (j.data ?? []).filter((a) => !a.channel || a.channel === "zalo_personal").map((a) => ({ id: String(a.id), zaloUid: String(a.zalo_id), name: a.name ?? null, online: !!a.is_online }));
    },
    async lookupPhone(accountId, phone) {
      const j = await call<{ data?: { zalo_id?: string; uid?: string }; zalo_id?: string }>(`/accounts/${encodeURIComponent(accountId)}/lookup-phone`, { method: "POST", body: JSON.stringify({ phone }) });
      const uid = j.data?.zalo_id ?? j.data?.uid ?? j.zalo_id ?? null;
      return uid ? String(uid) : null;
    },
    async listThreads(accountId, cursor) {
      const q = new URLSearchParams({ limit: "50" }); if (cursor) q.set("cursor", cursor);
      const j = await call<{ data: { id: string; is_group?: boolean; last_message_at?: number | string | null }[]; next_cursor?: string | null; sync_cursor?: string | null }>(
        `/accounts/${encodeURIComponent(accountId)}/threads?${q}`);
      return {
        threads: (j.data ?? []).map((t) => ({ id: String(t.id), isGroup: !!t.is_group, lastMessageAt: t.last_message_at ? new Date(typeof t.last_message_at === "number" ? t.last_message_at : String(t.last_message_at)) : null })),
        nextCursor: j.next_cursor ?? null, syncCursor: j.sync_cursor ?? null,
      };
    },
    async listMessages(accountId, threadId, before) {
      const q = new URLSearchParams({ limit: "50" }); if (before) q.set("before", before);
      const j = await call<{ data: ZcMsg[]; next_before?: string | null }>(`/accounts/${encodeURIComponent(accountId)}/threads/${encodeURIComponent(threadId)}/messages?${q}`);
      return { messages: (j.data ?? []).map(toMessage), nextBefore: j.next_before ?? null };
    },
    async fetchMedia(url, maxBytes) {
      if (!/^https:\/\//i.test(url)) throw new Error("Link tệp không phải https");
      const r = await f(url, { signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`Tải tệp lỗi ${r.status}`);
      const len = Number(r.headers.get("content-length") ?? 0);
      if (len > maxBytes) return { tooLarge: true as const };
      const b = Buffer.from(await r.arrayBuffer());
      if (b.length > maxBytes) return { tooLarge: true as const };
      return { bytes: b, mimeType: r.headers.get("content-type") };
    },
  };
}
