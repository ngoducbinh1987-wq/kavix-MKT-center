/* KMC V4.2 — in baseline (chỉ đọc). Dùng: DATABASE_URL=<chuỗi kết nối chỉ đọc> npx tsx scripts/v42/baseline.ts 2026-12-02 2026-12-16 [đợt_thi]
   Không ghi gì vào DB. Kết quả dán vào docs/v42/BASELINE.md kèm git SHA và thời điểm chạy. */
import { Client } from "pg";
import { execSync } from "node:child_process";
import { aiCallBaseline, webContentBaseline, examBaseline } from "../../src/v42/metrics";
import { rateVerdict } from "../../src/v42/failures";

async function main() {
  const [from = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10), to = new Date().toISOString().slice(0, 10), batch = "native2-1211"] = process.argv.slice(2);
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query("set transaction read only").catch(() => undefined);
    const ai = await aiCallBaseline(c as never, from, to);
    const web = await webContentBaseline(c as never, from, to);
    const exam = await examBaseline(c as never, batch);
    const sha = (() => { try { return execSync("git rev-parse --short HEAD").toString().trim(); } catch { return "N/A"; } })();
    console.log(JSON.stringify({ measured_at: new Date().toISOString(), git_sha: sha, window: { from, to }, ai: { ...ai, jobs: ai.jobs.map((j) => ({ ...j, verdict: rateVerdict(j) })) }, web, exam: { batch, rows: exam } }, null, 2));
  } finally { await c.end(); }
}
main().catch((e) => { console.error(e); process.exit(1); });
