import { hmacHex, safeEqual } from "@/lib/util";

/** Verify X-KMC-Signature = "sha256=" + HMAC_SHA256(secret, `${timestamp}.${rawBody}`), timestamp within 5 minutes. */
export function verifyWebhook(rawBody: string, ts: string | null, sig: string | null, secret: string | undefined, now = Date.now()): { ok: boolean; reason?: string } {
  if (!secret) return { ok: false, reason: "secret not configured" };
  if (!ts || !sig) return { ok: false, reason: "missing signature headers" };
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > 300) return { ok: false, reason: "timestamp outside 5 minute window" };
  const expected = "sha256=" + hmacHex(secret, `${ts}.${rawBody}`);
  return safeEqual(expected, sig) ? { ok: true } : { ok: false, reason: "bad signature" };
}

const hits = new Map<string, number[]>();
export function rateLimited(key: string, limit = 60, windowMs = 60_000): boolean {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((x) => now - x < windowMs);
  arr.push(now);
  hits.set(key, arr);
  return arr.length > limit;
}
