/* Thao tác quản trị Resource Manager — kiểm quyền phía server (lần 2, ngoài requireAction), RLS theo org, audit trước/sau.
   CEO (hoặc quyền tương đương budget.set): đổi OFF/SHADOW/ENFORCE, nhóm ENFORCE, cấu hình, số dư/credits, tài khoản Max, MỞ LẠI sau dừng khẩn.
   CEO/Admin: chế độ vận hành (Auto, Ưu tiên CEO, Tiết kiệm, Tạm dừng việc nền, Tiếp tục), BẬT dừng khẩn, nhập tay số đo Max. */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { ENFORCE_GROUPS, mergeConfig, type OperatorMode, type RmMode } from "./policy";
import { anonRef, type QuotaWindow } from "./quota";

export type Who = { actor: string; role: string };
const CEO = (w: Who) => w.role === "ceo";
const CEO_ADMIN = (w: Who) => w.role === "ceo" || w.role === "admin";

async function current(c: PoolClient) {
  return ((await c.query("select value from kmc.org_settings where key = 'resource_manager'")).rows[0]?.value ?? { mode: "shadow", operator: "auto", enforce: [], config: {} }) as Record<string, unknown>;
}
async function save(c: PoolClient, orgId: string, w: Who, action: string, before: Record<string, unknown>, after: Record<string, unknown>) {
  await c.query(
    `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'resource_manager',$2,'approved',$3)
     on conflict (org_id, key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`, [orgId, JSON.stringify(after), w.actor]);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,$3,'org_settings','resource_manager',$4)",
    [orgId, w.actor, action, JSON.stringify({ before, after })]);
}

export async function setMode(c: PoolClient, orgId: string, w: Who, mode: RmMode, enforce: string[]) {
  if (!CEO(w)) throw new AppError("FORBIDDEN", "Chỉ CEO được đổi chế độ thực thi");
  if (!["off", "shadow", "enforce"].includes(mode)) throw new AppError("BAD", "Chế độ không hợp lệ");
  const groups = enforce.filter((g) => (ENFORCE_GROUPS as readonly string[]).includes(g));
  if (mode === "enforce" && !groups.length) throw new AppError("BAD", "ENFORCE cần chọn ít nhất một nhóm (bật dần từng nhóm)");
  const b = await current(c);
  await save(c, orgId, w, "rm.mode", b, { ...b, mode, enforce: mode === "enforce" ? groups : [] });
}

export async function setOperator(c: PoolClient, orgId: string, w: Who, op: OperatorMode) {
  if (!CEO_ADMIN(w)) throw new AppError("FORBIDDEN", "Không có quyền");
  if (!["auto", "ceo_priority", "saver", "pause_background"].includes(op)) throw new AppError("BAD", "Chế độ không hợp lệ");
  const b = await current(c);
  await save(c, orgId, w, "rm.operator", b, { ...b, operator: op });
}

/** Dừng khẩn: chặn lệnh gọi mới trong phạm vi chọn. Việc đang chạy không hủy được giữa chừng — giữ checkpoint + đối soát. */
export async function setEmergency(c: PoolClient, orgId: string, w: Who, active: boolean, scope: string, reason: string) {
  if (active ? !CEO_ADMIN(w) : !CEO(w)) throw new AppError("FORBIDDEN", active ? "Không có quyền" : "Chỉ CEO được mở lại sau dừng khẩn");
  if (!/^(all|ai|background|source:(claude_max|anthropic_api|openai_api|image_api|gemini_free)|pool:(ceo_dev|sales|marketing|design|training|reserve))$/.test(scope)) throw new AppError("BAD", "Phạm vi không hợp lệ");
  const b = await current(c);
  const running = Number((await c.query("select count(*)::int n from kmc.cost_reservations where status = 'reserved'")).rows[0].n);
  await save(c, orgId, w, active ? "rm.emergency.on" : "rm.emergency.off", b, { ...b, emergency: active ? { active: true, scope, reason: reason.slice(0, 200), at: new Date().toISOString(), in_flight: running } : null });
  return running;
}

export async function setFinance(c: PoolClient, orgId: string, w: Who, source: "anthropic_api" | "openai_api", v: { balance_vnd: number | null; cycle_end: string | null; credits_only_verified: boolean; shared_external: boolean }) {
  if (!CEO(w)) throw new AppError("FORBIDDEN", "Chỉ CEO được nhập số dư / credits");
  if (v.cycle_end && !/^\d{4}-\d{2}-\d{2}$/.test(v.cycle_end)) throw new AppError("BAD", "Ngày hết chu kỳ dạng YYYY-MM-DD");
  if (v.balance_vnd !== null && (v.balance_vnd < 0 || v.balance_vnd > 1e10)) throw new AppError("BAD", "Số dư không hợp lệ");
  const b = await current(c);
  const credits = { ...((b.credits as Record<string, unknown>) ?? {}), [source]: { ...v, measured_at: new Date().toISOString(), origin: "MANUAL", entered_by: w.actor } };
  await save(c, orgId, w, "rm.finance", b, { ...b, credits });
}

export async function setConfig(c: PoolClient, orgId: string, w: Who, patch: Record<string, unknown>) {
  if (!CEO(w)) throw new AppError("FORBIDDEN", "Chỉ CEO được sửa cấu hình/trần");
  const b = await current(c);
  const merged = { ...((b.config as Record<string, unknown>) ?? {}), ...patch };
  mergeConfig(merged); // chỉ nhận khóa hợp lệ; giá trị nới lỏng quá mức an toàn bị bỏ qua khi đọc
  await save(c, orgId, w, "rm.config", b, { ...b, config: merged });
}

export async function setExpectedAccount(c: PoolClient, orgId: string, w: Who, label: string) {
  if (!CEO(w)) throw new AppError("FORBIDDEN", "Chỉ CEO được đăng ký tài khoản Max");
  if (label.trim().length < 3) throw new AppError("BAD", "Nhãn tài khoản quá ngắn");
  const b = await current(c);
  await save(c, orgId, w, "rm.account", b, { ...b, expected_account: anonRef(label.trim()) });
}

/** Nhập tay số đo Max (xem /status trong Claude Code) — có hạn dùng, nguồn MANUAL. */
export async function manualQuota(c: PoolClient, orgId: string, w: Who, q: { window: QuotaWindow; usedPct: number; resetsAt: Date; validHours: number }) {
  if (!CEO_ADMIN(w)) throw new AppError("FORBIDDEN", "Không có quyền");
  if (!["five_hour", "seven_day"].includes(q.window) || !(q.usedPct >= 0 && q.usedPct <= 100)) throw new AppError("BAD", "Số đo không hợp lệ (0–100%)");
  const now = Date.now();
  if (!(q.resetsAt.getTime() > now) || q.resetsAt.getTime() - now > (q.window === "five_hour" ? 5.5 * 3600_000 : 7.5 * 86_400_000)) throw new AppError("BAD", "Mốc reset phải ở tương lai và trong chu kỳ cửa sổ");
  const hours = Math.min(6, Math.max(0.25, q.validHours));
  const v = await current(c);
  const ref = typeof v.expected_account === "string" ? v.expected_account : anonRef("manual");
  await c.query(
    `insert into kmc.rm_quota_snapshots (org_id, account_ref, quota_window, used_pct, resets_at, measured_at, origin, valid_until, entered_by)
     values ($1,$2,$3,$4,$5,now(),'MANUAL', now() + make_interval(mins => $6), $7)`, [orgId, ref, q.window, Math.round(q.usedPct * 100) / 100, q.resetsAt, Math.round(hours * 60), w.actor]);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'rm.quota.manual','quota',$3,$4)",
    [orgId, w.actor, q.window, JSON.stringify({ used_pct: q.usedPct, resets_at: q.resetsAt.toISOString(), valid_hours: hours })]);
}
