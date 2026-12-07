/* Nhập doanh nghiệp tiềm năng từ CSV có URL nguồn (dùng đúng bộ chuẩn hóa, gộp trùng, chấm điểm của A07).
   Usage: ORG_ID=... DATABASE_URL=... npx tsx scripts/import-prospects.ts <file.csv> [--dry] */
import { readFileSync } from "node:fs";
import { rowsFromCsv } from "@/agents/dealer";
import { normalizeCompany } from "@/core/dealer/normalize";
import { importCompanies } from "@/core/dealer/import";
import { withOrg, closePool } from "@/lib/db";

async function main() {
  const [file, flag] = process.argv.slice(2);
  const rows = rowsFromCsv(readFileSync(file, "utf8"));
  if (flag === "--dry") {
    for (const r of rows) { const n = normalizeCompany(r); console.log(n.legal_name, "|", n.province, "|", n.category, "|", n.problems.join("; ")); }
    return;
  }
  const orgId = process.env.ORG_ID!;
  const stats = await withOrg({ orgId, actor: "agent:A07", role: "kmc_worker" }, (c) => importCompanies(c, orgId, rows, "agent:A07 (nguồn công khai, nghiên cứu 07/12/2026)"));
  console.log(JSON.stringify({ received: stats.received, created: stats.created, merged_exact: stats.merged_exact, sent_to_review: stats.sent_to_review, rejected: stats.rejected }));
}
main().then(() => closePool()).catch(async (e) => { console.error(e.message); await closePool(); process.exit(1); });
