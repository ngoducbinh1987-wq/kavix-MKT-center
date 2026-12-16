/* Kênh đồng bộ số đo Max từ bộ thu statusLine → KMC. Chỉ GHI được rm_quota_snapshots (quyền tối thiểu).
   Xác thực HMAC-SHA256 (RM_QUOTA_INGEST_SECRET ≥ 32 ký tự, chỉ ở máy chủ + máy CEO), chống phát lại bằng mốc giờ ±300 s + nonce dùng một lần.
   Không nhận nguyên JSON statusLine: chỉ rate_limits.five_hour/seven_day + account_ref ẩn danh + measured_at. */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { parseStatusLine } from "./quota";

export const MAX_BODY = 2048;
export function sign(secret: string, ts: string, nonce: string, body: string) {
  return createHmac("sha256", secret).update(`${ts}.${nonce}.${body}`).digest("hex");
}

export function verifySignature(secret: string | undefined, h: { ts: string | null; nonce: string | null; sig: string | null }, body: string, now = Date.now()): string | null {
  if (!secret || secret.length < 32) return "Kênh đồng bộ chưa bật (thiếu RM_QUOTA_INGEST_SECRET)";
  if (!h.ts || !h.nonce || !h.sig) return "Thiếu chữ ký";
  if (!/^\d{10}$/.test(h.ts) || Math.abs(now / 1000 - Number(h.ts)) > 300) return "Mốc giờ lệch quá 300 s";
  if (!/^[0-9a-f]{32,64}$/.test(h.nonce)) return "Nonce không hợp lệ";
  if (body.length > MAX_BODY) return "Dữ liệu quá lớn";
  const want = Buffer.from(sign(secret, h.ts, h.nonce, body)), got = Buffer.from(h.sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return "Sai chữ ký";
  return null;
}

/** Ghi số đo đã xác thực. Nonce trùng → từ chối (phát lại). */
export async function ingestQuota(c: PoolClient, orgId: string, nonce: string, body: string, now = new Date()): Promise<{ saved: number; problems: string[] }> {
  let j: { account_ref?: unknown; measured_at?: unknown; rate_limits?: unknown };
  try { j = JSON.parse(body); } catch { throw new AppError("BAD_JSON", "JSON không hợp lệ"); }
  const ref = typeof j.account_ref === "string" && /^[0-9a-f]{16}$/.test(j.account_ref) ? j.account_ref : null;
  if (!ref) throw new AppError("BAD_ACCOUNT", "account_ref phải là mã băm 16 ký tự hex");
  const measured = typeof j.measured_at === "number" && j.measured_at > 1e9 && j.measured_at < 1e10 ? new Date(j.measured_at * 1000) : null;
  if (!measured || Math.abs(measured.getTime() - now.getTime()) > 10 * 60_000) throw new AppError("BAD_TIME", "measured_at (epoch giây) lệch quá 10 phút");
  const n = await c.query("insert into kmc.rm_ingest_nonces (org_id, nonce) values ($1,$2) on conflict do nothing", [orgId, nonce]);
  if (!n.rowCount) throw new AppError("REPLAY", "Nonce đã dùng — từ chối phát lại");
  const p = parseStatusLine({ rate_limits: j.rate_limits }, now);
  for (const w of p.windows) {
    await c.query(
      `insert into kmc.rm_quota_snapshots (org_id, account_ref, quota_window, used_pct, resets_at, measured_at, origin, entered_by)
       values ($1,$2,$3,$4,$5,$6,'VERIFIED','statusline')`, [orgId, ref, w.window, w.usedPct, w.resetsAt, measured]);
  }
  // Dọn nonce cũ (cửa sổ chống phát lại 300 s; giữ 1 ngày). Không nuốt lỗi trong transaction.
  await c.query("delete from kmc.rm_ingest_nonces where seen_at < now() - interval '1 day'");
  return { saved: p.windows.length, problems: p.problems };
}
