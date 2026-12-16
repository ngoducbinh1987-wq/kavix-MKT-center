/* Bộ kết nối cầu nối tự host "kavix-zalo-bridge" (bản fork ZaloCRM, CEO duyệt 16/12/2026). Xem docs/v41/ZALO.md mục "Cầu nối tự host".
   - Cầu nối giữ phiên Zalo (mã hóa AES-GCM) trên VPS Kavix; KMC KHÔNG lưu cookie/phiên, không lưu ảnh QR.
   - Webhook: X-Bridge-Signature = "sha256=" + hex(HMAC_SHA256(secret, `${X-Bridge-Timestamp}.${raw}`)), lệch > 5 phút → từ chối.
     Cầu nối gửi lại tới khi KMC trả 2xx (outbox) → KMC chống trùng theo id sự kiện + mã tin.
   - API KMC → cầu nối: header X-Bridge-Key. Tệp chỉ tải qua cầu nối (link tương đối /api/bridge/files/…), không gửi khóa ra host khác.
   - Liên kết nick: KMC xin QR cho đúng số được cấp; cầu nối kiểm nick vừa quét có sở hữu số đó (tra bằng chính nick) — sai nick thì hủy phiên. */
import { hmacHex, safeEqual } from "@/lib/util";
import type { ZaloProvider, ZaloEvent, ZaloMessage, ZaloAccountInfo, ZaloLinkState } from "./provider";

type Fetch = typeof fetch;
interface Cfg { url: string; apiKey: string; webhookSecret: string; fetch?: Fetch }

interface BrAtt { idx: number; kind: string; name: string | null; mime: string | null; size: number | null; sha256: string | null; status: string; url: string | null }
interface BrMsg {
  message_id: string; account_id: string; own_uid: string | null; thread_id: string; is_group: boolean; direction: "in" | "out";
  msg_id: string; msg_type: string; content_type: string; text: string | null; sender_uid: string | null; sender_name: string | null;
  at: string; backfill?: boolean; attachments?: BrAtt[]; recalled?: boolean;
}

const TYPE: Record<string, string> = { "chat.photo": "photo", "share.file": "file", "chat.voice": "voice", "chat.sticker": "sticker", webchat: "text" };

export function toMessage(d: BrMsg): ZaloMessage {
  const a = (d.attachments ?? []).find((x) => x.status === "stored" && x.url) ?? null;
  const type = TYPE[d.msg_type] ?? (d.msg_type?.startsWith("chat.video") ? "video" : d.content_type || "text");
  return {
    id: String(d.msg_id), accountId: String(d.account_id), threadId: String(d.thread_id), isGroup: !!d.is_group, direction: d.direction === "out" ? "out" : "in",
    senderUid: d.sender_uid ?? null, senderName: d.sender_name ?? null, type, text: d.text ?? null,
    media: a ? { url: a.url, fileName: a.name, mimeType: a.mime, size: a.size } : null,
    at: new Date(d.at), recalled: !!d.recalled,
  };
}

export function verifyBridgeSignature(raw: string, ts: string | null, sig: string | null, secret: string, now = Date.now()) {
  if (!secret) return { ok: false, reason: "secret not configured" };
  if (!ts || !sig) return { ok: false, reason: "missing signature headers" };
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > 300) return { ok: false, reason: "timestamp outside 5 minute window" };
  return safeEqual("sha256=" + hmacHex(secret, `${ts}.${raw}`), sig) ? { ok: true } : { ok: false, reason: "bad signature" };
}

export function parseBridge(raw: string): ZaloEvent {
  const j = JSON.parse(raw) as { id: string; event: string; created_at: string; data: Record<string, unknown> };
  const eventId = String(j.id);
  if (j.event === "message.received" || j.event === "message.sent") return { kind: "message", eventId, message: toMessage(j.data as unknown as BrMsg) };
  if (j.event === "account.status_changed") {
    const d = j.data as { account_id: string; online?: boolean; reason?: string | null; at?: string };
    return { kind: "status", eventId, accountId: String(d.account_id), online: !!d.online, reason: d.reason ?? null, at: new Date(d.at ?? j.created_at) };
  }
  return { kind: "ignored", eventId, event: j.event };
}

export function zalocrmProvider(cfg: Cfg): ZaloProvider {
  const base = cfg.url.replace(/\/$/, "");
  if (!/^https:\/\//i.test(base) && process.env.APP_ENV !== "test") throw new Error("ZALOCRM_URL phải là https");
  const f = cfg.fetch ?? fetch;
  const call = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const r = await f(`${base}${path}`, { ...init, headers: { "X-Bridge-Key": cfg.apiKey, "Content-Type": "application/json", ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(20_000) });
    const j = await r.json().catch(() => ({})) as T & { error?: string };
    if (!r.ok) throw Object.assign(new Error(`Cầu nối Zalo ${r.status}: ${j.error ?? ""}`.trim().slice(0, 300)), { status: r.status });
    return j;
  };
  const linkView = (j: { account_id: string; status: ZaloLinkState["state"]; qr: string | null; expires_at: string | null; zalo_uid: string | null; display_name: string | null; reason: string | null }): ZaloLinkState => ({
    sessionId: j.account_id, state: j.status, qr: j.qr && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(j.qr) ? j.qr : null,
    expiresAt: j.expires_at ? new Date(j.expires_at) : null, zaloUid: j.zalo_uid, displayName: j.display_name, reason: j.reason,
  });
  return {
    name: "zalocrm",
    qrLinkViaApi: true,
    verifyWebhook: (raw, h, now) => verifyBridgeSignature(raw, h.get("x-bridge-timestamp"), h.get("x-bridge-signature"), cfg.webhookSecret, now),
    parseWebhook: parseBridge,
    async listAccounts(): Promise<ZaloAccountInfo[]> {
      const j = await call<{ accounts: { id: string; zalo_uid: string; display_name: string | null; online: boolean }[] }>("/api/bridge/accounts");
      return (j.accounts ?? []).map((a) => ({ id: String(a.id), zaloUid: String(a.zalo_uid), name: a.display_name ?? null, online: !!a.online }));
    },
    async lookupPhone(accountId, phone) {
      const j = await call<{ uid: string | null }>(`/api/bridge/accounts/${encodeURIComponent(accountId)}/lookup-phone`, { method: "POST", body: JSON.stringify({ phone }) });
      return j.uid ? String(j.uid) : null;
    },
    async listThreads(accountId, cursor) {
      const q = new URLSearchParams({ limit: "100" }); if (cursor) q.set("since", cursor);
      const j = await call<{ threads: { id: string; is_group: boolean; last_message_at: string | null }[] }>(`/api/bridge/accounts/${encodeURIComponent(accountId)}/threads?${q}`);
      const threads = (j.threads ?? []).map((t) => ({ id: String(t.id), isGroup: !!t.is_group, lastMessageAt: t.last_message_at ? new Date(t.last_message_at) : null }));
      const last = threads.at(-1)?.lastMessageAt ?? null;
      // Trang đủ 100 → còn nữa: con trỏ = mốc thời gian cuối. Con trỏ đồng bộ = mốc mới nhất đã thấy.
      return { threads, nextCursor: threads.length === 100 && last ? last.toISOString() : null, syncCursor: last ? last.toISOString() : cursor };
    },
    async listMessages(accountId, threadId, before) {
      const q = new URLSearchParams({ limit: "50" }); if (before) q.set("before", before);
      const j = await call<{ messages: BrMsg[]; next_before: string | null }>(`/api/bridge/accounts/${encodeURIComponent(accountId)}/threads/${encodeURIComponent(threadId)}/messages?${q}`);
      return { messages: (j.messages ?? []).map(toMessage), nextBefore: j.next_before ?? null };
    },
    async fetchMedia(url, maxBytes) {
      // Chỉ tải tệp từ chính cầu nối (đường dẫn tương đối) để không lộ khóa cho host khác.
      if (!/^\/api\/bridge\/files\/[^/]+\/\d+$/.test(url)) throw new Error("Link tệp không thuộc cầu nối");
      const r = await f(`${base}${url}`, { headers: { "X-Bridge-Key": cfg.apiKey }, signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`Tải tệp lỗi ${r.status}`);
      const len = Number(r.headers.get("content-length") ?? 0);
      if (len > maxBytes) return { tooLarge: true as const };
      const b = Buffer.from(await r.arrayBuffer());
      if (b.length > maxBytes) return { tooLarge: true as const };
      return { bytes: b, mimeType: r.headers.get("content-type") };
    },
    async startQrLink(phone) {
      return linkView(await call("/api/bridge/links", { method: "POST", body: JSON.stringify({ phone }) }));
    },
    async linkStatus(sessionId) {
      return linkView(await call(`/api/bridge/links/${encodeURIComponent(sessionId)}`));
    },
    async logout(accountId) {
      await call(`/api/bridge/accounts/${encodeURIComponent(accountId)}/logout`, { method: "POST" });
    },
  };
}
