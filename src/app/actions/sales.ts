"use server";
/* KMC 4.1 — thao tác Sales Inbox trên giao diện. Mọi kiểm tra quyền/điều kiện gửi nằm ở src/v41 + DB; đây chỉ là lớp gọi. */
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";
import { runAction, str } from "./run";
import { approveMessage, rejectMessage, setMode, humanReply } from "@/v41/inbox";
import { approveQuote } from "@/v41/quotes";
import { approvedFacts } from "@/v41/sales_ai";
import { detectIntents } from "@/v41/guard";

const back = (f: FormData) => {
  const b = String(f.get("back") ?? "");
  if (/^\/crm\/leads\/[0-9a-f-]{36}$/.test(b)) return `${b}#chat`;   // khung chat trên trang lead (chỉ đường dẫn nội bộ cố định)
  if (/^\/sales(\?[A-Za-z0-9=&%._~+-]{0,400})?$/.test(b)) return b;   // Sales Workspace: quay lại đúng hội thoại + bộ lọc đang dùng
  const c = str(f, "c", 60); return c ? `/sales?c=${c}` : "/sales";
};
const who = (u: Awaited<ReturnType<typeof requireAction>>) => ({ userId: u.userId, role: u.role, orgId: u.orgId });

export async function approveSalesMessage(f: FormData) {
  const u = await requireAction();
  return runAction(back(f), async () => {
    const id = str(f, "id", 60);
    const edited = String(f.get("body") ?? "").trim();
    const facts = (await approvedFacts(u.orgId, edited, detectIntents(edited))).map((x) => x.text);
    const r = await db(u, (c) => approveMessage(c, who(u), id, edited || null, facts));
    return r.queued ? "Đã duyệt — đang gửi khách" : `Đã duyệt, CHƯA gửi: ${r.reason ?? ""}`.slice(0, 300);
  }, u);
}

export async function rejectSalesMessage(f: FormData) {
  const u = await requireAction();
  return runAction(back(f), async () => { await db(u, (c) => rejectMessage(c, who(u), str(f, "id", 60), str(f, "note", 500))); return "Đã từ chối — lý do được lưu để Sales AI học"; }, u);
}

export async function setSalesMode(f: FormData) {
  const u = await requireAction();
  return runAction(back(f), async () => {
    const mode = str(f, "mode", 20) as "supervised" | "human" | "paused" | "auto";
    if (!["supervised", "human", "paused", "auto"].includes(mode)) throw new AppError("BAD", "Chế độ không hợp lệ");
    await db(u, (c) => setMode(c, who(u), str(f, "c", 60), mode, mode === "human" ? u.userId : null));
    return "Đã đổi chế độ hội thoại";
  }, u);
}

/** CEO bật/tắt gửi thật cho riêng một hội thoại (thí điểm 1 trường hợp có giám sát). DB chỉ cho CEO. */
export async function setPilotSend(f: FormData) {
  const u = await requireAction();
  return runAction(back(f), async () => {
    const on = str(f, "on", 5) === "1";
    await db(u, async (c) => {
      await c.query("update kmc.sales_conversations set pilot_send = $2 where id = $1", [str(f, "c", 60), on]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'sales.pilot_send','sales_conversation',$3,$4)",
        [u.orgId, `user:${u.userId}`, str(f, "c", 60), JSON.stringify({ on })]);
    });
    return on ? "Đã cho phép gửi thật hội thoại này (từng tin vẫn cần anh duyệt)" : "Đã tắt gửi thật hội thoại này";
  }, u);
}

export async function sendHumanReply(f: FormData) {
  const u = await requireAction();
  return runAction(back(f), async () => {
    const r = await db(u, (c) => humanReply(c, who(u), str(f, "c", 60), String(f.get("body") ?? "")));
    return r.queued ? "Đã duyệt — đang gửi khách" : `Đã lưu, chưa gửi: ${r.reason ?? ""}`.slice(0, 300);
  }, u);
}

export async function approveSalesQuote(f: FormData) {
  const u = await requireAction("approval.decide.price_commit");
  return runAction(back(f), async () => {
    const r = await db(u, (c) => approveQuote(c, who(u), str(f, "id", 60)));
    return r.queued ? "Đã duyệt báo giá — đang gửi khách" : `Đã duyệt báo giá${r.messageId ? `, chưa gửi: ${r.reason ?? ""}` : ""}`.slice(0, 300);
  }, u);
}

/** CEO bật/tắt "AI soạn nháp" (sales_ai.drafting). Bật = tốn API trong trần ai:agent:A01S:day; KHÔNG gửi khách (gửi vẫn cần duyệt từng tin
 *  và kênh/hội thoại được bật gửi). DB (sales_settings_guard) chỉ cho CEO sửa. */
export async function setSalesDrafting(f: FormData) {
  const u = await requireAction();
  return runAction("/sales", async () => {
    if (u.role !== "ceo") throw new AppError("FORBIDDEN", "Chỉ CEO bật/tắt AI soạn nháp");
    const on = str(f, "on", 5) === "1";
    await db(u, async (c) => {
      await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'sales_ai',$2,'approved',$3)
        on conflict (org_id, key) do update set value = kmc.org_settings.value || excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
        [u.orgId, JSON.stringify({ drafting: on }), `user:${u.userId}`]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, detail) values ($1,$2,'sales.drafting','org_settings',$3)",
        [u.orgId, `user:${u.userId}`, JSON.stringify({ on })]);
    });
    return on ? "Đã bật AI soạn nháp — mọi tin vẫn chờ anh duyệt, chưa gửi khách" : "Đã tắt AI soạn nháp";
  }, u);
}
