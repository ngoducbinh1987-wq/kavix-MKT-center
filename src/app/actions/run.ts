import "server-only";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { AppError } from "@/lib/util";
import { auditDenied } from "@/lib/api";
import type { SessionUser } from "@/lib/auth-core";

/** Run a mutation then redirect back with a flash message (?ok= / ?err=). Works without client JS. */
export async function runAction(back: string, fn: () => Promise<string | { msg: string; to: string } | void>, u?: SessionUser): Promise<never> {
  let msg = "Đã lưu";
  let ok = true;
  try {
    const r = await fn();
    if (typeof r === "string") msg = r;
    else if (r) { msg = r.msg; back = r.to; }
  } catch (e) {
    ok = false;
    if (e instanceof AppError) msg = e.message;
    else if (e instanceof ZodError) msg = "Dữ liệu không hợp lệ: " + e.issues.map((i) => i.message).join("; ");
    else if (e instanceof Error && /BUDGET_|RESERVATION_/.test(e.message)) msg = e.message;
    else {
      console.error("[action]", e);
      msg = "Lỗi hệ thống — đã ghi log";
    }
    if (u) await auditDenied(u, e);
  }
  revalidatePath("/", "layout");
  const sep = back.includes("?") ? "&" : "?";
  redirect(`${back}${sep}${ok ? "ok" : "err"}=${encodeURIComponent(msg)}`);
}

export const str = (f: FormData, k: string, max = 5000) => String(f.get(k) ?? "").trim().slice(0, max);
export const num = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? "").replace(/[.\s]/g, "").replace(",", ".");
  return v === "" ? null : Number(v);
};
export const safeBack = (f: FormData, fallback: string) => {
  const b = String(f.get("back") ?? "");
  return b.startsWith("/") && !b.startsWith("//") ? b : fallback;
};
