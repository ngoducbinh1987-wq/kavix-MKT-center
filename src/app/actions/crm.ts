"use server";
/* CRM + Customer Care — thao tác trên giao diện. Kiểm quyền theo hồ sơ nằm ở src/crm (assertLeadAccess/assertManager) + DB (leads_care_guard). */
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";
import { runAction, str, safeBack } from "./run";
import { updateProfile, setCareMode, setZaloState, assignOwner, logContact, mergeLeads, unmergeLead } from "@/crm/customers";
import { assertLeadAccess } from "@/crm/access";
import { finishTask, refreshSummary } from "@/crm/care/engine";
import type { CareMode, ZaloState } from "@/crm/care/policy";

const who = (u: Awaited<ReturnType<typeof requireAction>>) => ({ userId: u.userId, role: u.role, orgId: u.orgId });
const leadBack = (id: string, hash = "") => (/^[0-9a-f-]{36}$/.test(id) ? `/crm/leads/${id}${hash}` : "/crm/leads");

export async function crmUpdateProfile(f: FormData) {
  const u = await requireAction("crm.read");
  const id = str(f, "id", 40);
  return runAction(safeBack(f, leadBack(id)), async () => {
    const pick = (k: string, max: number) => (f.has(k) ? String(f.get(k) ?? "").slice(0, max) : undefined);
    const ev = pick("expected_value_vnd", 20);
    const r = await db(u, (c) => updateProfile(c, who(u), id, {
      contact_name: pick("contact_name", 120), contact_title: pick("contact_title", 120), contact_phone: pick("contact_phone", 30), contact_email: pick("contact_email", 160),
      province: pick("province", 80), need: pick("need", 2000), product_interest: pick("product_interest", 300), project_name: pick("project_name", 300),
      qty_estimate: pick("qty_estimate", 200), need_by: pick("need_by", 100), potential: pick("potential", 20), segment: pick("segment", 20),
      expected_value_vnd: ev === undefined ? undefined : ev.replace(/\D/g, "") ? Number(ev.replace(/\D/g, "")) : null,
    }));
    if (!r.changed.length) return "Không có thay đổi";
    return r.duplicates.length ? `Đã lưu. Lưu ý: số điện thoại trùng ${r.duplicates.length} hồ sơ khác — quản lý kiểm tra gộp trùng` : "Đã lưu hồ sơ";
  }, u);
}

export async function crmSetCare(f: FormData) {
  const u = await requireAction("crm.read");
  const id = str(f, "id", 40);
  return runAction(safeBack(f, leadBack(id, "#cham-soc")), async () => {
    const days = str(f, "interval", 4);
    const next = str(f, "next_at", 20);
    await db(u, (c) => setCareMode(c, who(u), id, {
      mode: str(f, "mode", 10) as CareMode, segment: str(f, "segment", 20) || null, intervalDays: days ? Number(days) : null, nextAt: next ? `${next}+07:00` : null,
    }));
    return "Đã lưu cách chăm sóc";
  }, u);
}

export async function crmSetZalo(f: FormData) {
  const u = await requireAction("crm.read");
  const id = str(f, "id", 40);
  return runAction(safeBack(f, leadBack(id, "#cham-soc")), async () => {
    const to = str(f, "to", 20) as ZaloState;
    if (to === "consented" && str(f, "verified", 5) !== "1") throw new AppError("VERIFY_REQUIRED", "Xác nhận đã kiểm tra đúng khách (số điện thoại khớp) và khách đồng ý", 422);
    await db(u, (c) => setZaloState(c, who(u), id, to, str(f, "note", 300)));
    return "Đã cập nhật trạng thái Zalo";
  }, u);
}

export async function crmAssign(f: FormData) {
  const u = await requireAction("crm.read");
  const id = str(f, "id", 40);
  return runAction(safeBack(f, leadBack(id)), async () => { await db(u, (c) => assignOwner(c, who(u), id, str(f, "owner", 40))); return "Đã giao Sales"; }, u);
}

export async function crmLogContact(f: FormData) {
  const u = await requireAction("crm.read");
  const id = str(f, "id", 40);
  return runAction(safeBack(f, leadBack(id)), async () => { await db(u, (c) => logContact(c, who(u), id, str(f, "channel", 30) || "Gọi điện", str(f, "note", 1000))); return "Đã ghi nhận liên hệ"; }, u);
}

export async function crmFinishTask(f: FormData) {
  const u = await requireAction("crm.read");
  const id = str(f, "lead", 40);
  const back = str(f, "back", 20) === "care" ? "/crm/care?tab=tasks" : safeBack(f, leadBack(id, "#cham-soc"));
  return runAction(back, async () => {
    await db(u, async (c) => {
      await assertLeadAccess(c, who(u), id, true);
      const t = (await c.query("select lead_id from kmc.care_tasks where id = $1", [str(f, "task", 40)])).rows[0];
      if (!t || t.lead_id !== id) throw new AppError("NOT_FOUND", "Không thấy việc chăm sóc", 404);
      await finishTask(c, { userId: u.userId, orgId: u.orgId }, str(f, "task", 40), str(f, "outcome", 10) === "skipped" ? "skipped" : "done", str(f, "note", 500), str(f, "replied", 5) === "1");
    });
    return str(f, "outcome", 10) === "skipped" ? "Đã bỏ qua lần này — lịch sau đã cập nhật" : "Đã ghi nhận chăm sóc — lịch sau đã cập nhật";
  }, u);
}

export async function crmRefreshSummary(f: FormData) {
  const u = await requireAction("crm.read");
  const id = str(f, "id", 40);
  return runAction(safeBack(f, leadBack(id)), async () => {
    await db(u, (c) => assertLeadAccess(c, who(u), id, false));
    return refreshSummary(u.orgId, id);
  }, u);
}

export async function crmMerge(f: FormData) {
  const u = await requireAction("crm.read");
  const primary = str(f, "primary", 40);
  return runAction(safeBack(f, leadBack(primary)), async () => {
    for (const s of f.getAll("secondary").map(String).filter((x) => x && x !== primary).slice(0, 10)) await db(u, (c) => mergeLeads(c, who(u), primary, s));
    return "Đã gộp hồ sơ trùng (không xóa dữ liệu, bỏ gộp được)";
  }, u);
}

export async function crmUnmerge(f: FormData) {
  const u = await requireAction("crm.read");
  const id = str(f, "id", 40);
  return runAction(safeBack(f, leadBack(id)), async () => { await db(u, (c) => unmergeLead(c, who(u), id)); return "Đã bỏ gộp"; }, u);
}

/** CEO bật/tắt AI chăm sóc (care_ai: tốn API trong trần A01S) và AI tự gửi (care_auto_send). DB (sales_settings_guard) chỉ cho CEO. */
export async function crmCareSettings(f: FormData) {
  const u = await requireAction("crm.read");
  return runAction("/crm/care", async () => {
    if (u.role !== "ceo") throw new AppError("FORBIDDEN", "Chỉ CEO đổi cài đặt AI chăm sóc");
    const key = str(f, "key", 30);
    if (!["care_enabled", "care_ai", "care_auto_send"].includes(key)) throw new AppError("BAD", "Cài đặt không hợp lệ");
    const on = str(f, "on", 5) === "1";
    await db(u, async (c) => {
      await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'sales_ai',$2,'approved',$3)
        on conflict (org_id, key) do update set value = kmc.org_settings.value || excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
        [u.orgId, JSON.stringify({ [key]: on }), `user:${u.userId}`]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, detail) values ($1,$2,'crm.care_setting','org_settings',$3)",
        [u.orgId, `user:${u.userId}`, JSON.stringify({ [key]: on })]);
    });
    return `Đã ${on ? "bật" : "tắt"} ${key === "care_ai" ? "AI soạn chăm sóc" : key === "care_auto_send" ? "AI tự gửi chăm sóc" : "lịch chăm sóc tự động"}`;
  }, u);
}
