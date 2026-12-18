import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf } from "./helpers";
import { a01Resolve, ownerFor, isTechnical } from "@/core/autonomy";
import { escalateStuckTask, a01SweepEscalations } from "@/core/escalation";
import { requestApproval } from "@/core/approvals";
import { createWorkflowRun } from "@/core/workflows";
import { emailNotifications, CEO_KINDS } from "@/core/mailer";

/** CEO 06/12/2026: "A01 tự chốt vướng mắc vận hành, phân cấp cho nhân viên; CEO chỉ giao mục tiêu; chỉ email việc quan trọng". */

let org: string, ceo: string;
const empty = { proposed_actions: [], missing_inputs: [] };

async function stuckTask(key: string, status = "blocked") {
  const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: "test", runKey: key }));
  await setStatus(run.rootId, status);
  const t = (await q<{ id: string; root_id: string; org_id: string; title: string; agent_id: string; workflow_id: string }>(org, "select id, coalesce(root_id, id) root_id, org_id, title, agent_id, workflow_id from kmc.tasks where id = $1", [run.rootId]))[0];
  return t;
}
async function setStatus(id: string, status: string) {
  await withOrg(ctxOf(org), async (c) => {
    await c.query("update kmc.tasks set status = 'running' where id = $1 and status = 'queued'", [id]);
    await c.query("update kmc.tasks set status = $2 where id = $1", [id, status]);
  });
}
const notes = (role: string) => q<{ kind: string; title: string }>(org, "select n.kind, n.title from kmc.notifications n join kmc.users u on u.id = n.user_id where u.role = $1 order by n.created_at", [role]);

beforeAll(async () => {
  org = await resetDb();
  ceo = await makeUser(org, "ceo@test.vn", "ceo");
  await makeUser(org, "kt@test.vn", "technical");
  await makeUser(org, "sales@test.vn", "sales");
  await makeUser(org, "mkt@test.vn", "marketing");
  await makeUser(org, "admin@test.vn", "admin");
});
afterAll(async () => { delete process.env.SMTP_USER; delete process.env.SMTP_PASS; await closePool(); });

describe("Phân cấp: ai nhận việc gì", () => {
  it("giao đúng người phụ trách theo nội dung", () => {
    expect(ownerFor("Thiếu biên bản thử nghiệm IEC 60331 cho F120")).toBe("technical");
    expect(ownerFor("Cần chính sách chiết khấu đại lý")).toBe("sales");
    expect(ownerFor("Cần tăng hạn mức ngân sách AI")).toBe("ceo");
    expect(ownerFor("Thiếu từ khóa mục tiêu cho bài viết")).toBe("marketing");
    expect(isTechnical("Thất bại sau 3 lần: HTTP 400: invalid_request_error tool_choice")).toBe(true);
    expect(isTechnical("Thiếu claim đã duyệt")).toBe(false);
  });
});

describe("A01 tự xử lý — không chuyển CEO", () => {
  it("lỗi kỹ thuật: chạy lại 10 phút, rồi 60 phút, rồi giao Quản trị hệ thống — CEO không nhận gì", async () => {
    const t = await stuckTask("tech", "failed");
    const out = { summary: "Thất bại sau 3 lần: HTTP 400: tool_choice not supported", ...empty };
    expect(await withOrg(ctxOf(org), (c) => escalateStuckTask(c, t, "failed", out))).toBeNull();
    let row = (await q<{ status: string; mins: number }>(org, "select status, round(extract(epoch from next_run_at - now()) / 60)::int mins from kmc.tasks where id = $1", [t.id]))[0];
    expect(row).toMatchObject({ status: "queued", mins: 10 });
    await setStatus(t.id, "failed");
    await withOrg(ctxOf(org), (c) => escalateStuckTask(c, t, "failed", out));
    row = (await q<{ status: string; mins: number }>(org, "select status, round(extract(epoch from next_run_at - now()) / 60)::int mins from kmc.tasks where id = $1", [t.id]))[0];
    expect(row.mins).toBe(60);
    await setStatus(t.id, "failed");
    await withOrg(ctxOf(org), (c) => escalateStuckTask(c, t, "failed", out));
    expect((await q<{ status: string }>(org, "select status from kmc.tasks where id = $1", [t.id]))[0].status).toBe("failed");
    expect((await notes("admin")).map((n) => n.kind)).toContain("a01_assigned");
    expect((await q<{ action: string }>(org, "select action from kmc.a01_decisions where task_id = $1 order by created_at", [t.id])).map((x) => x.action)).toEqual(["retry", "retry", "handoff"]);
    expect(await notes("ceo")).toHaveLength(0);
    expect((await q(org, "select * from kmc.approvals where action_type = 'escalation'"))).toHaveLength(0);
  });

  it("thiếu chứng từ → giao A11 Kỹ thuật; thiếu chính sách đại lý → giao Kinh doanh", async () => {
    const t = await stuckTask("missing");
    const o = await withOrg(ctxOf(org), (c) => a01Resolve(c, t, "blocked", {
      summary: "Chưa viết được bài F120", proposed_actions: [],
      missing_inputs: ["Biên bản thử nghiệm chống cháy F120 (claim đã duyệt)", "Chính sách chiết khấu đại lý"],
    }));
    expect(o).toMatchObject({ handled: true, level: "role", action: "assign" });
    // technical questions go to A11 (AI Kỹ thuật KAVIX), not to a person
    expect((await q(org, "select * from kmc.tasks where workflow_id = 'W11' and created_by = 'agent:A01'")).length).toBe(1);
    expect(await notes("technical")).toHaveLength(0);
    expect((await notes("sales")).at(-1)?.kind).toBe("a01_assigned");
    expect(await notes("ceo")).toHaveLength(0);
  });

  it("phương án nội bộ Agent đề xuất → A01 chạy luôn", async () => {
    const t = await stuckTask("launch");
    const o = await withOrg(ctxOf(org), (c) => a01Resolve(c, t, "blocked", { summary: "Chưa có danh sách đại lý",
      missing_inputs: [], proposed_actions: [{ type: "create_task", description: "Tìm đại lý Ninh Bình", payload: { workflow_id: "W02", params: { provinces: ["Ninh Bình"] } } }] }));
    expect(o.action).toBe("launch");
    expect((await q(org, "select * from kmc.tasks where created_by = 'agent:A01' and workflow_id = 'W02'")).length).toBeGreaterThan(0);
  });

  it("kết quả cần xem → A01 nhận, giao Marketing xem lại, chuỗi chạy tiếp", async () => {
    const t = await stuckTask("review", "needs_review");
    const o = await withOrg(ctxOf(org), (c) => a01Resolve(c, t, "needs_review", { summary: "Bài có 2 cảnh báo nhẹ", ...empty }));
    expect(o).toMatchObject({ handled: true, action: "accept", ownerRole: "marketing" });
    expect((await q<{ status: string }>(org, "select status from kmc.tasks where id = $1", [t.id]))[0].status).toBe("succeeded");
  });
});

describe("Chỉ ngân sách/giá mới lên CEO", () => {
  it("chạm hạn mức ngân sách → yêu cầu CEO quyết, thông báo loại ceo_decision", async () => {
    const t = await stuckTask("budget");
    const id = await withOrg(ctxOf(org), (c) => escalateStuckTask(c, t, "blocked", { summary: "Bị chặn (BUDGET_EXCEEDED): BUDGET_EXCEEDED:ai:month", ...empty }));
    expect(id).not.toBeNull();
    expect((await notes("ceo")).map((n) => n.kind)).toEqual(["ceo_decision"]);
  });

  it("vướng mắc đang chờ CEO từ trước → A01 tự xử lý và đóng yêu cầu", async () => {
    const t = await stuckTask("old", "failed");
    const ap = await withOrg(ctxOf(org), (c) => requestApproval(c, { orgId: org, actionType: "escalation", targetType: "task", targetId: t.id, hash: "h-old",
      scope: { task_id: t.id, root_id: t.root_id, status: "failed", summary: "Thất bại sau 3 lần: HTTP 400 invalid_request_error", missing: [], runnable: [], assign: [], retry: true },
      summary: "Vướng mắc cũ", requestedByAgent: "A04", ttlHours: 48 }));
    expect(await a01SweepEscalations(org)).toBe(1);
    const a = (await q<{ status: string; decision_note: string }>(org, "select status, decision_note from kmc.approvals where id = $1", [ap.id]))[0];
    expect(a.status).toBe("superseded");
    expect(a.decision_note).toContain("A01 tự xử lý");
    expect((await q<{ status: string }>(org, "select status from kmc.tasks where id = $1", [t.id]))[0].status).toBe("queued");
  });
});

describe("A01 xin CEO quyết (xin_ceo_quyet) không bị A01 tự đóng", () => {
  it("phiếu có van_de vẫn chờ CEO dù việc của A01 đang chạy hoặc đã xong (lỗi thật 18/12: cảnh báo trần Facebook bị đóng sau 2 giây)", async () => {
    for (const st of ["running", "succeeded"]) {
      const t = await stuckTask(`ask-${st}`, st);
      const ap = await withOrg(ctxOf(org), (c) => requestApproval(c, { orgId: org, actionType: "escalation", targetType: "task", targetId: t.id, hash: `h-ask-${st}`,
        scope: { van_de: "Trần chi Facebook tháng 12 bị nâng", phuong_an: ["Giữ", "Hạ"], khuyen_nghi: "Hạ về trần đã duyệt" },
        summary: "A01 xin quyết: trần Facebook", requestedByAgent: "A01", ttlHours: 48 }));
      await a01SweepEscalations(org);
      expect((await q<{ status: string }>(org, "select status from kmc.approvals where id = $1", [ap.id]))[0].status).toBe("pending");
    }
  });
});

describe("Email: CEO chỉ nhận việc quan trọng", () => {
  it("CEO không nhận email việc bị chặn/thất bại/giao việc; vẫn nhận báo cáo và việc chỉ CEO quyết", async () => {
    expect(CEO_KINDS).toEqual(["ceo_report", "ceo_task_report", "plan_proposals", "ceo_decision", "budget_alert"]); // D41-24: cảnh báo CRM không email CEO
    await withOrg(ctxOf(org), (c) => c.query(`insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key) values
      ($1,$2,'task_failed','x','x','/','m1'), ($1,$2,'approval_pending','x','x','/','m2'), ($1,$2,'a01_assigned','x','x','/','m3'), ($1,$2,'ceo_report','Báo cáo','x','/','report:2026-12-07')`, [org, ceo]));
    process.env.SMTP_USER = "test@local"; process.env.SMTP_PASS = "x"; process.env.SMTP_HOST = "127.0.0.1"; process.env.SMTP_PORT = "1"; process.env.SMTP_REQUIRE_TLS = "no";
    await emailNotifications(org); // SMTP unreachable → claimed rows are marked failed; only CEO kinds are claimed
    const rows = await q<{ kind: string; email_status: string | null }>(org,
      "select n.kind, n.email_status from kmc.notifications n where n.user_id = $1 and n.dedupe_key like 'm%' or (n.user_id = $1 and n.kind = 'ceo_report')", [ceo]);
    const touched = rows.filter((r) => r.email_status !== null).map((r) => r.kind).sort();
    expect(touched).toEqual(["ceo_decision", "ceo_report"].filter((k) => rows.some((r) => r.kind === k)).sort());
    expect(touched).not.toContain("task_failed");
    expect(touched).not.toContain("a01_assigned");
  });
});
