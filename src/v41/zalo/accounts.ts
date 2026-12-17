/* Zalo cá nhân — kết nối, xác minh, gián đoạn, thu hồi, bàn giao nick công việc của Sales.
   Luồng: quản trị viên chọn Sales + số công ty cấp → "Kết nối Zalo" (dòng pending, hạn 10 phút) → Sales quét QR
   (ZaChat: trong ứng dụng ZaChat; cầu nối tự host: QR hiện ngay trong KMC) → KMC thấy nick mới → dùng chính nick đó tra số được cấp
   → uid trùng mới gán cho Sales.
   Quét nhầm nick (uid khác) → 'mismatch', không gán, không lưu dữ liệu của nick đó. Hết hạn → 'expired'.
   Mọi thay đổi trạng thái/bàn giao được DB ghi nhật ký (kmc.zalo_account_guard). */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import type { Role } from "@/lib/rbac";
import { normalizePhone } from "@/core/dealer/normalize";
import { notifyRoles } from "@/agents/ctx";
import type { ZaloProvider } from "./provider";

export interface Admin { userId: string; role: Role; orgId: string }
export const LINK_TTL_MIN = 10;
const ADMIN_ROLES: Role[] = ["ceo", "admin"];
const assertAdmin = (w: Admin) => { if (!ADMIN_ROLES.includes(w.role)) throw new AppError("FORBIDDEN", "Chỉ quản trị viên/CEO quản lý nick Zalo", 403); };

export interface ZaloAccountRow {
  id: string; org_id: string; user_id: string; phone: string; provider: string; provider_account_id: string | null; zalo_uid: string | null;
  display_name: string | null; status: string; link_expires_at: Date | null; sync_cursor: string | null;
}

export async function startLink(c: PoolClient, w: Admin, x: { userId: string; phone: string; provider: ZaloProvider | null }) {
  assertAdmin(w);
  if (!x.provider) throw new AppError("ZALO_NOT_CONFIGURED", "Chưa cấu hình nhà cung cấp", 409);
  const phone = normalizePhone(x.phone);
  if (!phone) throw new AppError("BAD_PHONE", "Số điện thoại không hợp lệ", 422);
  const u = (await c.query("select id, role, status from kmc.users where id = $1", [x.userId])).rows[0];
  if (!u || u.status !== "active" || !["sales", "ceo", "admin"].includes(u.role)) throw new AppError("BAD_USER", "Nhân viên không hợp lệ hoặc đã khóa", 422);
  await expireLinks(c);
  const open = (await c.query("select status from kmc.zalo_accounts where (user_id = $1 or phone = $2) and status in ('pending','linked','disconnected') limit 1", [x.userId, phone])).rows[0];
  if (open) throw new AppError("ZALO_ALREADY_OPEN", open.status === "pending" ? "Đang có lượt kết nối chờ quét" : "Nhân viên hoặc số này đã có nick đang kết nối — thu hồi trước", 409);
  const r = (await c.query(
    `insert into kmc.zalo_accounts (org_id, user_id, phone, provider, link_expires_at) values ($1,$2,$3,$4, now() + make_interval(mins => $5)) returning id, link_expires_at`,
    [w.orgId, x.userId, phone, x.provider.name, LINK_TTL_MIN])).rows[0];
  let qr: string | null = null;
  if (x.provider.qrLinkViaApi && x.provider.startQrLink) {
    // Cầu nối cấp QR cho đúng số được cấp; lỗi → lượt kết nối hết hạn ngay, không để treo.
    await c.query("savepoint zl");
    try {
      const st = await x.provider.startQrLink(phone);
      qr = st.qr;
      await c.query("update kmc.zalo_accounts set link_session_id = $2, link_state = $3 where id = $1", [r.id, st.sessionId, st.state]);
      await c.query("release savepoint zl");
    } catch (e) {
      await c.query("rollback to savepoint zl");
      await c.query("update kmc.zalo_accounts set status = 'expired', link_expires_at = null, disconnect_reason = $2 where id = $1", [r.id, `Cầu nối không cấp được QR: ${(e as Error).message}`.slice(0, 300)]);
      // Lỗi này làm hủy cả giao dịch (không còn dòng nào ghi lại) → đưa lý do của cầu nối vào thông báo để biết nguyên nhân.
      const why = (e as Error).message.replace(/^Cầu nối Zalo /, "").slice(0, 160);
      throw new AppError("ZALO_QR_FAILED", `Cầu nối Zalo không cấp được QR (${why}) — kiểm tra cầu nối trên VPS rồi thử lại`, 502);
    }
  }
  return { id: r.id as string, expiresAt: r.link_expires_at as Date, qr, qrViaApi: x.provider.qrLinkViaApi };
}

/** Cầu nối có QR qua API: theo dõi lượt quét. Nick quét đúng số → xác minh lại bằng tra số rồi gán; sai nick/hết hạn → đóng lượt.
    Trả QR hiện tại để giao diện hiển thị (không lưu ảnh QR). */
export async function pollQrLink(c: PoolClient, w: Admin | null, linkId: string, p: ZaloProvider) {
  if (w) assertAdmin(w);
  const l = (await c.query("select * from kmc.zalo_accounts where id = $1", [linkId])).rows[0] as (ZaloAccountRow & { link_session_id: string | null; link_state: string | null }) | undefined;
  if (!l) throw new AppError("NOT_FOUND", "Không thấy lượt kết nối", 404);
  if (l.status !== "pending" || !l.link_session_id || !p.linkStatus) return { status: l.status, state: l.link_state, qr: null as string | null };
  const st = await p.linkStatus(l.link_session_id);
  if (st.state === "connected" && st.zaloUid) {
    // Kiểm lại phía KMC: chính nick đó tra số được cấp phải ra đúng uid của nó.
    const uid = await p.lookupPhone(st.sessionId, l.phone).catch(() => null);
    if (uid && uid === st.zaloUid) {
      await c.query(`update kmc.zalo_accounts set status = 'linked', provider_account_id = $2, zalo_uid = $3, display_name = coalesce($4, display_name),
                       verify_method = 'provider_phone_lookup', linked_at = now(), link_expires_at = null, link_state = 'connected', last_event_at = now()
                     where id = $1 and status = 'pending'`, [l.id, st.sessionId, st.zaloUid, st.displayName]);
      await queueInitialBackfill(c, l.id);
      return { status: "linked", state: "connected", qr: null };
    }
    if (uid) {
      await failLink(c, l, "mismatch", st, "Nick vừa quét không phải số được cấp", p);
      return { status: "mismatch", state: "mismatch", qr: null };
    }
    await c.query("update kmc.zalo_accounts set link_state = 'unverifiable' where id = $1", [l.id]);
    return { status: "pending", state: "unverifiable", qr: null };
  }
  if (st.state === "mismatch") { await failLink(c, l, "mismatch", st, "Nick vừa quét không phải số được cấp", p); return { status: "mismatch", state: st.state, qr: null }; }
  if (["expired", "declined", "failed"].includes(st.state)) {
    await c.query("update kmc.zalo_accounts set status = 'expired', link_state = $2, link_expires_at = null, disconnect_reason = $3 where id = $1 and status = 'pending'",
      [l.id, st.state, st.state === "declined" ? "Sales từ chối đăng nhập trên điện thoại" : st.state === "expired" ? "QR hết hạn" : "Đăng nhập Zalo lỗi"]);
    return { status: "expired", state: st.state, qr: null };
  }
  if (st.state !== l.link_state) await c.query("update kmc.zalo_accounts set link_state = $2 where id = $1", [l.id, st.state]);
  return { status: "pending", state: st.state, qr: st.qr, displayName: st.displayName };
}

async function failLink(c: PoolClient, l: ZaloAccountRow, status: "mismatch", st: { sessionId: string; zaloUid: string | null; displayName: string | null }, why: string, p: ZaloProvider) {
  await c.query(`update kmc.zalo_accounts set status = $2, link_state = 'mismatch', zalo_uid = $3, display_name = $4, link_expires_at = null, disconnect_reason = $5
                 where id = $1 and status = 'pending'`, [l.id, status, st.zaloUid, st.displayName, why]);
  await p.logout?.(st.sessionId).catch(() => undefined);   // hủy phiên nick lạ bên cầu nối, không giữ dữ liệu của nick đó
  await notifyRoles(c, l.org_id, ["ceo", "admin"], "zalo_link", "Quét nhầm nick Zalo",
    `Nick "${st.displayName ?? "?"}" không phải số ${l.phone}. Đã hủy phiên nick đó; bấm "Kết nối Zalo" lại và quét bằng đúng nick.`, "/sales/zalo", `zalo-mismatch:${l.id}`);
}

/** Ngay khi gán nick: xếp một lượt lấy bù lịch sử 1-1 (BACKFILL_DAYS ngày gần nhất mà nhà cung cấp còn giữ).
    Tin nhà cung cấp gửi sang TRƯỚC lúc KMC gán nick bị bỏ qua (nick chưa kết nối) và đã đánh dấu trùng theo mã sự kiện,
    nên phải lấy lại qua API danh sách tin (chống trùng theo mã tin). Chạy ở vòng zaloTick kế tiếp. */
export const BACKFILL_DAYS = 7;
export async function queueInitialBackfill(c: PoolClient, accountId: string) {
  await c.query(
    `insert into kmc.zalo_gaps (org_id, account_id, started_at, ended_at, reason, status, detail)
     select org_id, id, now() - make_interval(days => $2), now(), 'Lấy bù lịch sử khi vừa kết nối', 'pending_reconcile', '{"kind":"initial_backfill"}'
       from kmc.zalo_accounts where id = $1 and status = 'linked'`, [accountId, BACKFILL_DAYS]);
}

export async function expireLinks(c: PoolClient) {
  return (await c.query("update kmc.zalo_accounts set status = 'expired' where status = 'pending' and link_expires_at < now()")).rowCount ?? 0;
}

/** Ghép lượt kết nối đang chờ với nick mới xuất hiện bên nhà cung cấp, xác minh bằng tra số. Chạy mỗi phút và khi quản trị viên bấm "Kiểm tra". */
export async function checkPendingLinks(c: PoolClient, p: ZaloProvider) {
  await expireLinks(c);
  if (p.qrLinkViaApi && p.linkStatus) {
    const out = { linked: 0, mismatch: 0, waiting: 0, unverifiable: 0, expired: 0 };
    const rows = (await c.query("select id from kmc.zalo_accounts where status = 'pending' and provider = $1 and link_session_id is not null order by created_at", [p.name])).rows;
    for (const r of rows) {
      const x = await pollQrLink(c, null, r.id, p).catch(() => ({ status: "pending", state: "error" }));
      if (x.status === "linked") out.linked++; else if (x.status === "mismatch") out.mismatch++; else if (x.status === "expired") out.expired++;
      else if (x.state === "unverifiable") out.unverifiable++; else out.waiting++;
    }
    return out;
  }
  const pend = (await c.query("select * from kmc.zalo_accounts where status = 'pending' and provider = $1 order by created_at", [p.name])).rows as ZaloAccountRow[];
  if (!pend.length) return { linked: 0, mismatch: 0, waiting: 0, unverifiable: 0 };
  const bound = new Set((await c.query("select provider_account_id from kmc.zalo_accounts where provider = $1 and status in ('linked','disconnected')", [p.name])).rows.map((r) => r.provider_account_id));
  const free = (await p.listAccounts()).filter((a) => !bound.has(a.id));
  const out = { linked: 0, mismatch: 0, waiting: 0, unverifiable: 0 };
  const used = new Set<string>();
  const unmatched: { id: string; zaloUid: string; name: string | null }[] = [];
  for (const acc of free) {
    let hit: ZaloAccountRow | null = null, anyLookup = false;
    for (const l of pend) {
      if (used.has(l.id)) continue;
      const uid = await p.lookupPhone(acc.id, l.phone).catch(() => null);
      if (uid) anyLookup = true;
      if (uid && uid === acc.zaloUid) { hit = l; break; }
    }
    if (hit) {
      used.add(hit.id);
      await c.query(`update kmc.zalo_accounts set status = 'linked', provider_account_id = $2, zalo_uid = $3, display_name = $4, verify_method = 'provider_phone_lookup',
                       linked_at = now(), link_expires_at = null, last_event_at = now() where id = $1`, [hit.id, acc.id, acc.zaloUid, acc.name]);
      await queueInitialBackfill(c, hit.id);
      out.linked++;
    } else if (anyLookup) unmatched.push(acc); else out.unverifiable++;
  }
  // Quét nhầm: chỉ kết luận khi không mơ hồ (một lượt chờ, một nick lạ).
  const still = pend.filter((l) => !used.has(l.id));
  if (still.length === 1 && unmatched.length === 1) {
    await c.query(`update kmc.zalo_accounts set status = 'mismatch', provider_account_id = $2, zalo_uid = $3, display_name = $4, link_expires_at = null,
                     disconnect_reason = 'Nick vừa quét không phải số được cấp' where id = $1`, [still[0].id, unmatched[0].id, unmatched[0].zaloUid, unmatched[0].name]);
    await notifyRoles(c, still[0].org_id, ["ceo", "admin"], "zalo_link", "Quét nhầm nick Zalo",
      `Nick "${unmatched[0].name ?? "?"}" không phải số ${still[0].phone}. Gỡ nick này khỏi nhà cung cấp rồi kết nối lại.`, "/sales/zalo", `zalo-mismatch:${still[0].id}`);
    out.mismatch++;
  } else out.waiting = still.length;
  return out;
}

/** Nhà cung cấp không tra được số → quản trị viên tự đối chiếu (tên/ảnh trên điện thoại Sales) rồi xác nhận. Ghi rõ "xác minh thủ công". */
export async function manualVerify(c: PoolClient, w: Admin, linkId: string, providerAccountId: string, p: ZaloProvider) {
  assertAdmin(w);
  const acc = (await p.listAccounts()).find((a) => a.id === providerAccountId);
  if (!acc) throw new AppError("NOT_FOUND", "Không thấy nick bên nhà cung cấp", 404);
  const r = await c.query(`update kmc.zalo_accounts set status = 'linked', provider_account_id = $2, zalo_uid = $3, display_name = $4, verify_method = 'manual_admin',
                            linked_at = now(), link_expires_at = null, last_event_at = now() where id = $1 and status = 'pending'`, [linkId, acc.id, acc.zaloUid, acc.name]);
  if (!r.rowCount) throw new AppError("NOT_PENDING", "Lượt kết nối không còn chờ (hết hạn hoặc đã xử lý)", 409);
  await queueInitialBackfill(c, linkId);
}

/** Thu hồi trong KMC: dừng nhận dữ liệu mới ngay (webhook/lấy bù bỏ qua nick này). Lịch sử đã lưu giữ nguyên. */
export async function revoke(c: PoolClient, w: Admin, id: string, note: string, p?: ZaloProvider | null) {
  assertAdmin(w);
  if (!note.trim()) throw new AppError("NOTE_REQUIRED", "Ghi lý do thu hồi", 422);
  const r = await c.query(`update kmc.zalo_accounts set status = 'revoked', revoked_at = now(), revoked_by = $2, revoke_note = $3, link_expires_at = null
                            where id = $1 and status <> 'revoked'`, [id, `user:${w.userId}`, note.slice(0, 300)]);
  if (!r.rowCount) throw new AppError("NOT_FOUND", "Không thấy kết nối hoặc đã thu hồi", 404);
  await c.query("update kmc.zalo_gaps set status = 'failed', detail = detail || '{\"note\":\"Đã thu hồi — không lấy bù\"}' where account_id = $1 and status in ('open','pending_reconcile')", [id]);
  // Cầu nối tự host: hủy luôn phiên Zalo bên cầu nối. Lỗi mạng không chặn thu hồi trong KMC (webhook của nick đã thu hồi bị bỏ qua).
  const acc = (await c.query("select provider, provider_account_id, link_session_id from kmc.zalo_accounts where id = $1", [id])).rows[0];
  const target = acc?.provider_account_id ?? acc?.link_session_id;
  if (p?.logout && acc?.provider === p.name && target) await p.logout(target).catch(() => undefined);
}

/** Bàn giao nick cho Sales khác (nghỉ việc, đổi tuyến). Hội thoại đang mở chuyển người phụ trách; tin cũ vẫn ghi đúng người gửi lúc đó. */
export async function handoverAccount(c: PoolClient, w: Admin, id: string, toUserId: string, note: string) {
  assertAdmin(w);
  const u = (await c.query("select id from kmc.users where id = $1 and status = 'active' and role in ('sales','ceo','admin')", [toUserId])).rows[0];
  if (!u) throw new AppError("BAD_USER", "Người nhận không hợp lệ", 422);
  if ((await c.query("select 1 from kmc.zalo_accounts where user_id = $1 and status in ('pending','linked','disconnected') and id <> $2", [toUserId, id])).rowCount)
    throw new AppError("ZALO_ALREADY_OPEN", "Người nhận đã có nick Zalo đang kết nối — thu hồi nick đó trước", 409);
  const r = await c.query("update kmc.zalo_accounts set user_id = $2 where id = $1 and status in ('linked','disconnected') returning org_id", [id, toUserId]);
  if (!r.rowCount) throw new AppError("NOT_FOUND", "Chỉ bàn giao nick đang kết nối", 404);
  await c.query(`update kmc.sales_conversations set owner_user_id = $2, handover_at = now(), handover_reason = $3
                  where zalo_account_id = $1 and stage not in ('won','lost')`, [id, toUserId, `Bàn giao nick Zalo: ${note}`.slice(0, 300)]);
}

/** Sự kiện trạng thái từ nhà cung cấp: mất kết nối → mở khoảng gián đoạn; nối lại → chờ đối soát (chưa coi là đã lấy bù). */
export async function onStatus(c: PoolClient, acc: ZaloAccountRow, online: boolean, reason: string | null, at: Date) {
  if (!online && acc.status === "linked") {
    await c.query("update kmc.zalo_accounts set status = 'disconnected', disconnected_at = $2, disconnect_reason = $3, last_event_at = now() where id = $1", [acc.id, at, reason]);
    await c.query("insert into kmc.zalo_gaps (org_id, account_id, started_at, reason) values ($1,$2,$3,$4) on conflict do nothing", [acc.org_id, acc.id, at, reason]);
    const why = reason === "authorization_revoked" ? "quyền bị thu hồi" : reason === "kicked" || reason === "duplicate_login" ? "nick đăng nhập nơi khác/bị đăng xuất" : "mất kết nối";
    await notifyRoles(c, acc.org_id, ["ceo", "admin"], "zalo_link", "Nick Zalo Sales mất kết nối", `${acc.display_name ?? acc.phone}: ${why}. Sales quét lại QR trong ứng dụng nhà cung cấp.`,
      "/sales/zalo", `zalo-down:${acc.id}:${at.toISOString().slice(0, 13)}`);
    return "disconnected";
  }
  if (online && acc.status === "disconnected") {
    await c.query("update kmc.zalo_accounts set status = 'linked', disconnect_reason = null, last_event_at = now() where id = $1", [acc.id]);
    await c.query("update kmc.zalo_gaps set status = 'pending_reconcile', ended_at = greatest($2, started_at) where account_id = $1 and status = 'open'", [acc.id, at]);
    return "reconnected";
  }
  await c.query("update kmc.zalo_accounts set last_event_at = now() where id = $1", [acc.id]);
  return "noop";
}
