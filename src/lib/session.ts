import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveSession, type SessionUser } from "./auth-core";
import { can, type Permission } from "./rbac";
import { withOrg, type OrgCtx } from "./db";
import type { PoolClient } from "pg";
import { AppError } from "./util";
import { audit } from "./audit";

export const SESSION_COOKIE = "kmc_session";

export async function currentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  return resolveSession(jar.get(SESSION_COOKIE)?.value);
}

/** For server components/pages: redirect to login when not signed in; 403 page data when no permission. */
export async function requirePage(perm?: Permission): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) redirect("/login");
  if (perm && !can(u.role, perm)) redirect("/?denied=" + encodeURIComponent(perm));
  return u;
}

/** For server actions and route handlers: throws instead of redirecting. */
export async function requireAction(perm?: Permission): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) throw new AppError("UNAUTHENTICATED", "Phiên đăng nhập đã hết hạn", 401);
  if (perm && !can(u.role, perm)) {
    await audit({ orgId: u.orgId, actor: `user:${u.userId}` }, "permission.check", "permission", perm, "denied");
    throw new AppError("FORBIDDEN", "Bạn không có quyền thực hiện thao tác này", 403);
  }
  return u;
}

export function userCtx(u: SessionUser): OrgCtx {
  return { orgId: u.orgId, actor: `user:${u.userId}`, role: "kmc_web" };
}

export function db<T>(u: SessionUser, fn: (c: PoolClient) => Promise<T>) {
  return withOrg(userCtx(u), fn);
}

/** Mutations via route handlers must come from our own origin (CSRF defence; server actions check this too). */
export async function assertSameOrigin() {
  const h = await headers();
  const origin = h.get("origin");
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!origin || !host) throw new AppError("BAD_ORIGIN", "Thiếu Origin", 403);
  if (new URL(origin).host !== host) throw new AppError("BAD_ORIGIN", "Origin không hợp lệ", 403);
}
