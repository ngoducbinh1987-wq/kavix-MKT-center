/* Liên kết có chữ ký (HMAC, hết hạn) giữa KMC và Video Worker: tải tư liệu lên worker, xem/tải video từ worker.
   Byte video không đi qua Vercel; trình duyệt nói chuyện thẳng với worker bằng URL do KMC ký. Khóa ký suy ra từ VIDEO_WORKER_TOKEN. */
import { createHmac, timingSafeEqual } from "node:crypto";

export const fileKey = (token: string) => createHmac("sha256", token).update("kmc-video-file-url-v1").digest("hex");
const mac = (key: string, data: string) => createHmac("sha256", key).update(data).digest("base64url");

export interface UploadMeta { rights: "owned" | "licensed" | "needs_review"; approved: boolean; subject?: string | null; tags: string[]; product_codes: string[]; source: "upload" | "drive"; source_ref?: string | null; uploaded_by: string }

export function signGet(token: string, rel: string, ttlSec = 3600, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + ttlSec;
  return `/f/${rel}?exp=${exp}&sig=${mac(fileKey(token), `get:${rel}:${exp}`)}`;
}
export function signUpload(token: string, meta: UploadMeta, ttlSec = 1800, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + ttlSec;
  const m = Buffer.from(JSON.stringify(meta)).toString("base64url");
  return `/upload?exp=${exp}&meta=${m}&sig=${mac(fileKey(token), `put:${m}:${exp}`)}`;
}
export function verify(token: string, kind: "get" | "put", subject: string, exp: string, sig: string, now = Date.now()): boolean {
  if (!/^\d{10}$/.test(exp) || Number(exp) * 1000 < now) return false;
  const want = Buffer.from(mac(fileKey(token), `${kind}:${subject}:${exp}`));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
