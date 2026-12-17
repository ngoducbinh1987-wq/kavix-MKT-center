"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { login, revokeSession, hashPassword, verifyPassword } from "@/lib/auth-core";
import { SESSION_COOKIE, requireAction, db, currentUser } from "@/lib/session";
import { AppError } from "@/lib/util";
import { createWorkflowRun, cancelTree, WORKFLOWS } from "@/core/workflows";
import { decideApproval } from "@/core/approvals";
import { setKillSwitch } from "@/core/control";
import { runAction, str, safeBack } from "./run";
import { withSystem } from "@/lib/db";
import { homeFor } from "@/lib/menu";

export async function loginAction(_prev: unknown, f: FormData) {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const res = await login(str(f, "email", 200), String(f.get("password") ?? ""), h.get("user-agent") ?? "", ip);
  if (!res) return { error: "Email hoặc mật khẩu không đúng (hoặc tạm khóa 15 phút sau 5 lần sai)." };
  const jar = await cookies();
  jar.set(SESSION_COOKIE, res.token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 12 * 3600 });
  redirect(homeFor(res.user.role)); // vào thẳng trang chính của vai trò, tránh chuyển hướng 2 lần sau server action
}

export async function logoutAction() {
  const jar = await cookies();
  const t = jar.get(SESSION_COOKIE)?.value;
  const u = await currentUser();
  if (u && t) await revokeSession(u, t);
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}

export async function changePasswordAction(f: FormData) {
  const u = await requireAction();
  return runAction("/settings/account", async () => {
    const cur = String(f.get("current") ?? "");
    const next = String(f.get("next") ?? "");
    if (next.length < 10) throw new AppError("WEAK", "Mật khẩu mới tối thiểu 10 ký tự");
    const row = await withSystem("kmc_web", async (c) => (await c.query("select * from kmc.auth_find_user($1)", [u.email])).rows[0]);
    if (!row || !(await verifyPassword(cur, row.password_hash))) throw new AppError("BAD_PASSWORD", "Mật khẩu hiện tại không đúng");
    const hash = await hashPassword(next);
    await db(u, async (c) => {
      await c.query("update kmc.users set password_hash = $2 where id = $1", [u.userId, hash]);
      await c.query("update kmc.sessions set revoked_at = now() where user_id = $1 and revoked_at is null", [u.userId]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,'user.password_change','user',$3)", [u.orgId, `user:${u.userId}`, u.userId]);
    });
    return "Đã đổi mật khẩu — vui lòng đăng nhập lại";
  }, u);
}

/** CEO / Marketing assign work: free text (W10) or a specific workflow. */
export async function createTaskAction(f: FormData) {
  const u = await requireAction("task.create");
  return runAction("/tasks", async () => {
    const mode = str(f, "workflow", 10) || "W10";
    if (!WORKFLOWS[mode]) throw new AppError("BAD_WORKFLOW", "Quy trình không hợp lệ");
    const params: Record<string, unknown> = {};
    if (mode === "W10") {
      params.request = str(f, "request", 2000);
      if (!params.request) throw new AppError("EMPTY", "Hãy nhập yêu cầu");
    }
    if (mode === "W02") {
      params.provinces = str(f, "provinces", 500).split(",").map((s) => s.trim()).filter(Boolean);
      const file = f.get("csv");
      if (file && typeof file === "object" && "size" in file && file.size > 0) {
        if (file.size > 2_000_000) throw new AppError("TOO_BIG", "File CSV tối đa 2 MB");
        params.csv_text = await (file as File).text();
      }
      const urls = str(f, "company_urls", 5000).split(/\s+/).filter((x) => /^https?:\/\//.test(x));
      if (urls.length) params.company_urls = urls;
    }
    if (mode === "W03") {
      params.keyword = str(f, "keyword", 200);
      params.audience = str(f, "audience", 20) || "nha_thau";
      if (str(f, "product_sku", 80)) params.product_sku = str(f, "product_sku", 80);
      if (str(f, "target_url", 300)) params.target_url = str(f, "target_url", 300);
      if (!params.keyword) throw new AppError("EMPTY", "Cần từ khóa");
    }
    if (mode === "W01") {
      params.urls = str(f, "urls", 5000).split(/\s+/).filter((x) => /^https?:\/\//.test(x));
      params.question = str(f, "question", 500);
    }
    const run = await db(u, (c) => createWorkflowRun(c, { orgId: u.orgId, workflowId: mode, params, createdBy: `user:${u.userId}`, ownerUserId: u.userId, title: str(f, "title", 120) || undefined }));
    return { msg: `Đã giao việc: ${WORKFLOWS[mode].name} — worker sẽ xử lý trong ít giây`, to: `/tasks/${run.rootId}` };
  }, u);
}

export async function cancelTaskAction(f: FormData) {
  const u = await requireAction("task.cancel");
  const id = str(f, "id", 40);
  return runAction(safeBack(f, `/tasks/${id}`), async () => {
    const n = await db(u, async (c) => {
      const k = await cancelTree(c, id, `user:${u.userId}`);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,'task.cancel','task',$3)", [u.orgId, `user:${u.userId}`, id]);
      return k;
    });
    return `Đã hủy ${n} nhiệm vụ (việc đang chạy sẽ dừng ở điểm kiểm tra kế tiếp)`;
  }, u);
}

export async function retryTaskAction(f: FormData) {
  const u = await requireAction("task.retry");
  const id = str(f, "id", 40);
  return runAction(safeBack(f, "/tasks"), async () => {
    await db(u, async (c) => {
      const t = (await c.query("select * from kmc.tasks where id = $1", [id])).rows[0];
      if (!t || !["failed", "blocked"].includes(t.status)) throw new AppError("BAD_STATE", "Chỉ chạy lại việc thất bại/bị chặn");
      await c.query("update kmc.tasks set status = 'queued', attempts = 0, next_run_at = now(), last_error = null where id = $1", [id]);
      // downstream steps blocked because of this one become runnable again
      await c.query(`with recursive down(id) as (select task_id from kmc.task_dependencies where depends_on_id = $1 union select d.task_id from kmc.task_dependencies d join down on d.depends_on_id = down.id)
        update kmc.tasks set status = 'queued', last_error = null where id in (select id from down) and status = 'blocked'`, [id]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,'task.retry','task',$3)", [u.orgId, `user:${u.userId}`, id]);
    });
    return "Đã đưa lại vào hàng đợi";
  }, u);
}

export async function reviewTaskAction(f: FormData) {
  const u = await requireAction("task.review");
  const id = str(f, "id", 40);
  const decision = str(f, "decision", 10);
  return runAction(safeBack(f, "/tasks"), async () => {
    if (decision !== "accept" && decision !== "rerun") throw new AppError("DECISION_MISSING", "Không nhận được lựa chọn — chưa ghi nhận gì, hãy bấm lại", 422);
    await db(u, async (c) => {
      const t = (await c.query("select status from kmc.tasks where id = $1", [id])).rows[0];
      if (t?.status !== "needs_review") throw new AppError("BAD_STATE", "Việc không ở trạng thái chờ xem");
      await c.query("update kmc.tasks set status = $2 where id = $1", [id, decision === "accept" ? "succeeded" : "queued"]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'task.review','task',$3,$4)", [u.orgId, `user:${u.userId}`, id, JSON.stringify({ decision })]);
    });
    return decision === "accept" ? "Đã chấp nhận kết quả — bước tiếp theo sẽ chạy" : "Đã yêu cầu chạy lại";
  }, u);
}

export async function decideApprovalAction(f: FormData) {
  const u = await requireAction("approval.read");
  const id = str(f, "id", 40);
  const raw = str(f, "decision", 10);
  return runAction(`/approvals/${id}`, async () => {
    // Never default to a decision: a missing/unknown value must not turn an approval into a rejection.
    if (raw !== "approve" && raw !== "reject") throw new AppError("DECISION_MISSING", "Không nhận được lựa chọn Duyệt/Từ chối — chưa ghi nhận gì, hãy bấm lại", 422);
    const decision = raw === "approve" ? "approved" : "rejected";
    await db(u, (c) => decideApproval(c, { userId: u.userId, role: u.role, orgId: u.orgId }, id, decision, str(f, "note", 1000), str(f, "hash", 80)));
    return decision === "approved" ? "Đã duyệt đúng phiên bản này" : "Đã từ chối";
  }, u);
}

export async function killSwitchAction(f: FormData) {
  const u = await requireAction("killswitch.set");
  return runAction("/settings", async () => {
    const scope = str(f, "scope", 40) || "all";
    const on = str(f, "active", 5) === "on";
    const reason = str(f, "reason", 300);
    if (on && !reason) throw new AppError("REASON", "Bật kill switch phải ghi lý do");
    await db(u, (c) => setKillSwitch(c, u.orgId, scope, on, reason || "Tắt", `user:${u.userId}`));
    return on ? `Đã BẬT kill switch (${scope})` : `Đã tắt kill switch (${scope})`;
  }, u);
}

export async function markNotificationsRead() {
  const u = await requireAction();
  await db(u, (c) => c.query("update kmc.notifications set read_at = now() where user_id = $1 and read_at is null", [u.userId]));
  redirect("/notifications");
}
