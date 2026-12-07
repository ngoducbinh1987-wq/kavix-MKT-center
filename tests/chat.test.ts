import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, drain, approveBudget } from "./helpers";
import { createWorkflowRun } from "@/core/workflows";
import { ceoMessage } from "@/core/threads";
import { escalateStuckTask } from "@/core/escalation";

/** CEO 07/12/2026: giao việc và trao đổi với A01 như chat; nhân viên AI vướng mắc thì nhắn CEO trong KMC. */
let org: string, ceo: string;
const msgs = (threadId: string) => q<{ author: string; kind: string; body: string; ref_task_id: string | null; meta: { actions?: string[] } }>(org,
  "select author, kind, body, ref_task_id, meta from kmc.thread_messages where thread_id = $1 order by created_at", [threadId]);
const thread = (id: string) => q<{ awaiting: string | null; ceo_unread: number; task_id: string | null; kind: string }>(org, "select awaiting, ceo_unread, task_id, kind from kmc.threads where id = $1", [id]).then((r) => r[0]);

beforeAll(async () => {
  process.env.AI_MODE = "mock";
  org = await resetDb();
  ceo = await makeUser(org, "ceo@test.vn", "ceo");
  await makeUser(org, "mkt@test.vn", "marketing");
  await approveBudget(org);
});
afterAll(async () => { delete process.env.AI_MODE; await closePool(); });

describe("Trao đổi với A01", () => {
  let th: string;

  it("nhắn việc mới → thành việc CEO giao; báo cáo nhận việc của A01 hiện ngay trong cuộc trao đổi", async () => {
    const r = await withOrg(ctxOf(org, `user:${ceo}`), (c) => ceoMessage(c, { orgId: org, userId: ceo }, { body: "Báo cáo kết quả hôm nay cho tôi" }));
    th = r.threadId;
    expect(r.newAssignment).toBeTruthy();
    expect(await thread(th)).toMatchObject({ awaiting: "agent", task_id: r.newAssignment, kind: "assignment" });
    await drain(1);
    const m = await msgs(th);
    expect(m.map((x) => [x.author.split(":")[0], x.kind])).toEqual([["user", "text"], ["agent", "report"]]);
    expect(m[1].body).toContain("A01 nhận việc");
    expect((await q(org, "select thread_id from kmc.ceo_assignments where task_id = $1", [r.newAssignment]))[0].thread_id).toBe(th);
    expect((await thread(th)).ceo_unread).toBe(1);
  });

  it("CEO trả lời → A01 trả lời trong cuộc trao đổi", async () => {
    await withOrg(ctxOf(org, `user:${ceo}`), (c) => ceoMessage(c, { orgId: org, userId: ceo }, { threadId: th, body: "Tập trung vào nhà thầu PCCC ở Hà Nội nhé" }));
    expect((await thread(th)).awaiting).toBe("agent");
    expect(await q(org, "select 1 from kmc.tasks where workflow_id = 'W20' and input_json->>'thread_id' = $1", [th])).toHaveLength(1);
    await drain();
    const m = await msgs(th);
    const last = m[m.length - 1];
    expect(last.author).toBe("agent:A01");
    expect(last.body).toContain("Em đã nhận ý kiến của anh");
    expect((await thread(th)).awaiting).toBeNull();
  });

  it("Agent vướng mắc cần CEO → nhắn CEO trong cuộc trao đổi của việc; CEO trả lời 'chạy lại …' → A01 cho chạy lại kèm chỉ đạo", async () => {
    // a step of this assignment gets stuck on something only the CEO can decide
    const plan = (await thread(th)).task_id!;
    const run = await withOrg(ctxOf(org), async (c) => {
      const r = await createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: `user:${ceo}`, runKey: "chat-stuck" });
      await c.query("update kmc.tasks set parent_id = $1 where id = $2", [plan, r.rootId]);
      await c.query("update kmc.tasks set status = 'running' where root_id = $1", [r.rootId]);
      await c.query("update kmc.tasks set status = 'blocked', last_error = 'Cần ngân sách' where root_id = $1", [r.rootId]);
      return r;
    });
    const task = (await q<{ id: string; root_id: string; org_id: string; title: string; agent_id: string }>(org, "select id, root_id, org_id, title, agent_id from kmc.tasks where root_id = $1 order by created_at limit 1", [run.rootId]))[0];
    const ap = await withOrg(ctxOf(org), (c) => escalateStuckTask(c, task, "blocked", {
      summary: "Cần CEO duyệt ngân sách quảng cáo tháng 12 trước khi lập báo cáo chi phí",
      missing_inputs: ["Ngân sách quảng cáo tháng 12 (đồng)"], proposed_actions: [{ description: "CEO chốt ngân sách quảng cáo tháng 12", owner_role: "ceo" }] as never,
    }));
    let m = await msgs(th);
    const qn = m.filter((x) => x.kind === "question");
    expect(ap).toBeTruthy();
    if (ap) {
      expect(qn).toHaveLength(1);
      expect(qn[0].author).toBe(`agent:${task.agent_id}`);
      expect(qn[0].ref_task_id).toBe(task.id);
      expect(qn[0].body).toContain("Ngân sách quảng cáo tháng 12");
      expect((await thread(th)).awaiting).toBe("ceo");
    }
    // CEO answers in the conversation → A01 re-runs the stuck step with the CEO's instruction attached
    await withOrg(ctxOf(org, `user:${ceo}`), (c) => ceoMessage(c, { orgId: org, userId: ceo }, { threadId: th, body: "Chạy lại đi, ngân sách quảng cáo tháng 12 là 5 triệu" }));
    await drain(1);
    m = await msgs(th);
    expect(m[m.length - 1].meta.actions?.[0]).toContain("làm lại");
    const t = (await q<{ status: string; notes: string[] }>(org, "select status, input_json->'ceo_notes' notes from kmc.tasks where id = $1", [task.id]))[0];
    expect(t.notes).toEqual(["Chạy lại đi, ngân sách quảng cáo tháng 12 là 5 triệu"]);
    expect(t.status).not.toBe("blocked");
    if (ap) expect((await q(org, "select status from kmc.approvals where id = $1", [ap]))[0].status).toBe("superseded");
  });

  it("vướng mắc không thuộc việc CEO giao → vào cuộc trao đổi riêng của Agent đó", async () => {
    const r = await withOrg(ctxOf(org), async (c) => {
      const run = await createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: `user:${ceo}`, runKey: "chat-agent-own" });
      await c.query("update kmc.tasks set status = 'running' where root_id = $1", [run.rootId]);
      await c.query("update kmc.tasks set status = 'blocked' where root_id = $1", [run.rootId]);
      return run;
    });
    const task = (await q<{ id: string; root_id: string; org_id: string; title: string; agent_id: string }>(org, "select id, root_id, org_id, title, agent_id from kmc.tasks where root_id = $1 order by created_at limit 1", [r.rootId]))[0];
    const ap = await withOrg(ctxOf(org), (c) => escalateStuckTask(c, task, "blocked", { summary: "Cần CEO duyệt ngân sách quảng cáo tháng 1 trước khi lập báo cáo chi phí", missing_inputs: ["Ngân sách quảng cáo tháng 1 (đồng)"], proposed_actions: [{ description: "CEO chốt ngân sách quảng cáo tháng 1", owner_role: "ceo" }] as never }));
    expect(ap).toBeTruthy();
    const own = await q<{ id: string; subject: string }>(org, "select id, subject from kmc.threads where kind = 'agent' and agent_id = $1", [task.agent_id]);
    expect(own).toHaveLength(1);
    const m = await msgs(own[0].id);
    expect(m[m.length - 1].kind).toBe("question");
    expect(m[m.length - 1].body).toContain("tháng 1");
  });

  it("vướng mắc A01 tự xử lý trên việc CEO giao → báo để anh biết trong cuộc trao đổi (không cần anh làm gì)", async () => {
    const plan = (await thread(th)).task_id!;
    const task = await withOrg(ctxOf(org), async (c) => {
      const r = await createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: `user:${ceo}`, runKey: "chat-fyi" });
      await c.query("update kmc.tasks set parent_id = $1 where id = $2", [plan, r.rootId]);
      await c.query("update kmc.tasks set status = 'running' where root_id = $1", [r.rootId]);
      await c.query("update kmc.tasks set status = 'blocked' where root_id = $1", [r.rootId]);
      return (await c.query("select id, root_id, org_id, title, agent_id from kmc.tasks where root_id = $1 order by created_at limit 1", [r.rootId])).rows[0];
    });
    const before = (await msgs(th)).length;
    const ap = await withOrg(ctxOf(org), (c) => escalateStuckTask(c, task, "blocked", { summary: "Vượt giới hạn 2 lượt gọi AI cho một nhiệm vụ (LLM_CALL_LIMIT)", missing_inputs: [], proposed_actions: [] }));
    expect(ap).toBeNull(); // A01 settled it (handed to admin)
    const m = await msgs(th);
    expect(m.length).toBe(before + 1);
    expect(m[m.length - 1].body).toContain("Anh không cần làm gì");
    expect(m[m.length - 1].kind).toBe("text");
  });
});
