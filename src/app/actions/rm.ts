"use server";
/* AI Resource Manager — thao tác trên Dashboard /ai-resources. requireAction kiểm quyền RBAC; src/rm/admin.ts kiểm vai trò lần 2 + audit trước/sau. */
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";
import { runAction, str, num, dec } from "./run";
import { setMode, setOperator, setEmergency, setFinance, setExpectedAccount, manualQuota } from "@/rm/admin";
import type { OperatorMode, RmMode } from "@/rm/policy";

const BACK = "/ai-resources";
const who = (u: { userId: string; role: string }) => ({ actor: `user:${u.userId}`, role: u.role });
const OP_LABEL: Record<string, string> = { auto: "Auto", ceo_priority: "Ưu tiên CEO", saver: "Tiết kiệm", pause_background: "Tạm dừng việc nền" };

export async function rmModeAction(f: FormData) {
  const u = await requireAction("budget.set");
  return runAction(BACK, async () => {
    const mode = str(f, "mode", 10) as RmMode;
    await db(u, (c) => setMode(c, u.orgId, who(u), mode, f.getAll("enforce").map(String)));
    return `Đã chuyển Resource Manager sang ${mode.toUpperCase()}`;
  }, u);
}

export async function rmOperatorAction(f: FormData) {
  const u = await requireAction("killswitch.set");
  return runAction(BACK, async () => {
    const op = str(f, "op", 20) as OperatorMode;
    await db(u, (c) => setOperator(c, u.orgId, who(u), op));
    return op === "auto" ? "Đã tiếp tục chế độ Auto" : `Đã bật ${OP_LABEL[op] ?? op}`;
  }, u);
}

export async function rmEmergencyAction(f: FormData) {
  const active = str(f, "active", 3) === "1";
  const u = await requireAction(active ? "killswitch.set" : "budget.set");
  return runAction(BACK, async () => {
    if (active && str(f, "confirm", 10) !== "DUNG") throw new AppError("CONFIRM", "Gõ DUNG để xác nhận dừng khẩn");
    const n = await db(u, (c) => setEmergency(c, u.orgId, who(u), active, str(f, "scope", 40) || "all", str(f, "reason", 200)));
    return active ? `Đã dừng khẩn. ${n} lượt đang chạy không hủy được giữa chừng — giữ checkpoint và đối soát chi phí.` : "Đã mở lại sau dừng khẩn";
  }, u);
}

export async function rmFinanceAction(f: FormData) {
  const u = await requireAction("budget.set");
  return runAction(BACK, async () => {
    const source = str(f, "source", 20) === "openai_api" ? "openai_api" : "anthropic_api";
    await db(u, (c) => setFinance(c, u.orgId, who(u), source, { balance_vnd: num(f, "balance"), cycle_end: str(f, "cycle_end", 10) || null, credits_only_verified: str(f, "credits_only", 3) === "1", shared_external: str(f, "shared", 3) === "1" }));
    return "Đã lưu số dư/credits (nguồn MANUAL, cần đối soát với hóa đơn nhà cung cấp)";
  }, u);
}

export async function rmAccountAction(f: FormData) {
  const u = await requireAction("budget.set");
  return runAction(BACK, async () => {
    await db(u, (c) => setExpectedAccount(c, u.orgId, who(u), str(f, "label", 80)));
    return "Đã đăng ký tài khoản Max (chỉ lưu mã băm)";
  }, u);
}

export async function rmManualQuotaAction(f: FormData) {
  const u = await requireAction("killswitch.set");
  return runAction(BACK, async () => {
    const resets = str(f, "resets_at", 20);
    const d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(resets) ? new Date(`${resets}:00+07:00`) : null;
    if (!d) throw new AppError("BAD", "Nhập mốc reset (giờ Việt Nam)");
    await db(u, (c) => manualQuota(c, u.orgId, who(u), { window: str(f, "window", 12) as "five_hour" | "seven_day", usedPct: dec(f, "used") ?? -1, resetsAt: d, validHours: dec(f, "valid_hours") ?? 2 }));
    return "Đã nhập số đo Max (MANUAL, có hạn dùng)";
  }, u);
}
