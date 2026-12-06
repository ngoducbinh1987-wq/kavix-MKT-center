/* Create (or reset) a user. Prints a one-time random password to the terminal only — never commit it, never paste it in chat.
   Usage: npm run user:create -- --email ceo@kavix.vn --name "Ngô Đức Bình" --role ceo [--provinces "Hà Nội,Hưng Yên"] [--sales-lead] */
import { Client } from "pg";
import { randomBytes } from "node:crypto";
import { hashPassword } from "../src/lib/auth-core";
import { ROLES, type Role } from "../src/lib/rbac";

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const email = arg("email");
  const name = arg("name");
  const role = arg("role") as Role | undefined;
  if (!email || !name || !role || !ROLES.includes(role)) throw new Error(`Thiếu --email/--name/--role (${ROLES.join("|")})`);
  const password = randomBytes(12).toString("base64url");
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  await c.query("begin");
  await c.query("set local role kmc_definer");
  const org = (await c.query("select id from kmc.organizations where slug = $1", [arg("org") ?? "kavix"])).rows[0];
  if (!org) throw new Error("Chưa có tổ chức — chạy npm run db:seed trước");
  await c.query(
    `insert into kmc.users (org_id, email, full_name, role, password_hash, provinces, is_sales_lead) values ($1,$2,$3,$4,$5,$6,$7)
     on conflict (lower(email)) do update set full_name = excluded.full_name, role = excluded.role, password_hash = excluded.password_hash,
       provinces = excluded.provinces, is_sales_lead = excluded.is_sales_lead, status = 'active'`,
    [org.id, email.toLowerCase(), name, role, await hashPassword(password), (arg("provinces") ?? "").split(",").map((s) => s.trim()).filter(Boolean), process.argv.includes("--sales-lead")],
  );
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:cli','user.upsert','user',$2,$3)", [org.id, email, JSON.stringify({ role })]);
  await c.query("commit");
  await c.end();
  console.log(`Đã tạo/cập nhật ${email} (${role}). Mật khẩu một lần: ${password}\nĐổi mật khẩu sau khi đăng nhập lần đầu.`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
