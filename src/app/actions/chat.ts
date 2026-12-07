"use server";
import { requireAction, db } from "@/lib/session";
import { runAction } from "./run";
import { ceoMessage } from "@/core/threads";

const text = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().slice(0, max);

/** CEO sends a message in a conversation, or starts a new one (= giao việc cho A01). A01 answers within the next worker run. */
export async function chatSendAction(f: FormData) {
  const u = await requireAction("task.create");
  const threadId = text(f, "thread", 40) || null;
  return runAction(threadId ? `/chat?t=${threadId}` : "/chat", async () => {
    const r = await db(u, (c) => ceoMessage(c, { orgId: u.orgId, userId: u.userId }, { threadId, body: text(f, "body", 4000) }));
    return { msg: threadId ? "Đã gửi — A01 đang trả lời" : "Đã giao việc — A01 sẽ báo cáo ngay trong cuộc trao đổi này", to: `/chat?t=${r.threadId}` };
  }, u);
}
