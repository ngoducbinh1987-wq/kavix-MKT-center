/* KMC 4.1 — Sales Inbox (đặc tả §X): hội thoại tập trung gắn CRM (kmc.leads), tin đến/đi, bản nháp AI, duyệt, bàn giao, gửi qua outbox.
   Mọi đường gửi đều đi qua: approval (kmc.approvals, mã băm nội dung) → outbox → bộ gửi kiểm lại kmc.sales_assert_sendable ngay trước khi gửi.
   Giai đoạn 1 (CEO 13/12/2026): mọi tin gửi khách phải được CEO duyệt; kênh chưa bật gửi thật → chỉ lưu "đã duyệt, chưa gửi". */
import type { PoolClient } from "pg";
import { AppError, sha256 } from "@/lib/util";
import { can, type Role } from "@/lib/rbac";
import { requestApproval, decideApproval } from "@/core/approvals";
import { notifyRoles } from "@/agents/ctx";
import { guardDraft, detectIntents, type GuardResult } from "./guard";
import { conflictFindings, openConflicts } from "@/core/catalog/v3";
import { extractHard, mergeProfile, confirmedSlots, LOAI_TO_SEGMENT, type Profile, type SlotUpdate } from "./profile";

export type Channel = "messenger" | "website" | "email" | "zalo";
export interface Who { userId: string; role: Role; orgId: string }
const bodyHash = (b: string) => sha256(b);
const MODES_AI_ALLOWED = ["supervised", "auto"];

/** Tin Meta tự tạo trong hội thoại phía Trang — KHÔNG phải nhân viên trả lời (phát hiện 13/12/2026):
 *  - META_NOTICE_REF: ghi chú nội bộ khách không thấy ("Đã phát hiện và thu thập thông tin về khách hàng tiềm năng", "X đã trả lời một quảng cáo.").
 *  - META_AUTO_REF: tin tự động khách có thấy (lời chào sẵn của quảng cáo tin nhắn: "Chào X! Chúng tôi có thể giúp gì cho bạn?", từ 13/12 22:01 "Kavix cảm ơn anh/chị đã liên hệ…",
 *    từ 16/12 "Cảm ơn bạn đã quan tâm tới (sản phẩm) Kavix…" — lời chào quảng cáo + tin trả lời tự động của Trang).
 *  Cả hai: lưu author_kind 'system', không chuyển Sales tiếp quản, không tính là "đã trả lời khách". AI vẫn đọc tin META_AUTO_REF để không chào lại. */
export const META_NOTICE_REF = "meta:notice";
export const META_AUTO_REF = "meta:auto";
const META_NOTICES = [
  /^đã phát hiện và thu thập thông tin về khách hàng tiềm năng\.?$/iu,
  /^lead (was )?detected( and (captured|collected))?\.?$/iu,
  /^.{1,80} (đã trả lời một quảng cáo|replied to an ad)\.?$/iu,
];
const META_AUTOS = [
  /^(chào|xin chào) [^!?.]{1,40}! chúng tôi có thể giúp gì cho bạn\??$/iu,
  /^hi [^!?.]{1,40}! how can we help( you)?\??$/iu,
  // Lời chào mới CEO đặt 13/12/2026 22:01 cho quảng cáo tin nhắn.
  /^kavix cảm ơn anh\/chị đã liên hệ\. anh\/chị vui lòng để lại số điện thoại, tên công ty và mặt hàng quan tâm\b/iu,
  // CEO 16/12/2026 21:53: lời chào quảng cáo tin nhắn ("…tới Kavix.") và tin trả lời tự động của Trang ("…tới sản phẩm Kavix.").
  /^cảm ơn bạn đã quan tâm tới (sản phẩm )?kavix\. chúng tôi là nhà sản xuất cáp tín hiệu chống cháy, cáp điều khiển/iu,
  // Câu mặc định của Meta cho tin trả lời tự động (bật nhầm vài phút ngày 16/12/2026 trước khi đổi nội dung).
  /^xin chào, cảm ơn bạn đã liên hệ với chúng tôi\. chúng tôi đã nhận được tin nhắn của bạn và sẽ sớm trả lời\.?$/iu,
];
const norm = (t: string) => t.trim().normalize("NFC");
export const isMetaNotice = (text: string) => META_NOTICES.some((re) => re.test(norm(text)));
/** Mã tin tự động của Meta (META_NOTICE_REF / META_AUTO_REF) hoặc null nếu là tin người gửi. */
export const metaAutoRef = (text: string): string | null => isMetaNotice(text) ? META_NOTICE_REF : META_AUTOS.some((re) => re.test(norm(text))) ? META_AUTO_REF : null;

export async function upsertConversation(c: PoolClient, orgId: string, x: { channel: Channel; externalThreadId: string; customerExtId?: string | null; displayName?: string | null; leadId?: string | null }) {
  const r = await c.query(
    `insert into kmc.sales_conversations (org_id, channel, external_thread_id, customer_ext_id, display_name, lead_id)
     values ($1,$2,$3,$4,$5,$6)
     on conflict (org_id, channel, external_thread_id) do update set
       customer_ext_id = coalesce(kmc.sales_conversations.customer_ext_id, excluded.customer_ext_id),
       display_name = coalesce(kmc.sales_conversations.display_name, excluded.display_name),
       lead_id = coalesce(kmc.sales_conversations.lead_id, excluded.lead_id)
     returning id, (xmax = 0) created`,
    [orgId, x.channel, x.externalThreadId, x.customerExtId ?? null, x.displayName ?? null, x.leadId ?? null]);
  return { id: r.rows[0].id as string, created: r.rows[0].created as boolean };
}

/** Tin của khách. Chống trùng theo mã tin nền tảng; tin đến muộn vẫn xếp đúng theo platform_at.
 *  Bản nháp AI đang chờ cho tin cũ hơn → superseded (soạn lại). Khách xin ngừng liên hệ → chặn liên hệ ngay (bằng code). */
export async function ingestInbound(c: PoolClient, orgId: string, convId: string, m: { externalMsgId: string | null; body: string; platformAt: string | Date }) {
  const body = m.body.trim().slice(0, 4000);
  if (!body) return { inserted: false, id: null as string | null };
  const r = await c.query(
    `insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, body, external_msg_id, platform_at, status)
     values ($1,$2,'in','customer',$3,$4,$5,'received') on conflict (conversation_id, external_msg_id) where external_msg_id is not null do nothing returning id`,
    [orgId, convId, body, m.externalMsgId, m.platformAt]);
  if (!r.rowCount) return { inserted: false, id: null };
  const id = r.rows[0].id as string;
  await c.query(
    `update kmc.sales_conversations set last_inbound_at = greatest(coalesce(last_inbound_at, $2::timestamptz), $2::timestamptz),
       stage = case when stage = 'new' then 'consulting' when stage = 'dormant' then 'consulting' else stage end where id = $1`, [convId, m.platformAt]);
  await supersedeDrafts(c, convId, "Khách nhắn thêm — bản nháp cũ không còn đúng nhịp");
  const ints = detectIntents(body);
  if (ints.includes("ngung_lien_he")) {
    await c.query("update kmc.sales_conversations set opted_out = true, next_action = 'Khách xin ngừng liên hệ — không nhắn thêm', next_action_at = null where id = $1", [convId]);
    await c.query("update kmc.leads set consent_state = 'withdrawn' where id = (select lead_id from kmc.sales_conversations where id = $1)", [convId]);
  }
  const hard = extractHard(body, id);
  if (hard.length) await applySlots(c, convId, hard);
  return { inserted: true, id };
}

/** Tin trang gửi ngoài KMC (nhân viên trả lời thẳng trên Facebook) = Sales đã tiếp quản → AI dừng. */
export async function ingestPageOutbound(c: PoolClient, orgId: string, convId: string, m: { externalMsgId: string; body: string; platformAt: string | Date }) {
  const known = await c.query("select 1 from kmc.sales_messages where conversation_id = $1 and external_msg_id = $2", [convId, m.externalMsgId]);
  if (known.rowCount) return { inserted: false };
  // Tin do chính KMC gửi mà chưa kịp ghi mã (kết quả không rõ) → khớp theo nội dung, không coi là người tiếp quản.
  const mine = (await c.query(
    `update kmc.sales_messages set external_msg_id = $2, status = 'sent' where id = (
       select id from kmc.sales_messages where conversation_id = $1 and direction = 'out' and external_msg_id is null and status in ('queued','sent','failed')
          and body = $3 order by created_at desc limit 1) returning id`, [convId, m.externalMsgId, m.body.trim()])).rowCount;
  if (mine) return { inserted: false };
  const auto = metaAutoRef(m.body);
  if (auto) {
    const r = await c.query(
      `insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, author_ref, body, external_msg_id, platform_at, status)
       values ($1,$2,'out','system',$3,$4,$5,$6,'sent') on conflict do nothing`, [orgId, convId, auto, m.body.trim().slice(0, 4000), m.externalMsgId, m.platformAt]);
    return { inserted: (r.rowCount ?? 0) > 0 };
  }
  await c.query(
    `insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, author_ref, body, external_msg_id, platform_at, status)
     values ($1,$2,'out','human','page:inbox',$3,$4,$5,'sent') on conflict do nothing`, [orgId, convId, m.body.trim().slice(0, 4000) || "(tệp/ảnh)", m.externalMsgId, m.platformAt]);
  const cv = (await c.query("select mode from kmc.sales_conversations where id = $1", [convId])).rows[0];
  if (cv && MODES_AI_ALLOWED.includes(cv.mode)) {
    await c.query(`update kmc.sales_conversations set mode = 'human', handover_at = now(), handover_reason = 'Nhân viên đã trả lời trực tiếp trên trang',
       last_outbound_at = greatest(coalesce(last_outbound_at, $2::timestamptz), $2::timestamptz) where id = $1`, [convId, m.platformAt]);
    await supersedeDrafts(c, convId, "Sales đã tiếp quản");
  }
  return { inserted: true };
}

async function supersedeDrafts(c: PoolClient, convId: string, why: string) {
  const r = await c.query(
    `update kmc.sales_messages set status = 'superseded', block_reason = $2
      where conversation_id = $1 and author_kind = 'sales_ai' and status in ('draft','pending_approval') returning approval_id`, [convId, why]);
  const ids = r.rows.map((x) => x.approval_id).filter(Boolean);
  if (ids.length) await c.query("update kmc.approvals set status = 'superseded' where id = any($1) and status = 'pending'", [ids]);
}

/** Cập nhật hồ sơ khách + đồng bộ sang lead CRM (chỉ điền chỗ trống, không đè). */
export async function applySlots(c: PoolClient, convId: string, ups: SlotUpdate[]) {
  const cv = (await c.query("select profile, lead_id from kmc.sales_conversations where id = $1 for update", [convId])).rows[0];
  if (!cv) throw new AppError("NOT_FOUND", "Không thấy hội thoại", 404);
  const { profile, changed } = mergeProfile(cv.profile as Profile, ups);
  if (!changed.length) return { changed };
  const pot = profile.muc_do_tiem_nang?.v;
  await c.query("update kmc.sales_conversations set profile = $2, potential = coalesce($3, potential) where id = $1",
    [convId, JSON.stringify(profile), ["cao", "trung_binh", "thap"].includes(pot ?? "") ? pot : null]);
  if (cv.lead_id) {
    const seg = profile.loai_khach?.s === "confirmed" ? LOAI_TO_SEGMENT[profile.loai_khach.v] ?? null : null;
    await c.query(
      `update kmc.leads set contact_name = coalesce(nullif(contact_name, 'Khách Messenger'), $2, contact_name),
         contact_phone = coalesce(contact_phone, $3), segment = coalesce($4, segment), last_activity_at = now(), updated_at = now() where id = $1`,
      [cv.lead_id, profile.ten_khach?.s === "confirmed" ? profile.ten_khach.v : null, profile.so_dien_thoai?.s === "confirmed" ? profile.so_dien_thoai.v : null, seg]);
    await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) select org_id, $1, 'note', kmc.current_actor(), $2 from kmc.leads where id = $1",
      [cv.lead_id, `Cập nhật hồ sơ từ hội thoại: ${changed.join(", ")}`]);
  }
  return { changed };
}

export interface DraftIn {
  body: string; basedOnMsgId: string | null; author: "sales_ai"; aiMeta?: Record<string, unknown>;
  slots?: SlotUpdate[]; handover?: string | null; nextAction?: { text: string; at?: string | null } | null; stage?: string | null;
  allowedFacts: string[];
}

/** Bản nháp của Sales AI → kiểm rule engine → hàng chờ CEO duyệt (hoặc chặn + chuyển người). Không bao giờ gửi thẳng. */
export async function submitDraft(c: PoolClient, orgId: string, convId: string, d: DraftIn): Promise<{ id: string | null; status: string; guard: GuardResult }> {
  const cv = (await c.query("select * from kmc.sales_conversations where id = $1 for update", [convId])).rows[0];
  if (!cv) throw new AppError("NOT_FOUND", "Không thấy hội thoại", 404);
  if (!MODES_AI_ALLOWED.includes(cv.mode)) return { id: null, status: "skipped_human", guard: { violations: [], warnings: [] } };
  if (cv.opted_out) return { id: null, status: "skipped_opted_out", guard: { violations: [], warnings: [] } };
  const pending = await c.query(
    "select 1 from kmc.sales_messages where conversation_id = $1 and author_kind = 'sales_ai' and status in ('pending_approval','approved','queued') limit 1", [convId]);
  if (pending.rowCount) return { id: null, status: "duplicate", guard: { violations: [], warnings: [] } };
  if (d.basedOnMsgId) {
    const newer = await c.query(
      `select 1 from kmc.sales_messages x, kmc.sales_messages b where b.id = $2 and x.conversation_id = $1 and x.direction = 'in' and x.platform_at > b.platform_at limit 1`,
      [convId, d.basedOnMsgId]);
    if (newer.rowCount) return { id: null, status: "stale", guard: { violations: [], warnings: [] } };
  }
  if (d.slots?.length) await applySlots(c, convId, d.slots);
  const prof = (await c.query("select profile from kmc.sales_conversations where id = $1", [convId])).rows[0].profile as Profile;
  const lastIn = (await c.query("select string_agg(body, E'\n') t from (select body from kmc.sales_messages where conversation_id = $1 and direction = 'in' order by platform_at desc limit 3) x", [convId])).rows[0]?.t ?? "";
  const g = guardDraft({ text: d.body, allowedFacts: d.allowedFacts, hasApprovedQuote: false, confirmedSlots: confirmedSlots(prof), channel: cv.channel,
    customerAskedAi: detectIntents(lastIn).includes("hoi_ai") });
  // CEO 13/12: sai lệch MES–catalogue → tuân thủ MES. Nháp nêu giá trị catalogue sai (hoặc giá trị còn đang mâu thuẫn) bị chặn như bài viết.
  for (const f of conflictFindings(d.body, await openConflicts(c))) g.violations.push(f.message);
  if (d.nextAction?.text) await c.query("update kmc.sales_conversations set next_action = $2, next_action_at = $3 where id = $1", [convId, d.nextAction.text.slice(0, 300), d.nextAction.at ?? null]);
  if (d.stage) await c.query("update kmc.sales_conversations set stage = $2 where id = $1 and stage not in ('won','lost')", [convId, d.stage]);
  const blocked = g.violations.length > 0;
  const meta = { ...(d.aiMeta ?? {}), guard: g, allowed_facts: d.allowedFacts.length };
  const ins = await c.query(
    `insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, author_ref, body, status, based_on_msg_id, ai_meta, block_reason)
     values ($1,$2,'out','sales_ai','agent:A01',$3,$4,$5,$6,$7) returning id`,
    [orgId, convId, d.body.trim().slice(0, 4000), blocked ? "blocked" : "pending_approval", d.basedOnMsgId, JSON.stringify(meta), blocked ? g.violations.join("; ").slice(0, 500) : null]);
  const id = ins.rows[0].id as string;
  if (!blocked) {
    const ap = await requestApproval(c, {
      orgId, actionType: "send_external", targetType: "sales_message", targetId: id, hash: bodyHash(d.body.trim().slice(0, 4000)),
      scope: { channel: cv.channel, conversation_id: convId, once: true }, summary: `Tin trả lời khách ${cv.display_name ?? ""}`.trim().slice(0, 200),
      requestedByAgent: "A01", ttlHours: 24,
    });
    await c.query("update kmc.sales_messages set approval_id = $2 where id = $1", [id, ap.id]);
  }
  if (blocked || d.handover) await handover(c, orgId, convId, { actor: "agent:A01", reason: d.handover || `Bản nháp bị chặn: ${g.violations[0]}`, keepAiDraft: !blocked });
  await notifyRoles(c, orgId, ["ceo"], "sales_draft", blocked ? "Sales AI cần người xử lý" : "Tin trả lời khách chờ duyệt",
    `${cv.display_name ?? "Khách"}: ${d.body.slice(0, 160)}`, `/sales?c=${convId}`, `sales-draft:${id}`);
  return { id, status: blocked ? "blocked" : "pending_approval", guard: g };
}

/** Chuyển người. AI tự chuyển được; chỉ người mới lấy lại cho AI (DB chặn). */
export async function handover(c: PoolClient, orgId: string, convId: string, x: { actor: string; reason: string; toUser?: string | null; keepAiDraft?: boolean }) {
  await c.query(`update kmc.sales_conversations set mode = 'human', handover_at = now(), handover_reason = $2, owner_user_id = coalesce($3, owner_user_id)
                  where id = $1 and mode <> 'human'`, [convId, x.reason.slice(0, 300), x.toUser ?? null]);
  if (!x.keepAiDraft) await supersedeDrafts(c, convId, "Đã chuyển Sales");
  const lead = (await c.query("select lead_id, display_name from kmc.sales_conversations where id = $1", [convId])).rows[0];
  if (lead?.lead_id) await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'note',$3,$4)", [orgId, lead.lead_id, x.actor, `Chuyển Sales: ${x.reason}`.slice(0, 500)]);
  await notifyRoles(c, orgId, ["ceo", "sales"], "sales_handover", "Hội thoại cần Sales tiếp quản", `${lead?.display_name ?? "Khách"}: ${x.reason}`.slice(0, 300), `/sales?c=${convId}`, `sales-handover:${convId}:${new Date().toISOString().slice(0, 13)}`);
}

async function allowedApprover(c: PoolClient, role: Role) {
  const s = (await c.query("select value from kmc.org_settings where key = 'sales_ai'")).rows[0]?.value ?? {};
  const roles: string[] = ["ceo", ...((s.approver_roles as string[]) ?? [])];
  return roles.includes(role);
}

/** Người duyệt (giai đoạn 1: CEO) duyệt nguyên văn hoặc sửa rồi duyệt. Sửa → lưu bản AI gốc để học, kiểm lại rule engine. */
export async function approveMessage(c: PoolClient, who: Who, msgId: string, editedBody?: string | null, allowedFacts: string[] = []) {
  if (!(await allowedApprover(c, who.role))) throw new AppError("FORBIDDEN", "Giai đoạn giám sát: chỉ CEO duyệt tin gửi khách", 403);
  const m = (await c.query(
    `select m.*, c.channel, c.profile, c.mode conv_mode, c.opted_out conv_opted_out from kmc.sales_messages m join kmc.sales_conversations c on c.id = m.conversation_id
      where m.id = $1 for update of m`, [msgId])).rows[0];
  if (!m || m.direction !== "out") throw new AppError("NOT_FOUND", "Không thấy tin", 404);
  if (!["pending_approval", "blocked", "draft"].includes(m.status)) throw new AppError("NOT_PENDING", `Tin đang ở trạng thái ${m.status}`, 409);
  // 17/12/2026: các điều kiện chắc chắn không gửi được (DB sales_assert_sendable cũng chặn) → từ chối duyệt ngay, không tạo phê duyệt "đã duyệt, chưa gửi" vô ích.
  if (m.conv_opted_out) throw new AppError("SALES_OPTED_OUT", "Khách đã xin ngừng liên hệ — không duyệt gửi", 409);
  if (m.conv_mode === "paused") throw new AppError("SALES_PAUSED", "Hội thoại đang tạm dừng — không duyệt gửi", 409);
  if (m.conv_mode === "human" && m.author_kind === "sales_ai")
    throw new AppError("SALES_HUMAN_OWNS", "Sales đã tiếp quản: bản nháp AI không được duyệt gửi. Chép nội dung vào khung soạn để Sales tự gửi, hoặc bỏ bản nháp.", 409);
  const body = (editedBody ?? m.body).trim();
  const g = guardDraft({ text: body, allowedFacts, hasApprovedQuote: !!m.quote_id, confirmedSlots: confirmedSlots(m.profile), channel: m.channel, customerAskedAi: true });
  const hard = g.violations.filter((v) => !/^Thông số|^Tiêu chuẩn/.test(v)); // người duyệt chịu trách nhiệm thông số tự viết; cấm tuyệt đối vẫn chặn
  if (hard.length) throw new AppError("GUARD_BLOCKED", `Không duyệt được: ${hard.join("; ")}`, 422);
  let apId: string = m.approval_id;
  if (body !== m.body || !apId || m.status === "blocked") {
    if (apId) await c.query("update kmc.approvals set status = 'superseded' where id = $1 and status = 'pending'", [apId]);
    await c.query("update kmc.sales_messages set original_body = coalesce(original_body, $2), body = $3, status = 'pending_approval' where id = $1",
      [msgId, body !== m.body ? m.body : null, body]);
    apId = (await requestApproval(c, { orgId: who.orgId, actionType: "send_external", targetType: "sales_message", targetId: msgId, hash: bodyHash(body),
      scope: { channel: m.channel, conversation_id: m.conversation_id, once: true, edited: body !== m.body }, summary: "Tin trả lời khách (đã sửa)", requestedByAgent: "A01", ttlHours: 24 })).id;
    await c.query("update kmc.sales_messages set approval_id = $2 where id = $1", [msgId, apId]);
  }
  await decideApproval(c, { userId: who.userId, role: who.role, orgId: who.orgId }, apId, "approved", "Duyệt tin gửi khách", bodyHash(body));
  await c.query("update kmc.sales_messages set status = 'approved', block_reason = null where id = $1", [msgId]);
  return queueSend(c, who.orgId, msgId);
}

export async function rejectMessage(c: PoolClient, who: Who, msgId: string, note: string) {
  if (!(await allowedApprover(c, who.role))) throw new AppError("FORBIDDEN", "Chỉ CEO duyệt/từ chối tin gửi khách", 403);
  const m = (await c.query("select * from kmc.sales_messages where id = $1 for update", [msgId])).rows[0];
  if (!m || !["pending_approval", "blocked"].includes(m.status)) throw new AppError("NOT_PENDING", "Tin không ở trạng thái chờ duyệt", 409);
  if (!note.trim()) throw new AppError("NOTE_REQUIRED", "Ghi lý do từ chối để Sales AI học", 422);
  if (m.approval_id) await decideApproval(c, { userId: who.userId, role: who.role, orgId: who.orgId }, m.approval_id, "rejected", note, bodyHash(m.body)).catch(() => undefined);
  await c.query("update kmc.sales_messages set status = 'rejected', ai_meta = ai_meta || jsonb_build_object('reject_note', $2::text) where id = $1", [msgId, note.slice(0, 500)]);
}

/** Đưa tin đã duyệt vào outbox nếu đủ điều kiện gửi. Không đủ (kênh chưa bật, quá 24h…) → giữ "đã duyệt", ghi lý do, không lỗi. */
export async function queueSend(c: PoolClient, orgId: string, msgId: string): Promise<{ queued: boolean; reason?: string }> {
  await c.query("savepoint sales_q");
  try {
    const m = (await c.query("select m.*, c.channel from kmc.sales_messages m join kmc.sales_conversations c on c.id = m.conversation_id where m.id = $1", [msgId])).rows[0];
    const ob = await c.query(
      `insert into kmc.outbox (org_id, action_type, target_id, artifact_hash, scope, approval_id, idempotency_key, payload)
       values ($1,'send_sales_message',$2,$3,$4,$5,$6,$7) on conflict (org_id, idempotency_key) do nothing returning id`,
      [orgId, msgId, bodyHash(m.body), JSON.stringify({ channel: m.channel }), m.approval_id, `sales:${msgId}`, JSON.stringify({ message_id: msgId })]);
    if (!ob.rowCount) { await c.query("release savepoint sales_q"); return { queued: false, reason: "Đã có trong hàng gửi" }; }
    await c.query("update kmc.sales_messages set status = 'queued', outbox_id = $2 where id = $1", [msgId, ob.rows[0].id]);
    await c.query("release savepoint sales_q");
    return { queued: true };
  } catch (e) {
    await c.query("rollback to savepoint sales_q");
    const reason = e instanceof Error ? e.message : String(e);
    await c.query("update kmc.sales_messages set block_reason = $2 where id = $1", [msgId, `Đã duyệt, chưa gửi: ${reason}`.slice(0, 500)]);
    return { queued: false, reason };
  }
}

/** Người (CEO/Sales) tự soạn tin trong KMC. Giai đoạn 1: tin của Sales cũng cần CEO duyệt; CEO tự viết = CEO duyệt. */
export async function humanReply(c: PoolClient, who: Who, convId: string, body: string, quoteId: string | null = null) {
  if (!can(who.role, "approval.decide.send_external") && who.role !== "sales") throw new AppError("FORBIDDEN", "Không có quyền nhắn khách", 403);
  const t = body.trim();
  if (!t) throw new AppError("EMPTY", "Tin rỗng", 422);
  if (/he[i1]z[ck]a/i.test(t)) throw new AppError("GUARD_BLOCKED", "Không nhắc thương hiệu bị cấm nhắc với khách", 422);
  const cv = (await c.query("select * from kmc.sales_conversations where id = $1", [convId])).rows[0];
  if (!cv) throw new AppError("NOT_FOUND", "Không thấy hội thoại", 404);
  const id = (await c.query(
    `insert into kmc.sales_messages (org_id, conversation_id, direction, author_kind, author_ref, body, status, quote_id)
     values ($1,$2,'out','human',$3,$4,'pending_approval',$5) returning id`, [who.orgId, convId, `user:${who.userId}`, t, quoteId])).rows[0].id as string;
  const ap = (await c.query(
    `insert into kmc.approvals (org_id, action_type, target_type, target_id, artifact_hash, scope, summary, requested_by_agent, expires_at)
     values ($1,'send_external','sales_message',$2,$3,$4,'Tin Sales gửi khách','HUMAN', now() + interval '24 hours') returning id`,
    [who.orgId, id, bodyHash(t), JSON.stringify({ channel: cv.channel, conversation_id: convId, author: who.userId })])).rows[0].id as string;
  await c.query("update kmc.sales_messages set approval_id = $2 where id = $1", [id, ap]);
  if (await allowedApprover(c, who.role)) {
    await decideApproval(c, { userId: who.userId, role: who.role, orgId: who.orgId }, ap, "approved", "Người có thẩm quyền tự soạn", bodyHash(t));
    await c.query("update kmc.sales_messages set status = 'approved' where id = $1", [id]);
    return { id, ...(await queueSend(c, who.orgId, id)) };
  }
  return { id, queued: false, reason: "Chờ CEO duyệt" };
}

/** Đổi chế độ hội thoại (người). DB chặn: bật auto/gửi thật chỉ CEO; AI không lấy lại hội thoại Sales đã nhận. */
export async function setMode(c: PoolClient, who: Who, convId: string, mode: "supervised" | "auto" | "human" | "paused", ownerUserId?: string | null) {
  if (!["ceo", "sales", "admin"].includes(who.role)) throw new AppError("FORBIDDEN", "Không có quyền", 403);
  await c.query(`update kmc.sales_conversations set mode = $2, owner_user_id = coalesce($3, owner_user_id),
    handover_at = case when $2 = 'human' then now() else handover_at end where id = $1`, [convId, mode, ownerUserId ?? null]);
  if (mode === "human" || mode === "paused") await supersedeDrafts(c, convId, mode === "human" ? "Sales tiếp quản" : "Tạm dừng");
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'sales.mode','sales_conversation',$3,$4)",
    [who.orgId, `user:${who.userId}`, convId, JSON.stringify({ mode })]);
}

/** Đối chiếu nội bộ trước báo giá: lấy SĐT/MST/công ty từ hồ sơ + lead, gọi hàm DB (chỉ trả phân loại). */
export async function checkPricingRoute(c: PoolClient, convId: string): Promise<"policy" | "sales_decides" | "verify_first"> {
  const r = (await c.query(
    `select c.profile, l.contact_phone, co.legal_name company, co.tax_code from kmc.sales_conversations c
       left join kmc.leads l on l.id = c.lead_id left join kmc.companies co on co.id = l.company_id where c.id = $1`, [convId])).rows[0];
  if (!r) throw new AppError("NOT_FOUND", "Không thấy hội thoại", 404);
  const p = r.profile as Profile;
  const phone = p.so_dien_thoai?.s === "confirmed" ? p.so_dien_thoai.v : r.contact_phone;
  const tax = p.ma_so_thue?.s === "confirmed" ? p.ma_so_thue.v : r.tax_code;
  const company = p.ten_cong_ty?.s === "confirmed" ? p.ten_cong_ty.v : r.company;
  return (await c.query("select kmc.sales_check_pricing_route($1, $2, $3, $4) r", [convId, phone ?? null, tax ?? null, company ?? null])).rows[0].r;
}
