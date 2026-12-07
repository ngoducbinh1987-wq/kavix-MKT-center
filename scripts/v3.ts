/* Bật / tắt / xem V3. DATABASE_URL=… npm run v3 -- status|on|off|paperclip|kmc
   on        : bật V3 (kỹ năng theo bước, sửa JSON, trần vị trí, KPI tuần). Điều phối vẫn là KMC.
   paperclip : giao nhịp + lịch cho Paperclip (cần đã chạy integrations/paperclip/provision.mjs).   kmc : trả điều phối về KMC.
   off       : quay về đúng cách chạy V2.3 ngay lập tức, không xóa dữ liệu. */
import { withOrg, closePool } from "@/lib/db";
import { defaultOrg } from "@/v3/auth";
import { V3_ON, v3Config } from "@/v3/config";

async function main() {
  const cmd = process.argv[2] ?? "status";
  const orgId = await defaultOrg();
  if (!orgId) throw new Error("Không tìm thấy tổ chức");
  const out = await withOrg({ orgId, actor: "system:v3-switch", role: "kmc_worker" }, async (c) => {
    const cur = (await c.query("select value from kmc.org_settings where key = 'v3'")).rows[0]?.value ?? {};
    const next = cmd === "on" ? { ...V3_ON, ...cur, enabled: true } : cmd === "off" ? { ...cur, enabled: false } : cmd === "paperclip" || cmd === "kmc" ? { ...cur, orchestrator: cmd } : null;
    if (cmd === "paperclip" && !(await c.query("select 1 from kmc.external_links where system = 'paperclip' and kind = 'agent' limit 1")).rowCount) throw new Error("Chưa liên kết Paperclip (chạy provision trước)");
    if (next) {
      await c.query("insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'v3',$2,'approved','system:v3-switch') on conflict (org_id, key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by", [orgId, JSON.stringify(next)]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, detail) values ($1,'system:v3-switch',$2,$3)", [orgId, `v3.${cmd}`, JSON.stringify(next)]);
    }
    return v3Config(c);
  });
  console.log(JSON.stringify(out, null, 2));
  await closePool();
}
main().catch((e) => { console.error(e.message); process.exit(1); });
