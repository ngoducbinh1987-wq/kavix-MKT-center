/** A01 duyệt và đăng bài lên kavix.vn (CEO ủy quyền 06–07/12/2026).
 *  Công tắc: control.wpLiveAllowed + tài khoản WordPress có quyền đăng. Dừng khẩn cấp: kill switch "channel:wordpress".
 *  A01 chỉ ĐĂNG bản đã qua cả luật tự động lẫn AI kiểm duyệt đúng phiên bản; thiếu một trong hai thì chỉ tạo bản nháp. */
import type { PoolClient } from "pg";
import { executeAction, requestApproval } from "./approvals";
import { extractUrls } from "./qa/rules";
import { killSwitchActive, wpLiveAllowed } from "./control";

interface Version { id: string; version: number; hash: string; title: string; body: string; meta: Record<string, unknown> | null }

export async function liveEnabled(c: PoolClient): Promise<boolean> {
  return (await wpLiveAllowed(c)) && !!process.env.WP_PRODUCTION_URL && !!process.env.WP_PRODUCTION_USER && !!process.env.WP_PRODUCTION_APP_PASSWORD;
}

/** May A01 put this exact version live? */
export async function liveGate(c: PoolClient, v: Version): Promise<{ live: boolean; reason: string }> {
  if (!(await liveEnabled(c))) return { live: false, reason: "chưa bật đăng thật" };
  if ((await killSwitchActive(c, "channel:wordpress")).active) return { live: false, reason: "kênh WordPress đang dừng khẩn cấp" };
  if (!["real", "batch", "cache_hit"].includes(String(v.meta?.generated_by ?? ""))) return { live: false, reason: "bài không do AI viết đầy đủ — cần người xem" };
  const qa = (await c.query("select verdict, mode from kmc.qa_checks where artifact_ref = $1 and hash = $2 order by reviewed_at desc, id desc limit 1", [v.id, v.hash])).rows[0];
  if (qa?.verdict !== "pass" || qa.mode !== "rules+ai") return { live: false, reason: "chưa qua đủ kiểm duyệt (luật + AI) cho đúng phiên bản này" };
  return { live: true, reason: "" };
}

export function requestPublish(c: PoolClient, orgId: string, itemId: string, v: Version, live: boolean) {
  return requestApproval(c, {
    orgId, actionType: "publish_website", targetType: "content_item", targetId: itemId, hash: v.hash,
    scope: { channel: "wordpress", env: live ? "production" : "staging", wp_status: live ? "publish" : "draft", once: true },
    summary: `Bài "${v.title}" v${v.version} → ${live ? "đăng lên kavix.vn" : "bản nháp trên kavix.vn"} (${extractUrls(v.body).length} link)`,
    requestedByAgent: "A01",
  });
}

export async function a01Publish(c: PoolClient, orgId: string, itemId: string, v: Version, live: boolean, task: { taskId: string | null; rootId: string | null }) {
  const env = live ? "production" : "staging";
  const wpStatus = live ? "publish" : "draft";
  const ap = await requestPublish(c, orgId, itemId, v, live);
  await c.query("update kmc.approvals set status = 'approved', decided_at = now(), decision_note = $2 where id = $1 and status = 'pending'",
    [ap.id, `A01 tự duyệt (CEO ủy quyền 06/12/2026): QA pass đúng phiên bản ${v.hash.slice(0, 12)}`]);
  const key = `pub:${itemId}:${v.hash.slice(0, 16)}:${env}`;
  await c.query(`insert into kmc.publications (org_id, content_item_id, version_id, channel, environment, approval_id, status, idempotency_key)
    values ($1,$2,$3,'wordpress',$4,$5,'approved',$6) on conflict (channel, idempotency_key) do nothing`, [orgId, itemId, v.id, env, ap.id, key]);
  await executeAction(c, orgId, "agent:A01", { action_type: "publish_website", target_id: itemId, artifact_hash: v.hash,
    scope: { channel: "wordpress", env, wp_status: wpStatus }, idempotency_key: key, approval_id: ap.id, payload: { version_id: v.id } });
  await c.query("insert into kmc.a01_decisions (org_id, task_id, root_id, agent_id, level, action, owner_role, reason, detail) values ($1,$2,$3,'A01','a01','publish',null,$4,$5)",
    [orgId, task.taskId, task.rootId, `A01 duyệt ${live ? "đăng" : "tạo bản nháp"} "${v.title}" v${v.version}`.slice(0, 1000), JSON.stringify({ content_item_id: itemId, hash: v.hash, env })]);
}
