/** Bài Facebook: AI soạn → luật kiểm → CEO bấm Duyệt → tự đăng đúng khung giờ lên trang Kavix Việt Nam (CEO đồng ý 08/12/2026).
 *  Không có đường nào đăng mà thiếu CEO duyệt đúng phiên bản. Dừng khẩn cấp: "channel:social". */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { addVersion, createContentItem, latestVersion, runContentQa } from "./content";
import { executeAction, requestApproval } from "./approvals";
import { fbConfigFromEnv } from "./adapters/facebook";
import type { Finding } from "./qa/rules";

/** Thứ Ba, Năm, Bảy lúc 09:00 giờ Việt Nam; mỗi khung một bài. */
const SLOT_DAYS = [2, 4, 6];
const SLOT_UTC_HOUR = 2;

export function nextSocialSlot(now: Date, taken: Date[]): Date {
  const used = new Set(taken.map((t) => t.getTime()));
  for (let d = 0; d < 120; d++) {
    const s = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + d, SLOT_UTC_HOUR));
    if (SLOT_DAYS.includes(s.getUTCDay()) && s.getTime() > now.getTime() + 10 * 60_000 && !used.has(s.getTime())) return s;
  }
  throw new AppError("NO_SLOT", "Lịch Facebook đã kín 120 ngày tới", 409);
}

export interface FacebookDraft { articleTitle: string; link: string; message: string; generatedBy: string; taskId: string | null; itemId?: string; extraFindings?: Finding[];
  /** Ảnh đã chỉnh (CEO 16/12/2026): đăng dạng ảnh + chữ + link; mã băm ảnh nằm trong phiên bản → duyệt đúng ảnh. */
  photo?: { sha256: string; kind?: "creative"; src_url?: string; asset_id?: string } | null }

/** Lưu nháp + chạy luật kiểm. Đạt thì gửi CEO duyệt; trượt thì giữ lại, không gửi. */
export async function saveFacebookDraft(c: PoolClient, orgId: string, d: FacebookDraft) {
  const title = `Bài Facebook: ${d.articleTitle}`.slice(0, 200);
  const itemId: string = d.itemId ?? (await createContentItem(c, orgId, { channel: "facebook", content_type: "social_post", target_url: d.link, title, task_id: d.taskId, created_by: "agent:A06" })).id;
  const v = await addVersion(c, orgId, itemId, { title, body: d.message, claim_ids: [], meta: { link: d.link, cta: "Xem bài trên kavix.vn", generated_by: d.generatedBy, ...(d.photo ? { photo: d.photo } : {}) } }, "agent:A06");
  const qa = await runContentQa(c, orgId, v.id, "agent:A10", d.extraFindings ?? []);
  const problems = (qa.findings as Finding[]).filter((f) => f.severity === "fail").map((f) => f.message);
  if (qa.verdict !== "pass" || d.generatedBy === "mock") return { itemId, approvalId: null, problems };
  const ap = await requestApproval(c, { orgId, actionType: "publish_social", targetType: "content_item", targetId: itemId, hash: v.hash, ttlHours: 24 * 7, requestedByAgent: "A06",
    scope: { channel: "social", env: "production", page: "Kavix Việt Nam", link: d.link, once: true, ...(d.photo ? { photo_sha256: d.photo.sha256 } : {}) },
    summary: `Đăng Facebook${d.photo ? (d.photo.kind === "creative" ? " (ảnh Creative Studio, A14 đã duyệt)" : " (ảnh đã chỉnh + logo, hotline)") : ""}: ${d.articleTitle}`.slice(0, 200) });
  return { itemId, approvalId: ap.id, problems };
}

/** CEO vừa duyệt → xếp vào khung giờ trống gần nhất. Lỗi ở đây hủy luôn lượt duyệt (không để "đã duyệt" mà không đăng). */
export async function scheduleSocial(c: PoolClient, orgId: string, actor: string, approvalId: string, now = new Date()): Promise<Date> {
  if (!fbConfigFromEnv()) throw new AppError("FB_NOT_CONFIGURED", "Máy chủ chưa có mã truy cập Facebook nên chưa đăng được. Nhập mã rồi duyệt lại.", 409);
  const ap = (await c.query("select * from kmc.approvals where id = $1", [approvalId])).rows[0];
  const item = (await c.query("select channel from kmc.content_items where id = $1", [ap.target_id])).rows[0];
  if (item?.channel !== "facebook") throw new AppError("CHANNEL", "Chỉ đăng được nội dung kênh Facebook", 422);
  const v = await latestVersion(c, ap.target_id);
  if (!v || v.hash !== ap.artifact_hash) throw new AppError("SUPERSEDED", "Nội dung đã đổi sau khi gửi duyệt", 409);
  if (v.meta?.generated_by === "mock") throw new AppError("MOCK", "Bài mô phỏng, không được đăng", 422);
  await c.query("select pg_advisory_xact_lock(hashtext('kmc-social-slot' || $1))", [orgId]);
  const taken = (await c.query("select scheduled_at from kmc.publications where channel = 'facebook' and scheduled_at is not null and status not in ('cancelled','failed')")).rows.map((r) => new Date(r.scheduled_at));
  const slot = nextSocialSlot(now, taken);
  const key = `fb:${ap.target_id}:${v.hash.slice(0, 16)}`;
  const link = typeof v.meta?.link === "string" ? v.meta.link : null;
  const r = await executeAction(c, orgId, actor, { action_type: "publish_social", target_id: ap.target_id, artifact_hash: v.hash, scope: { channel: "social", env: "production" },
    idempotency_key: key, approval_id: approvalId, payload: { version_id: v.id, link } });
  if (r.outboxId) await c.query("update kmc.outbox set next_retry_at = $2 where id = $1", [r.outboxId, slot]);
  await c.query(`insert into kmc.publications (org_id, content_item_id, version_id, channel, environment, approval_id, status, idempotency_key, scheduled_at)
    values ($1,$2,$3,'facebook','production',$4,'scheduled',$5,$6) on conflict (channel, idempotency_key) do nothing`, [orgId, ap.target_id, v.id, approvalId, key, slot]);
  await c.query("update kmc.content_items set status = 'scheduled' where id = $1", [ap.target_id]);
  return slot;
}
