/* KMC V3 — cửa API cho dịch vụ riêng (Paperclip, n8n): mã bí mật trong biến môi trường, so sánh không lộ thời gian, thiếu mã → đóng cửa. */
import { safeEqual } from "@/lib/util";
import { withSystem } from "@/lib/db";

export function bearerOk(header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 32 || !header?.startsWith("Bearer ") || header.length > 400) return false;
  return safeEqual(header.slice(7), secret);
}
export async function defaultOrg(): Promise<string | null> {
  return withSystem("kmc_web", async (c) => (await c.query("select kmc.org_id_by_slug($1) id", [process.env.DEFAULT_ORG_SLUG ?? "kavix"])).rows[0]?.id ?? null);
}
