/* Nối 7 nhân sự Paperclip với 7 vị trí KMC từ file provision.mjs tạo ra. DATABASE_URL=… npm run v3:link -- <file.json>
   Chỉ ghi mã nhân sự vào DB; khóa API KHÔNG vào DB — in ra dòng biến môi trường để đặt ở Vercel (kiểu Secret) khi có --print-env. */
import { readFileSync } from "node:fs";
import { withOrg, closePool } from "@/lib/db";
import { defaultOrg } from "@/v3/auth";
async function main() {
  const j = JSON.parse(readFileSync(process.argv[2], "utf8")) as { company_id: string; agents: Record<string, { id: string; key: string }> };
  const orgId = await defaultOrg();
  if (!orgId) throw new Error("Không tìm thấy tổ chức");
  await withOrg({ orgId, actor: "system:v3-link", role: "kmc_worker" }, async (c) => {
    for (const [pid, a] of Object.entries(j.agents)) await c.query(
      "insert into kmc.external_links (org_id, system, kind, external_id, local_ref, meta) values ($1,'paperclip','agent',$2,$3,$4) on conflict (org_id, system, kind, external_id) do update set local_ref = excluded.local_ref, meta = kmc.external_links.meta || excluded.meta, updated_at = now()",
      [orgId, a.id, pid, JSON.stringify({ company_id: j.company_id })]);
  });
  console.log(`Đã nối ${Object.keys(j.agents).length} vị trí.`);
  if (process.argv.includes("--print-env")) console.log(`PAPERCLIP_AGENT_KEYS=${JSON.stringify(Object.fromEntries(Object.entries(j.agents).map(([p, a]) => [p, a.key])))}`);
  await closePool();
}
main().catch((e) => { console.error(e.message); process.exit(1); });
