/* KMC 4.1 — Bộ gửi tin Sales (nhánh của outbox dispatcher). Kiểm lại toàn bộ điều kiện bằng DB ngay trước khi gửi
   (kmc.sales_assert_sendable): kill switch, kênh bật, 24 giờ, Sales tiếp quản, ngừng liên hệ, phê duyệt khớp mã băm, báo giá đã duyệt. */
import { withOrg } from "@/lib/db";
import { UnknownOutcomeError } from "@/core/adapters/wordpress";
import { metaAdsConfigFromEnv, type MetaAdsConfig } from "@/v31/ads/meta";
import { sendMessenger, findSentCopy, UnknownSendOutcome } from "./messenger";

type Fetch = typeof fetch;
interface OutboxRow { id: string; target_id: string; status: string; attempts: number; created_at: Date }

export async function dispatchSalesMessage(orgId: string, o: OutboxRow, deps: { cfg?: MetaAdsConfig | null; f?: Fetch } = {}) {
  const ctx = { orgId, actor: "system:outbox", role: "kmc_worker" as const };
  const prep = await withOrg(ctx, async (c) => {
    const m = (await c.query(`select m.*, c.channel, c.customer_ext_id, c.external_thread_id, c.lead_id from kmc.sales_messages m
                                join kmc.sales_conversations c on c.id = m.conversation_id where m.id = $1 for update of m`, [o.target_id])).rows[0];
    if (!m) return { blocked: "Không thấy tin" };
    if (m.status === "sent") return { done: true };
    await c.query("savepoint chk");
    try { await c.query("select kmc.sales_assert_sendable($1)", [m.id]); await c.query("release savepoint chk"); }
    catch (e) {
      await c.query("rollback to savepoint chk");
      const why = (e as Error).message.slice(0, 300);
      await c.query("update kmc.sales_messages set status = 'blocked', block_reason = $2 where id = $1", [m.id, `Chặn lúc gửi: ${why}`]);
      await c.query("update kmc.outbox set status = 'blocked', last_error = $2 where id = $1", [o.id, why]);
      return { blockedDone: true };
    }
    return { m };
  });
  if ("done" in prep || "blockedDone" in prep) {
    if ("done" in prep) await withOrg(ctx, (c) => c.query("update kmc.outbox set status = 'sent' where id = $1", [o.id]));
    return;
  }
  if ("blocked" in prep) { await withOrg(ctx, (c) => c.query("update kmc.outbox set status = 'blocked', last_error = $2 where id = $1", [o.id, prep.blocked])); return; }
  const m = prep.m;
  if (m.channel !== "messenger") { await withOrg(ctx, (c) => c.query("update kmc.outbox set status = 'blocked', last_error = 'Kênh chưa có bộ gửi' where id = $1", [o.id])); return; }
  const cfg = deps.cfg === undefined ? metaAdsConfigFromEnv() : deps.cfg;
  if (!cfg?.pageId || !m.customer_ext_id) { await withOrg(ctx, (c) => c.query("update kmc.outbox set status = 'blocked', last_error = 'Thiếu cấu hình trang/mã khách' where id = $1", [o.id])); return; }
  let extId: string | null = null;
  // Lần trước không rõ kết quả → đối chiếu hộp thư trước, không gửi lại mù (chống gửi trùng).
  if (o.attempts > 1) extId = await findSentCopy(cfg, m.external_thread_id, m.body, new Date(o.created_at), deps.f);
  if (!extId) {
    try { extId = (await sendMessenger(cfg, m.customer_ext_id, m.body, deps.f)).messageId; }
    catch (e) {
      if (e instanceof UnknownSendOutcome) throw new UnknownOutcomeError(e.message);
      throw e;
    }
  }
  await withOrg(ctx, async (c) => {
    await c.query("update kmc.sales_messages set status = 'sent', external_msg_id = $2, platform_at = now(), block_reason = null where id = $1", [m.id, extId]);
    await c.query("update kmc.sales_conversations set last_outbound_at = now(), stage = case when $2::uuid is not null and stage not in ('won','lost','negotiating') then 'quoted' else stage end where id = $1", [m.conversation_id, m.quote_id]);
    await c.query("update kmc.approvals set status = 'used' where id = $1 and status = 'approved'", [m.approval_id]);
    if (m.quote_id) await c.query("update kmc.quotes set status = 'sent' where id = $1 and status = 'approved'", [m.quote_id]);
    await c.query("update kmc.outbox set status = 'sent', external_id = $2, last_error = null where id = $1", [o.id, extId]);
    if (m.lead_id) await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'note','system:outbox',$3)",
      [orgId, m.lead_id, `${m.author_kind === "sales_ai" ? "Sales AI" : m.quote_id ? "Báo giá" : "Sales"} đã nhắn khách (Messenger)`]);
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:outbox','sales.send','sales_message',$2,$3)",
      [orgId, m.id, JSON.stringify({ channel: m.channel, external_id: extId, approval_id: m.approval_id, quote_id: m.quote_id })]);
  });
}
