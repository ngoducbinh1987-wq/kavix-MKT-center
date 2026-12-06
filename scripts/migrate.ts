/* Apply SQL migrations in db/migrations in order. Tracks applied files in kmc_meta.migrations.
   Usage: DATABASE_URL=... npm run db:migrate            (never point at production without approval) */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { Client } from "pg";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  if (/prod/i.test(process.env.APP_ENV ?? "") && process.env.ALLOW_PROD_MIGRATION !== "yes") {
    throw new Error("Refusing to migrate a production environment without ALLOW_PROD_MIGRATION=yes");
  }
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query(`create schema if not exists kmc_meta;
    create table if not exists kmc_meta.migrations (name text primary key, sha256 text not null, applied_at timestamptz not null default now())`);
  const dir = join(process.cwd(), "db", "migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    const sql = readFileSync(join(dir, f), "utf8");
    const sha = createHash("sha256").update(sql).digest("hex");
    const done = await client.query("select sha256 from kmc_meta.migrations where name = $1", [f]);
    if (done.rowCount) {
      if (done.rows[0].sha256 !== sha) throw new Error(`Migration ${f} was changed after being applied. Add a new migration instead.`);
      continue;
    }
    process.stdout.write(`applying ${f} ... `);
    await client.query("begin");
    try {
      await client.query(sql);
      await client.query("insert into kmc_meta.migrations (name, sha256) values ($1, $2)", [f, sha]);
      await client.query("commit");
      console.log("ok");
    } catch (e) {
      await client.query("rollback");
      console.log("FAILED");
      throw e;
    }
  }
  await client.end();
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
