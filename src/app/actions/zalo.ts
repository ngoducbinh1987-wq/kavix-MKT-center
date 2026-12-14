"use server";
/* Zalo cá nhân — thao tác giao diện. Kiểm quyền/điều kiện nằm ở src/v41/zalo + DB; đây chỉ là lớp gọi. */
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";
import { runAction, str } from "./run";
import { zaloProvider } from "@/v41/zalo/provider";
import { startLink, checkPendingLinks, manualVerify, revoke, handoverAccount } from "@/v41/zalo/accounts";
import { setWorkScope, setConversationLead, registerQuotePdf, createLeadFromConv } from "@/v41/zalo/access";

const who = (u: Awaited<ReturnType<typeof requireAction>>) => ({ userId: u.userId, role: u.role, orgId: u.orgId });
const ZB = "/sales/zalo";
const backConv = (f: FormData) => {
  const b = String(f.get("back") ?? "");
  if (/^\/crm\/leads\/[0-9a-f-]{36}$/.test(b)) return `${b}#chat`;
  const c = str(f, "c", 60); return c ? `/sales?c=${c}` : "/sales";
};

export async function startZaloLink(f: FormData) {
  const u = await requireAction("integration.manage");
  return runAction(ZB, async () => {
    const r = await db(u, async (c) => startLink(c, who(u), { userId: str(f, "user_id", 60), phone: str(f, "phone", 20), provider: await zaloProvider() }));
    return `Đã mở lượt kết nối (hạn ${new Date(r.expiresAt).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}). Sales mở ứng dụng nhà cung cấp, thêm nick bằng QR, rồi bấm "Kiểm tra kết nối".`;
  }, u);
}

export async function checkZaloLinks() {
  const u = await requireAction("integration.manage");
  return runAction(ZB, async () => {
    const p = await zaloProvider();
    if (!p) throw new AppError("ZALO_NOT_CONFIGURED", "Chưa cấu hình nhà cung cấp", 409);
    const r = await db(u, (c) => checkPendingLinks(c, p));
    return `Đã gán ${r.linked} nick · quét nhầm ${r.mismatch} · còn chờ ${r.waiting} · nhà cung cấp không tra được số ${r.unverifiable}`;
  }, u);
}

export async function manualVerifyZalo(f: FormData) {
  const u = await requireAction("integration.manage");
  return runAction(ZB, async () => {
    const p = await zaloProvider();
    if (!p) throw new AppError("ZALO_NOT_CONFIGURED", "Chưa cấu hình nhà cung cấp", 409);
    await db(u, (c) => manualVerify(c, who(u), str(f, "id", 60), str(f, "provider_account_id", 120), p));
    return "Đã xác minh thủ công và gán nick (ghi nhật ký)";
  }, u);
}

export async function revokeZalo(f: FormData) {
  const u = await requireAction("integration.manage");
  return runAction(ZB, async () => { await db(u, (c) => revoke(c, who(u), str(f, "id", 60), str(f, "note", 300))); return "Đã thu hồi — KMC dừng nhận dữ liệu mới của nick này. Gỡ nick trong ứng dụng nhà cung cấp."; }, u);
}

export async function handoverZalo(f: FormData) {
  const u = await requireAction("integration.manage");
  return runAction(ZB, async () => { await db(u, (c) => handoverAccount(c, who(u), str(f, "id", 60), str(f, "to_user", 60), str(f, "note", 300))); return "Đã bàn giao nick"; }, u);
}

export async function setZaloScope(f: FormData) {
  const u = await requireAction("crm.read");
  return runAction(backConv(f), async () => {
    const s = str(f, "scope", 10) === "excluded" ? "excluded" : "work";
    await db(u, (c) => setWorkScope(c, who(u), str(f, "c", 60), s));
    return s === "excluded" ? "Đã loại khỏi phạm vi công việc — ngừng lưu tin mới" : "Đã đưa lại vào phạm vi công việc";
  }, u);
}

export async function setZaloLead(f: FormData) {
  const u = await requireAction("lead.stage");
  return runAction(backConv(f), async () => { await db(u, (c) => setConversationLead(c, who(u), str(f, "c", 60), str(f, "lead_id", 60))); return "Đã gắn hội thoại vào cơ hội"; }, u);
}

export async function uploadQuotePdf(f: FormData) {
  const u = await requireAction("approval.decide.price_commit");
  const back = String(f.get("back") ?? "/sales");
  return runAction(back.startsWith("/") && !back.startsWith("//") ? back : "/sales", async () => {
    const file = f.get("pdf");
    if (!(file instanceof File)) throw new AppError("BAD_FILE", "Chọn tệp PDF", 422);
    const h = await db(u, async (c) => registerQuotePdf(c, who(u), str(f, "quote_id", 60), file.name, Buffer.from(await file.arrayBuffer())));
    return `Đã lưu PDF bản đã duyệt (vân tay ${h.slice(0, 12)}…)`;
  }, u);
}

export async function createZaloLead(f: FormData) {
  const u = await requireAction("lead.create");
  return runAction(backConv(f), async () => { const id = await db(u, (c) => createLeadFromConv(c, who(u), str(f, "c", 60), str(f, "need", 300))); return { msg: "Đã tạo cơ hội từ cuộc chat", to: `/crm/leads/${id}` }; }, u);
}
