/* Đặt mật khẩu CEO cho máy chủ chạy thử. Đọc từ stdin: dòng 1 = email, dòng 2 = mật khẩu. Không in mật khẩu, không ghi log.
   DATABASE_URL=<owner> tsx scripts/v3-set-password.ts */
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { hashPassword } from "../src/lib/auth-core";

async function main() {
  if (process.env.APP_ENV !== "staging") throw new Error("Chi dung tren may chu chay thu (APP_ENV=staging)");
  const [email = "", pw = ""] = readFileSync(0, "utf8").split("\n").map((s) => s.replace(/\r$/, ""));
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Email khong hop le");
  const hash = await hashPassword(pw);
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query("begin");
    await c.query("set local role kmc_definer");
    const org = (await c.query("select id from kmc.organizations where slug = 'kavix'")).rows[0];
    if (!org) throw new Error("Chua co to chuc kavix");
    await c.query(
      `insert into kmc.users (org_id, email, full_name, role, password_hash, provinces, is_sales_lead) values ($1,$2,'CEO','ceo',$3,'{}',false)
       on conflict (lower(email)) do update set password_hash = excluded.password_hash, role = 'ceo', status = 'active'`,
      [org.id, email.toLowerCase(), hash],
    );
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:cli','user.upsert','user',$2,$3)", [org.id, email.toLowerCase(), JSON.stringify({ role: "ceo" })]);
    await c.query("commit");
  } finally {
    await c.end();
  }
  console.log("Da dat mat khau KMC.");
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
