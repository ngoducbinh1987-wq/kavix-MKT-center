/* KMC V3 — chỉ MỘT bộ điều phối tại một thời điểm.
   - orchestrator = "kmc": engine + lịch nội bộ lập việc (như V2.3). Nhịp Paperclip bị từ chối (ignored).
   - orchestrator = "paperclip": Paperclip giữ nhịp + lịch (routine). Tick của KMC KHÔNG lập lịch, KHÔNG chạy engine; chỉ thực thi hàng đợi + gửi thư + đồng bộ.
     Paperclip im lặng quá paperclip_fallback_min phút → KMC tạm lập lịch lại, có ghi cảnh báo.
   Thực thi luôn đi qua hàng đợi kmc.tasks (FOR UPDATE SKIP LOCKED + lease) và khóa chống trùng runKey, nên một việc không bao giờ chạy hai lần. */
import { withOrg } from "@/lib/db";
import { v3Config } from "./config";

export type Planner = "kmc" | "paperclip" | "kmc_fallback";
export async function currentPlanner(orgId: string, now = new Date()): Promise<Planner> {
  return withOrg({ orgId, actor: "system:orchestrator", role: "kmc_worker" }, async (c) => {
    const cfg = await v3Config(c);
    if (!cfg.enabled || cfg.orchestrator !== "paperclip") return "kmc";
    const r = (await c.query(`select greatest((select max(started_at) from kmc.orchestrator_heartbeats where status <> 'ignored'),
                                              (select updated_at from kmc.org_settings where key = 'v3')) t`)).rows[0].t as Date | null;
    return r && now.getTime() - new Date(r).getTime() <= cfg.paperclip_fallback_min * 60_000 ? "paperclip" : "kmc_fallback";
  });
}
