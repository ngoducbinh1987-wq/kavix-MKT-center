import { scrypt as _scrypt, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { withOrg, withSystem } from "./db";
import { randomToken, safeEqual, sha256 } from "./util";
import type { Role } from "./rbac";
import { audit } from "./audit";

const scrypt = promisify(_scrypt) as (pw: string, salt: Buffer, keylen: number, opts: object) => Promise<Buffer>;
const PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(pw: string): Promise<string> {
  if (pw.length < 10) throw new Error("Mật khẩu tối thiểu 10 ký tự");
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64, PARAMS);
  return `scrypt$${PARAMS.N}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, saltB64, keyB64] = stored.split("$");
  if (alg !== "scrypt" || !saltB64 || !keyB64) return false;
  const key = await scrypt(pw, Buffer.from(saltB64, "base64"), 64, { ...PARAMS, N: Number(n) });
  return safeEqual(key.toString("base64"), keyB64);
}

export interface SessionUser {
  userId: string;
  orgId: string;
  role: Role;
  fullName: string;
  email: string;
  orgSlug: string;
  orgName: string;
}

export const SESSION_TTL_HOURS = 12;
// Equalises timing when the email does not exist.
const DUMMY_HASH = "scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$" + Buffer.alloc(64).toString("base64");

// Simple in-process limiter (per instance). Production behind several instances should add an edge rate limit.
const attempts = new Map<string, { n: number; until: number }>();
export function loginRateLimited(key: string): boolean {
  const a = attempts.get(key);
  return !!a && a.n >= 5 && a.until > Date.now();
}
function noteFailure(key: string) {
  const a = attempts.get(key);
  const until = Date.now() + 15 * 60_000;
  attempts.set(key, { n: (a && a.until > Date.now() ? a.n : 0) + 1, until });
}

export async function login(email: string, password: string, ua: string, rateKey: string): Promise<{ token: string; user: SessionUser } | null> {
  if (loginRateLimited(rateKey) || loginRateLimited("email:" + email.toLowerCase())) return null;
  // shared across instances (serverless): 5 failures / 15 min per IP or per email
  const keys = [sha256("ip:" + rateKey), sha256("email:" + email.toLowerCase().trim())];
  if (await withSystem("kmc_web", async (c) => (await c.query("select kmc.login_throttled($1, 5, 900) t", [keys])).rows[0].t)) return null;
  const row = await withSystem("kmc_web", async (c) => (await c.query("select * from kmc.auth_find_user($1)", [email])).rows[0]);
  const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok || row.status !== "active") {
    noteFailure(rateKey);
    noteFailure("email:" + email.toLowerCase());
    await withSystem("kmc_web", (c) => c.query("select kmc.login_failed($1)", [keys]));
    if (row) await audit({ orgId: row.org_id, actor: `user:${row.id}` }, "auth.login", "user", row.id, "denied", {});
    return null;
  }
  const token = randomToken(32);
  await withOrg({ orgId: row.org_id, actor: `user:${row.id}` }, async (c) => {
    await c.query(
      "insert into kmc.sessions (token_hash, user_id, org_id, expires_at, user_agent) values ($1,$2,$3, now() + make_interval(hours => $4), $5)",
      [sha256(token), row.id, row.org_id, SESSION_TTL_HOURS, ua.slice(0, 200)],
    );
    await c.query("update kmc.users set last_login_at = now() where id = $1", [row.id]);
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,'auth.login','user',$3)", [row.org_id, `user:${row.id}`, row.id]);
  });
  const user = await resolveSession(token);
  return user ? { token, user } : null;
}

export async function resolveSession(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token || token.length < 20) return null;
  const r = await withSystem("kmc_web", async (c) => (await c.query("select * from kmc.session_resolve($1)", [sha256(token)])).rows[0]);
  if (!r) return null;
  return { userId: r.user_id, orgId: r.org_id, role: r.role, fullName: r.full_name, email: r.email, orgSlug: r.org_slug, orgName: r.org_name };
}

export async function revokeSession(user: SessionUser, token: string) {
  await withOrg({ orgId: user.orgId, actor: `user:${user.userId}` }, (c) =>
    c.query("update kmc.sessions set revoked_at = now() where token_hash = $1", [sha256(token)]),
  );
}
