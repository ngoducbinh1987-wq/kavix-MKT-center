/* Canh cổng HTTPS Video Worker (18/12/2026: cổng 10443 mất 2 lần do Caddyfile bị sinh lại → kéo thả báo "Không kết nối được Video Worker").
   Mỗi tick gọi <worker_public_url>/health (0 đ). Đổi trạng thái → ghi audit; mất kết nối → báo CEO kèm lệnh sửa (1 lần/ngày). */
import type { PoolClient } from "pg";

export const FIX_CMD = "sudo kavix-caddy-keep (nếu chưa có lệnh này: chạy lại deploy/video/enable-https.sh)";

export async function probeVideoWorker(c: PoolClient, orgId: string, fetcher: typeof fetch = fetch): Promise<number> {
  const url = (await c.query("select value->>'worker_public_url' u from kmc.org_settings where key = 'video_studio'")).rows[0]?.u as string | undefined;
  if (!url) return 0;
  let ok = false, why = "";
  try { const r = await fetcher(`${url.replace(/\/+$/, "")}/health`, { signal: AbortSignal.timeout(8000) }); ok = r.status === 200; if (!ok) why = `HTTP ${r.status}`; }
  catch (e) { why = (e as Error).message.slice(0, 200); }
  const last = (await c.query("select detail->>'ok' ok from kmc.audit_logs where action = 'video.worker_probe' order by created_at desc limit 1")).rows[0]?.ok;
  if (last !== String(ok)) await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:video','video.worker_probe','video_worker',$2,$3)",
    [orgId, url, JSON.stringify({ ok, why: why || null })]);
  if (!ok) {
    const day = (await c.query("select ((now() at time zone 'Asia/Ho_Chi_Minh')::date)::text d")).rows[0].d;
    await c.query(
      `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
       select $1, u.id, 'a01_assigned', 'Video Worker mất kết nối HTTPS', $2, '/content/video', $3 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = 'ceo' on conflict do nothing`,
      [orgId, `Không gọi được ${url}/health (${why}). Kéo thả tư liệu sẽ lỗi. Trên VPS chạy: ${FIX_CMD}`, `video-worker-down:${day}`]);
  }
  return ok ? 0 : 1;
}
