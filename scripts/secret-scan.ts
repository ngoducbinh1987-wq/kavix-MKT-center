/* Fails if anything that looks like a secret is committed (run in CI and before push). */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PATTERNS: [string, RegExp][] = [
  ["Anthropic key", /sk-ant-(api|admin)\d{2}-[A-Za-z0-9_-]{20,}/],
  ["OpenAI key", /sk-(proj-)?[A-Za-z0-9]{32,}/],
  ["Supabase service/JWT", /eyJhbGciOi[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/],
  ["Supabase secret key", /sb_secret_[A-Za-z0-9_-]{20,}/],
  ["Postgres URL with password", /postgres(ql)?:\/\/[^:\s]+:(?!kmc_owner_local@|postgres@|password@|PASSWORD@|\$\{)[^@\s]{6,}@(?!127\.0\.0\.1|localhost)/],
  ["Private key", /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ["GitHub token", /gh[pousr]_[A-Za-z0-9]{36,}/],
];
const files = execSync("git ls-files -co --exclude-standard", { encoding: "utf8" }).split("\n").filter((f) => f && !f.startsWith("docs/evidence/") && !/\.(png|jpg|ico|xlsx)$/.test(f));
let bad = 0;
for (const f of files) {
  let t = "";
  try { t = readFileSync(f, "utf8"); } catch { continue; }
  for (const [name, re] of PATTERNS) if (re.test(t)) { console.error(`SECRET? ${name} in ${f}`); bad++; }
}
if (bad) { console.error(`${bad} potential secret(s) found`); process.exit(1); }
console.log(`secret scan ok (${files.length} files)`);
