/* Zalo cá nhân — xử lý webhook, lấy bù sau gián đoạn, vòng định kỳ (bước "sales" của tick).
   Khoảng gián đoạn chỉ chuyển "reconciled" sau khi đã quét lại các cuộc chat có tin trong khoảng đó THÀNH CÔNG. */
import type { PoolClient } from "pg";
import { sha256 } from "@/lib/util";
import type { ZaloEvent, ZaloProvider } from "./provider";
import { accountByProviderId, ingestZaloMessage, fetchFile, type IngestResult } from "./ingest";
import { onStatus, checkPendingLinks, expireLinks, type ZaloAccountRow } from "./accounts";

export async function handleEvent(c: PoolClient, orgId: string, p: ZaloProvider, ev: ZaloEvent, raw: string) {
  const provider = `zalo_${p.name}`;
  const ins = await c.query(
    `insert into kmc.webhook_events (org_id, provider, external_event_id, payload_hash, status) values ($1,$2,$3,$4,'received')
     on conflict (org_id, provider, external_event_id) do nothing returning id`, [orgId, provider, ev.eventId.slice(0, 120), sha256(raw)]);
  if (!ins.rowCount) return { duplicate: true };
  const evId = ins.rows[0].id as string;
  let res: IngestResult | { status: string } | { ignored: string };
  if (ev.kind === "message") {
    res = await ingestZaloMessage(c, await accountByProviderId(c, p.name, ev.message.accountId), ev.message, p);
  } else if (ev.kind === "status") {
    const acc = await accountByProviderId(c, p.name, ev.accountId);
    res = acc && ["linked", "disconnected"].includes(acc.status) ? { status: await onStatus(c, acc, ev.online, ev.reason, ev.at) } : { status: "nick chưa kết nối/đã thu hồi" };
  } else res = { ignored: ev.event };
  const stored = "stored" in res ? res.stored : true;
  await c.query("update kmc.webhook_events set status = $2, result_ref = $3 where id = $1",
    [evId, stored ? "processed" : "failed", "conversationId" in res ? res.conversationId ?? null : null]);
  return { duplicate: false, ...res };
}

/** Lấy bù một khoảng gián đoạn: quét cuộc chat có tin từ lúc mất kết nối, lùi trang tới trước mốc đó, ghi tin còn thiếu (chống trùng theo mã tin). */
export async function reconcileGap(c: PoolClient, p: ZaloProvider, gapId: string) {
  const g = (await c.query("select g.*, a.provider_account_id from kmc.zalo_gaps g join kmc.zalo_accounts a on a.id = g.account_id where g.id = $1", [gapId])).rows[0];
  const acc = (await c.query("select * from kmc.zalo_accounts where id = $1", [g.account_id])).rows[0] as ZaloAccountRow;
  if (acc.status !== "linked") return { ok: false, reason: `nick ${acc.status}` };
  const from = new Date(new Date(g.started_at).getTime() - 5 * 60_000);
  let cursor: string | null = acc.sync_cursor, syncCursor: string | null = null, threads = 0, stored = 0, seen = 0, pages = 0;
  await c.query("savepoint zr");
  try {
    do {
      const t = await p.listThreads(acc.provider_account_id!, cursor);
      syncCursor = t.syncCursor ?? syncCursor;
      for (const th of t.threads) {
        if (th.isGroup || (th.lastMessageAt && th.lastMessageAt < from)) continue;
        threads++;
        let before: string | null = null, guard = 0;
        do {
          const page = await p.listMessages(acc.provider_account_id!, th.id, before);
          for (const m of page.messages) {
            if (m.at < from) continue;
            seen++;
            if ((await ingestZaloMessage(c, acc, m, p)).stored) stored++;
          }
          const oldest = page.messages[0]?.at;
          before = oldest && oldest >= from ? page.nextBefore : null;
        } while (before && ++guard < 20);
      }
      cursor = t.nextCursor;
    } while (cursor && ++pages < 20);
    await c.query("update kmc.zalo_gaps set status = 'reconciled', reconciled_at = now(), detail = detail || $2 where id = $1",
      [gapId, JSON.stringify({ threads, seen, stored })]);
    if (syncCursor) await c.query("update kmc.zalo_accounts set sync_cursor = $2 where id = $1", [acc.id, syncCursor]);
    await c.query("release savepoint zr");
    return { ok: true, threads, seen, stored };
  } catch (e) {
    await c.query("rollback to savepoint zr");   // lấy bù dở dang không được tính là đã đối soát
    const attempts = Number(g.detail?.attempts ?? 0) + 1;
    await c.query("update kmc.zalo_gaps set status = $2, detail = detail || $3 where id = $1",
      [gapId, attempts >= 5 ? "failed" : "pending_reconcile", JSON.stringify({ attempts, last_error: (e as Error).message.slice(0, 300) })]);
    return { ok: false, reason: (e as Error).message };
  }
}

/** Vòng định kỳ: hết hạn lượt kết nối, ghép nick mới, lấy bù gián đoạn, tải lại tệp chưa tải được. */
export async function zaloTick(c: PoolClient, p: ZaloProvider | null) {
  const out: Record<string, unknown> = { expired: await expireLinks(c) };
  if (!p) return { ...out, provider: "Chưa cấu hình nhà cung cấp" };
  try { out.links = await checkPendingLinks(c, p); } catch (e) { out.links = { error: (e as Error).message.slice(0, 200) }; }
  const gaps = (await c.query("select id from kmc.zalo_gaps where status = 'pending_reconcile' order by started_at limit 5")).rows;
  out.reconciled = [];
  for (const g of gaps) (out.reconciled as unknown[]).push(await reconcileGap(c, p, g.id));
  const files = (await c.query("select id from kmc.sales_message_files where fetch_status = 'pending' and source_url is not null order by created_at limit 10")).rows;
  for (const f of files) await fetchFile(c, f.id, p);
  out.files = files.length;
  return out;
}
