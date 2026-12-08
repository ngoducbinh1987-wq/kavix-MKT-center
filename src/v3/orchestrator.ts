/* KMC V3 — chỉ MỘT bộ điều phối tại một thời điểm.
   - orchestrator = "kmc": engine + lịch nội bộ lập việc (như V2.3). Nhịp Paperclip bị từ chối (ignored).
   - orchestrator = "paperclip": Paperclip giữ nhịp + lịch (routine). Tick của KMC KHÔNG lập lịch, KHÔNG chạy engine; chỉ thực thi hàng đợi + gửi thư + đồng bộ.
     Paperclip LỠ HẸN nhịp cố định (06:05–22:05, 2 giờ/lần) quá paperclip_fallback_min phút → KMC tạm lập lịch lại.
     Không tính "im lặng 90 phút": lịch Paperclip vốn cách nhau 2 giờ và nghỉ đêm, tính như vậy thì cả hai cùng lập lịch (lỗi phát hiện 08/12/2026).
   - KMC không bắn lại lịch nào có giờ trước nhịp Paperclip gần nhất (giờ đó Paperclip còn sống và đã lo).
   Thực thi luôn đi qua hàng đợi kmc.tasks (FOR UPDATE SKIP LOCKED + lease) và khóa chống trùng runKey, nên một việc không bao giờ chạy hai lần. */
import parser from "cron-parser";
import { withOrg } from "@/lib/db";
import { v3Config } from "./config";

/** Nhịp cố định của Paperclip — phải khớp lịch "Vòng lập kế hoạch CMO" trong integrations/paperclip/provision.mjs. */
export const PAPERCLIP_BEAT = { cron: "5 6-22/2 * * *", tz: "Asia/Ho_Chi_Minh" };
const W = (orgId: string) => ({ orgId, actor: "system:orchestrator", role: "kmc_worker" as const });

export type Planner = "kmc" | "paperclip" | "kmc_fallback";
export async function currentPlanner(orgId: string, now = new Date()): Promise<Planner> {
  return withOrg(W(orgId), async (c) => {
    const cfg = await v3Config(c);
    if (!cfg.enabled || cfg.orchestrator !== "paperclip") return "kmc";
    const r = (await c.query(`select greatest((select max(started_at) from kmc.orchestrator_heartbeats where status <> 'ignored'),
                                              (select updated_at from kmc.org_settings where key = 'v3')) t`)).rows[0].t as Date | null;
    if (!r) return "kmc_fallback";
    const due = parser.parseExpression(PAPERCLIP_BEAT.cron, { tz: PAPERCLIP_BEAT.tz, currentDate: new Date(now.getTime() - cfg.paperclip_fallback_min * 60_000) }).prev().getTime(); // hẹn gần nhất đã quá hạn chờ
    return new Date(r).getTime() >= due ? "paperclip" : "kmc_fallback";
  });
}

/** Nhịp Paperclip gần nhất được nhận (null nếu chưa từng). */
export async function lastPaperclipBeat(orgId: string): Promise<Date | null> {
  return withOrg(W(orgId), async (c) => { const t = (await c.query("select max(started_at) t from kmc.orchestrator_heartbeats where status <> 'ignored'")).rows[0].t; return t ? new Date(t) : null; });
}
