/* Đăng video đã duyệt lên Fanpage (CEO 15/12/2026). Chạy trong outbox: phê duyệt + mã băm + nút dừng đã kiểm ngay trước đó.
   Byte video lấy từ Video Worker bằng URL ký (1 giờ), đối chiếu sha256 với bản CEO duyệt rồi mới gửi Meta. */
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { metaAdsConfigFromEnv } from "@/v31/ads/meta";
import { metaPagePostVideo } from "@/v31/ads/meta_messages";
import { signGet } from "./sign";

const MAX_BYTES = 200_000_000;

export async function loadApprovedRender(c: PoolClient, jobId: string, sha: string) {
  const j = (await c.query("select output_path, output_sha256, status from kmc.video_jobs where id = $1 and kind = 'render'", [jobId])).rows[0];
  if (!j || j.status !== "succeeded" || !j.output_path) throw new Error("Bản render không còn");
  if (j.output_sha256 !== sha) throw new Error("Tệp video khác bản CEO đã duyệt");
  const base = (await c.query("select value->>'worker_public_url' url from kmc.org_settings where key = 'video_studio'")).rows[0]?.url as string | undefined;
  return { path: j.output_path as string, base: base ?? null };
}

export async function fetchRender(base: string, rel: string, sha: string, f: typeof fetch = fetch): Promise<Buffer> {
  const token = process.env.VIDEO_WORKER_TOKEN ?? "";
  if (token.length < 32) throw new Error("Máy chủ chưa có VIDEO_WORKER_TOKEN");
  const r = await f(base + signGet(token, rel, 3600), { signal: AbortSignal.timeout(90_000) });
  if (!r.ok) throw new Error(`Không tải được video từ worker (${r.status})`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > MAX_BYTES) throw new Error("Video quá lớn để đăng");
  if (createHash("sha256").update(b).digest("hex") !== sha) throw new Error("Tệp tải về khác mã băm bản đã duyệt — không đăng");
  return b;
}

export async function postVideoToPage(bytes: Buffer, title: string, caption: string) {
  const cfg = metaAdsConfigFromEnv();
  if (!cfg) throw new Error("Máy chủ chưa có quyền Meta (META_ACCESS_TOKEN)");
  return metaPagePostVideo(cfg, bytes, title, caption);
}
