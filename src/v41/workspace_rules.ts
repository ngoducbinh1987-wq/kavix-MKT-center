/* Sales Workspace (17/12/2026) — luật hiển thị thao tác gửi/duyệt. Thuần (không DB), dùng chung cho /sales và khung chat trên trang lead.
   Đây CHỈ là lớp giao diện: cổng thật nằm ở server (approveMessage/humanReply) và DB (kmc.sales_assert_sendable).
   hard = không cho thao tác (ẩn/disable nút, kèm lời giải thích) · soft = cho thao tác nhưng báo trước kết quả (ví dụ: duyệt rồi chỉ lưu, chưa gửi). */

export interface RuleConv { channel: string; mode: string; opted_out: boolean; last_inbound_at: string | Date | null; pilot_send?: boolean | null }
export interface RuleDraft { author_kind: string; status: string }
export interface RuleCtx {
  now: number;
  /** Người xem thuộc nhóm được duyệt tin gửi khách (CEO + sales_ai.approver_roles). */
  isApprover: boolean;
  /** Người xem là CEO: tin CEO duyệt được gửi thật trên Messenger (0047). */
  isCeo: boolean;
  /** sales_channels.<kênh>.send_enabled */
  channelSendOn: boolean;
  /** Kill switch đang bật cho mọi việc/kênh này. */
  killSwitch: boolean;
}
export interface Blockers { hard: string[]; soft: string[] }

export const MESSENGER_WINDOW_MS = 24 * 3600_000;

/** Messenger chỉ cho trang nhắn trong 24 giờ từ tin cuối của khách. Kênh khác: không áp dụng. */
export function inWindow(conv: Pick<RuleConv, "channel" | "last_inbound_at">, now: number) {
  if (conv.channel !== "messenger") return true;
  return conv.last_inbound_at != null && now - new Date(conv.last_inbound_at).getTime() < MESSENGER_WINDOW_MS;
}

const HUMAN_OWNS = "Sales đã tiếp quản hội thoại: bản nháp AI không được duyệt gửi. Chép nội dung vào khung soạn để Sales tự gửi, hoặc bỏ bản nháp.";

/** Nút "Duyệt / Gửi bản nháp" (AI hoặc tin Sales chờ duyệt). */
export function draftBlockers(conv: RuleConv, draft: RuleDraft, x: RuleCtx): Blockers {
  const hard: string[] = [];
  const soft: string[] = [];
  if (!["pending_approval", "blocked"].includes(draft.status)) hard.push("Tin không còn ở trạng thái chờ duyệt.");
  if (!x.isApprover) hard.push("Giai đoạn giám sát: chỉ CEO (hoặc vai trò CEO cho phép) duyệt tin gửi khách.");
  if (conv.opted_out) hard.push("Khách đã xin ngừng liên hệ: hệ thống chặn mọi tin gửi đi.");
  if (conv.channel === "zalo") hard.push("Zalo cá nhân: KMC không gửi tin. Sales trả lời khách trên Zalo điện thoại.");
  if (conv.mode === "paused") hard.push("Hội thoại đang tạm dừng: không duyệt gửi.");
  if (conv.mode === "human" && draft.author_kind === "sales_ai") hard.push(HUMAN_OWNS);
  if (!inWindow(conv, x.now)) hard.push("Quá 24 giờ từ tin cuối của khách: Messenger không cho trang nhắn tiếp. Gọi điện hoặc liên hệ Zalo.");
  if (!hard.length) {
    if (x.killSwitch) soft.push("Kill switch đang bật: duyệt sẽ được lưu nhưng chưa gửi.");
    if (!(x.channelSendOn || conv.pilot_send || x.isCeo)) soft.push("Kênh chưa bật gửi thật: duyệt sẽ được lưu, chưa gửi khách.");
  }
  return { hard, soft };
}

/** Khung soạn tin của người (CEO/Sales). */
export function composerBlockers(conv: RuleConv, x: RuleCtx & { canWrite: boolean }): Blockers {
  const hard: string[] = [];
  const soft: string[] = [];
  if (!x.canWrite) hard.push("Vai trò của bạn không được nhắn khách.");
  if (conv.opted_out) hard.push("Khách đã xin ngừng liên hệ: hệ thống chặn mọi tin gửi đi.");
  if (conv.channel === "zalo") hard.push("Zalo cá nhân: KMC chỉ ghi nhận. Sales trả lời khách trên Zalo điện thoại.");
  if (conv.mode === "paused") hard.push("Hội thoại đang tạm dừng: bấm “Tôi tiếp quản” trước khi nhắn.");
  if (!inWindow(conv, x.now)) hard.push("Quá 24 giờ từ tin cuối của khách: Messenger không cho trang nhắn tiếp. Gọi điện hoặc liên hệ Zalo.");
  if (!hard.length) {
    if (x.killSwitch) soft.push("Kill switch đang bật: tin sẽ được lưu nhưng chưa gửi.");
    if (!x.isApprover) soft.push("Tin của bạn chờ CEO duyệt trước khi gửi.");
  }
  return { hard, soft };
}
