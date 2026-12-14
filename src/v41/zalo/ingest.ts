/* Zalo cá nhân — ghi nhận tin vào Sales Inbox 4.1 (cùng bảng với Messenger).
   - Mỗi nick × mỗi cuộc chat = một hội thoại riêng (external_thread_id = "<mã kết nối KMC>:<mã chat>"). Hai Sales cùng nói với một khách
     → hai hội thoại, có thể gắn về cùng lead/công ty. KHÔNG tự gộp theo tên hiển thị.
   - Chống trùng: mã tin nguồn (unique conversation_id + external_msg_id) và mã sự kiện webhook (kmc.webhook_events).
   - Nhóm chat: ngoài phạm vi giai đoạn 1 (không lưu). Hội thoại Sales đánh dấu "không phải công việc" → không lưu tin mới.
   - Chỉ nick 'linked'/'disconnected' (đã xác minh) mới được lưu; nick chờ/nhầm/hết hạn/thu hồi → bỏ, không lưu nội dung. */
import type { PoolClient } from "pg";
import { sha256 } from "@/lib/util";
import { ingestInbound } from "../inbox";
import type { ZaloMessage, ZaloProvider } from "./provider";
import type { ZaloAccountRow } from "./accounts";
import { analyzeNew } from "./analysis";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACTIVE = ["linked", "disconnected"];

export async function accountByProviderId(c: PoolClient, provider: string, providerAccountId: string): Promise<ZaloAccountRow | null> {
  return (await c.query(
    `select * from kmc.zalo_accounts where provider = $1 and provider_account_id = $2
      order by (status in ('linked','disconnected')) desc, created_at desc limit 1`, [provider, providerAccountId])).rows[0] ?? null;
}

function fileKind(m: ZaloMessage): "image" | "pdf" | "file" | "video" | "voice" | null {
  if (!m.media) return null;
  const mime = (m.media.mimeType ?? "").toLowerCase(), name = (m.media.fileName ?? "").toLowerCase();
  if (mime === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (m.type === "photo" || mime.startsWith("image/")) return "image";
  if (m.type === "video" || mime.startsWith("video/")) return "video";
  if (m.type === "voice" || mime.startsWith("audio/")) return "voice";
  return "file";
}

function bodyOf(m: ZaloMessage): string {
  const t = (m.text ?? "").trim();
  if (m.recalled) return t ? `[Tin đã thu hồi] ${t}` : "[Tin đã thu hồi]";
  const k = fileKind(m);
  const tag = k === "pdf" ? `[PDF] ${m.media?.fileName ?? ""}` : k === "image" ? "[Ảnh]" : k === "video" ? "[Video]" : k === "voice" ? "[Ghi âm]" : k === "file" ? `[Tệp] ${m.media?.fileName ?? ""}` : "";
  const sticker = m.type === "sticker" ? "[Nhãn dán]" : "";
  return [tag.trim(), t, !t && !tag ? sticker || `[${m.type}]` : ""].filter(Boolean).join("\n").slice(0, 4000);
}

async function ensureConversation(c: PoolClient, acc: ZaloAccountRow, m: ZaloMessage) {
  const ext = `${acc.id}:${m.threadId}`;
  const ex = (await c.query("select id, work_scope, lead_id, display_name from kmc.sales_conversations where org_id = $1 and channel = 'zalo' and external_thread_id = $2", [acc.org_id, ext])).rows[0];
  if (ex) {
    if (!ex.display_name && m.direction === "in" && m.senderName) await c.query("update kmc.sales_conversations set display_name = $2 where id = $1", [ex.id, m.senderName.slice(0, 120)]);
    return ex as { id: string; work_scope: string; lead_id: string | null };
  }
  // Sales trả lời trên điện thoại → hội thoại do người phụ trách ngay từ đầu (AI không soạn/gửi Zalo ở giai đoạn 1).
  const r = (await c.query(
    `insert into kmc.sales_conversations (org_id, channel, external_thread_id, customer_ext_id, display_name, mode, owner_user_id, zalo_account_id, handover_reason)
     values ($1,'zalo',$2,$3,$4,'human',$5,$6,'Zalo cá nhân: Sales trả lời trực tiếp trên điện thoại')
     on conflict (org_id, channel, external_thread_id) do update set zalo_account_id = excluded.zalo_account_id
     returning id, work_scope, lead_id`,
    [acc.org_id, ext, m.threadId, m.direction === "in" ? m.senderName?.slice(0, 120) ?? null : null, acc.user_id, acc.id])).rows[0];
  return r as { id: string; work_scope: string; lead_id: string | null };
}

export interface IngestResult { stored: boolean; reason?: string; conversationId?: string; messageId?: string }

export async function ingestZaloMessage(c: PoolClient, acc: ZaloAccountRow | null, m: ZaloMessage, p: ZaloProvider | null): Promise<IngestResult> {
  if (!acc || !ACTIVE.includes(acc.status)) return { stored: false, reason: acc ? `nick ${acc.status}` : "nick chưa kết nối" };
  if (m.isGroup) return { stored: false, reason: "nhóm chat ngoài phạm vi" };
  const conv = await ensureConversation(c, acc, m);
  if (conv.work_scope === "excluded") return { stored: false, reason: "hội thoại không phải công việc", conversationId: conv.id };
  const body = bodyOf(m);
  let msgId: string | null = null;
  if (m.direction === "in") {
    const r = await ingestInbound(c, acc.org_id, conv.id, { externalMsgId: m.id, body, platformAt: m.at });
    msgId = r.id;
    if (msgId) {
      // "Khách đã phản hồi" cho báo giá đã gửi trước tin này.
      if (conv.lead_id) await c.query(`update kmc.quotes set customer_responded_at = $1 where customer_responded_at is null and status = 'sent'
                      and lead_id = $2 and sent_at is not null and sent_at < $1`, [m.at, conv.lead_id]);
    }
  } else {
    const r = await c.query(
      `insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, author_ref, body, external_msg_id, platform_at, status)
       values ($1,$2,'out','human',$3,$4,$5,$6,'sent') on conflict (conversation_id, external_msg_id) where external_msg_id is not null do nothing returning id`,
      [acc.org_id, conv.id, `user:${acc.user_id}`, body, m.id, m.at]);
    msgId = r.rows[0]?.id ?? null;
    if (msgId) await c.query("update kmc.sales_conversations set last_outbound_at = greatest(coalesce(last_outbound_at, $2::timestamptz), $2::timestamptz) where id = $1", [conv.id, m.at]);
  }
  if (!msgId) return { stored: false, reason: "trùng", conversationId: conv.id };
  // created_at = clock_timestamp(): nhiều tin lấy bù trong một giao dịch vẫn có thứ tự ghi nhận riêng (phân tích "phần mới").
  await c.query("update kmc.sales_messages set zalo_account_id = $2, lead_id = $3, msg_type = $4, created_at = clock_timestamp() where id = $1", [msgId, acc.id, conv.lead_id, m.type.slice(0, 30)]);
  await c.query("update kmc.zalo_accounts set last_event_at = now() where id = $1", [acc.id]);
  const k = fileKind(m);
  if (k && !m.recalled) await addFile(c, acc.org_id, msgId, m, k, p);
  await analyzeNew(c, conv.id);
  return { stored: true, conversationId: conv.id, messageId: msgId };
}

async function addFile(c: PoolClient, orgId: string, msgId: string, m: ZaloMessage, kind: string, p: ZaloProvider | null) {
  const f = (await c.query(
    `insert into kmc.sales_message_files (org_id, message_id, kind, file_name, mime_type, size_bytes, source_url, fetch_status)
     values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [orgId, msgId, kind, m.media?.fileName?.slice(0, 255) ?? null, m.media?.mimeType ?? null, m.media?.size ?? null, m.media?.url ?? null, m.media?.url ? "pending" : "no_source"])).rows[0].id as string;
  if (m.media?.url && p) await fetchFile(c, f, p);
  else await matchQuote(c, f);
}

/** Tải tệp từ link tạm, lưu nội dung + dấu vân tay, rồi đối chiếu báo giá. Lỗi → giữ 'pending' để vòng sau thử lại (tối đa 5 lần). */
export async function fetchFile(c: PoolClient, fileId: string, p: ZaloProvider) {
  const f = (await c.query("select * from kmc.sales_message_files where id = $1", [fileId])).rows[0];
  if (!f?.source_url || f.fetch_status !== "pending") return f?.fetch_status ?? null;
  await c.query("savepoint zf");
  try {
    const r = await p.fetchMedia(f.source_url, MAX_FILE_BYTES);
    if ("tooLarge" in r) {
      await c.query("update kmc.sales_message_files set fetch_status = 'too_large', source_url = null, fetch_attempts = fetch_attempts + 1 where id = $1", [fileId]);
    } else {
      const h = sha256(r.bytes);
      const blob = (await c.query(
        `insert into kmc.sales_file_blobs (org_id, sha256, size_bytes, bytes) values ($1,$2,$3,$4)
         on conflict (org_id, sha256) do update set sha256 = excluded.sha256 returning id`, [f.org_id, h, r.bytes.length, r.bytes])).rows[0].id;
      await c.query(`update kmc.sales_message_files set fetch_status = 'stored', sha256 = $2, size_bytes = $3, blob_id = $4, source_url = null,
                       mime_type = coalesce(mime_type, $5), fetch_attempts = fetch_attempts + 1 where id = $1`, [fileId, h, r.bytes.length, blob, r.mimeType]);
    }
    await c.query("release savepoint zf");
  } catch {
    await c.query("rollback to savepoint zf");
    await c.query(`update kmc.sales_message_files set fetch_attempts = fetch_attempts + 1,
                     fetch_status = case when fetch_attempts + 1 >= 5 then 'failed' else 'pending' end,
                     source_url = case when fetch_attempts + 1 >= 5 then null else source_url end where id = $1`, [fileId]);
  }
  await matchQuote(c, fileId);
  return (await c.query("select fetch_status from kmc.sales_message_files where id = $1", [fileId])).rows[0].fetch_status;
}

/** Đối chiếu PDF với báo giá đã duyệt: trùng dấu vân tay → "verified"; chỉ trùng mã báo giá trong tên → "name_only" (Chưa xác minh phiên bản);
 *  có mã báo giá, đã có bản duyệt đăng ký mà nội dung khác → "mismatch". Sales gửi đúng bản đã duyệt → báo giá chuyển "Đã gửi". */
export async function matchQuote(c: PoolClient, fileId: string) {
  const f = (await c.query(
    `select f.*, m.direction, m.platform_at from kmc.sales_message_files f join kmc.sales_messages m on m.id = f.message_id where f.id = $1`, [fileId])).rows[0];
  if (!f || f.kind !== "pdf") return "none";
  let verdict = "none", quoteId: string | null = null, qfId: string | null = null;
  if (f.sha256) {
    const qf = (await c.query("select id, quote_id from kmc.quote_files where sha256 = $1 order by created_at desc limit 1", [f.sha256])).rows[0];
    if (qf) { verdict = "verified"; quoteId = qf.quote_id; qfId = qf.id; }
  }
  if (verdict === "none" && f.file_name) {
    const q = (await c.query(
      `select q.id, exists (select 1 from kmc.quote_files x where x.quote_id = q.id) has_files from kmc.quotes q
        where length(q.quote_ref) >= 6 and position(lower(q.quote_ref) in lower($1)) > 0 order by length(q.quote_ref) desc limit 1`, [f.file_name])).rows[0];
    if (q) { quoteId = q.id; verdict = f.sha256 && q.has_files ? "mismatch" : "name_only"; }
  }
  await c.query("update kmc.sales_message_files set version_check = $2, quote_id = $3, quote_file_id = $4 where id = $1", [fileId, verdict, quoteId, qfId]);
  if (verdict === "verified" && f.direction === "out" && quoteId) {
    await c.query("savepoint zq");
    try {
      await c.query("update kmc.quotes set status = 'sent', sent_at = coalesce(sent_at, $2) where id = $1 and status = 'approved'", [quoteId, f.platform_at]);
      await c.query("release savepoint zq");
    } catch { await c.query("rollback to savepoint zq"); }   // hết hạn/chính sách đổi: giữ "Đã duyệt", tệp vẫn ghi đã xác minh
  }
  return verdict;
}
