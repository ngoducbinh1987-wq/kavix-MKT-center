import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, drain, approveBudget } from "./helpers";
import { createWorkflowRun } from "@/core/workflows";
import { assignmentSweep, listAssignments } from "@/core/ceo-assignments";

/** CEO 07/12/2026: "khi nhận việc A01 phải có báo cáo trả lời: phương án, hành động, tình trạng; chưa xong thì báo khi nào xong;
 *  đến hạn phải tự báo cáo lại tổng hợp số liệu cho CEO". */

let org: string, ceo: string;
const H = 3600_000;
const reports = (taskId: string) => q<{ kind: string; title: string; body: string }>(org,
  "select n.kind, n.title, n.body from kmc.notifications n join kmc.users u on u.id = n.user_id where u.role = 'ceo' and n.link = $1 order by n.created_at", [`/tasks/${taskId}`]);
const assignment = (taskId: string) => q<{ status: string; eta: Date | null; next_report_at: Date; report_count: number; known_runs: number }>(org,
  "select status, eta, next_report_at, report_count, known_runs from kmc.ceo_assignments where task_id = $1", [taskId]).then((r) => r[0]);

beforeAll(async () => {
  process.env.AI_MODE = "mock"; // A01 expert receipt/answer use the mock output (no API key in tests)
  org = await resetDb();
  ceo = await makeUser(org, "ceo@test.vn", "ceo");
  await makeUser(org, "mkt@test.vn", "marketing");
  await approveBudget(org);
});
afterAll(async () => { delete process.env.AI_MODE; await closePool(); });

describe("A01 báo cáo việc CEO giao", () => {
  it("nhận việc → báo phương án/hành động/tình trạng/dự kiến xong; quá hẹn → báo tiến độ + giờ mới; xong → báo cáo tổng hợp số liệu", async () => {
    const run = await withOrg(ctxOf(org, `user:${ceo}`), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10",
      params: { request: "Hôm nay phòng marketing làm được gì rồi? Báo cáo kết quả cho tôi, định hướng tuần này" }, createdBy: `user:${ceo}`, ownerUserId: ceo, runKey: "assign-1" }));
    await drain(1); // only A01's plan step
    const plan = run.rootId;

    // 1) Báo cáo nhận việc: ngay, đủ 4 phần, gửi email cho CEO (kind nằm trong CEO_KINDS).
    let r = await reports(plan);
    expect(r).toHaveLength(1);
    expect(r[0].kind).toBe("ceo_task_report");
    expect(r[0].title).toContain("A01 nhận việc");
    for (const part of ["PHƯƠNG ÁN", "HÀNH ĐỘNG ĐÃ LÀM", "TÌNH TRẠNG: Đang thực hiện", "DỰ KIẾN XONG:", "A01 sẽ tự gửi báo cáo kết quả kèm số liệu lúc"]) expect(r[0].body).toContain(part);
    expect(r[0].body).toContain("/tasks/");
    let a = await assignment(plan);
    expect(a).toMatchObject({ status: "open", report_count: 1, known_runs: 1 });
    expect(a.eta).not.toBeNull();

    // Chưa tới hẹn → không báo gì thêm.
    expect(await assignmentSweep(org)).toBe(0);

    // 2) Tới hẹn mà việc con chưa chạy xong → báo tiến độ, nêu quá hẹn và giờ xong mới.
    const late = new Date(Date.now() + 5 * H);
    expect(await assignmentSweep(org, late)).toBe(1);
    r = await reports(plan);
    expect(r).toHaveLength(2);
    expect(r[1].body).toContain("BÁO CÁO TIẾN ĐỘ");
    expect(r[1].body).toContain("Đã quá hẹn");
    expect(r[1].body).toContain("DỰ KIẾN XONG:");
    a = await assignment(plan);
    expect(new Date(a.next_report_at).getTime()).toBeGreaterThan(late.getTime());
    // Không báo dày: ngay sau đó quét lại không gửi thêm.
    expect(await assignmentSweep(org, new Date(late.getTime() + 60_000))).toBe(0);

    // 3) Việc con chạy xong → tới hẹn mới: báo cáo tổng hợp có số liệu, rồi đóng.
    await drain();
    // Xong → A01 viết câu trả lời chuyên gia (việc riêng, model mạnh), không gửi bản số liệu thô.
    expect(await assignmentSweep(org, new Date(Date.now() + 10 * H))).toBe(0);
    expect((await q(org, "select status from kmc.tasks where workflow_id = 'W14' and input_json->>'assignment_task_id' = $1", [plan]))).toHaveLength(1);
    await drain();
    r = await reports(plan);
    expect(r).toHaveLength(3);
    const fin = r[2].body;
    for (const part of ["TRẢ LỜI ANH", "NHẬN ĐỊNH CHUYÊN MÔN", "KẾ HOẠCH TIẾP THEO", "đo bằng:", "Số liệu chi tiết: "]) expect(fin).toContain(part);
    expect(fin).not.toMatch(/\bW\d{2}\b/);
    // Bản số liệu đầy đủ vẫn lưu trên trang việc (không gửi thư riêng).
    const kept = (await q<{ reports: { kind: string; text: string }[] }>(org, "select reports from kmc.ceo_assignments where task_id = $1", [plan]))[0].reports;
    const data = kept.find((x) => x.kind === "data")!.text;
    for (const part of ["BÁO CÁO KẾT QUẢ", "TÌNH TRẠNG: Hoàn thành", "KẾT QUẢ TỪNG VIỆC", "- Bước việc: 2/2 xong", "Chi phí AI cho việc này:", "SỐ LIỆU KÊNH 7 NGÀY GẦN NHẤT", "VIỆC ĐỘI AI ĐÃ LÀM", "ĐỊNH HƯỚNG TUẦN NÀY"]) expect(data).toContain(part);
    expect(data).toContain("chưa có số liệu"); // no synced data in the test DB → says so, never invents a number
    expect(await assignment(plan)).toMatchObject({ status: "done", report_count: 3 });
    expect(await assignmentSweep(org, new Date(Date.now() + 48 * H))).toBe(0);
  });

  it("việc chờ CEO duyệt: báo ngay khi việc được duyệt bắt đầu chạy, kèm giờ xong", async () => {
    const run = await withOrg(ctxOf(org, `user:${ceo}`), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10",
      params: { request: "xin chào hỏi linh tinh" }, createdBy: `user:${ceo}`, ownerUserId: ceo, runKey: "assign-2" }));
    await drain(1);
    const plan = run.rootId;
    const first = await reports(plan);
    expect(first).toHaveLength(1);
    expect(first[0].body).toMatch(/TÌNH TRẠNG: (Chờ anh duyệt đề xuất|Chờ anh bổ sung thông tin|Chưa có việc nào chạy được)/);
    const a = await assignment(plan);
    expect(a.known_runs).toBe(0);
    expect(new Date(a.next_report_at).getTime() - Date.now()).toBeGreaterThan(23 * H);

    // CEO approves → a run is linked under the plan (same as approvals.ts run_plan) → A01 reports right away.
    await withOrg(ctxOf(org), async (c) => {
      const child = await createWorkflowRun(c, { orgId: org, workflowId: "W09", params: { priority: "ceo" }, createdBy: `user:${ceo}`, runKey: "assign-2-approved" });
      await c.query("update kmc.tasks set parent_id = $1 where root_id = $2 and parent_id is null and id <> $1", [plan, child.rootId]);
    });
    expect(await assignmentSweep(org)).toBe(1);
    const r = await reports(plan);
    expect(r[1].body).toContain("CẬP NHẬT: việc anh duyệt đã bắt đầu chạy");
    expect(r[1].body).toContain("DỰ KIẾN XONG:");
    expect((await assignment(plan)).known_runs).toBe(1);
  });

  it("danh sách theo dõi: đủ việc, tiến độ thật; việc cũ đưa vào không gửi thư; kế hoạch lỗi → báo CEO ngay", async () => {
    // Việc giao trước khi có tính năng (06/12) chưa có báo cáo → vào danh sách, có báo cáo, KHÔNG email.
    const old = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10", params: { request: "phát triển SEO web kavix.vn" }, createdBy: `user:${ceo}`, runKey: "assign-old" }));
    await withOrg(ctxOf(org), (c) => c.query("update kmc.tasks set status = 'running' where id = $1", [old.rootId]).then(() =>
      c.query("update kmc.tasks set status = 'succeeded', finished_at = now(), created_at = '2026-12-06T15:41:00Z', output_json = '{\"summary\":\"Chưa chạy việc nào ngay.\"}' where id = $1", [old.rootId])));
    // Kế hoạch W10 mới bị lỗi trước khi kịp báo nhận việc → CEO phải được báo.
    const bad = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10", params: { request: "lập kế hoạch quảng cáo Facebook" }, createdBy: `user:${ceo}`, runKey: "assign-bad" }));
    await withOrg(ctxOf(org), (c) => c.query("update kmc.tasks set status = 'running' where id = $1", [bad.rootId]).then(() =>
      c.query("update kmc.tasks set status = 'failed', finished_at = now(), last_error = 'HTTP 529 overloaded' where id = $1", [bad.rootId])));

    await assignmentSweep(org);
    expect(await reports(old.rootId)).toHaveLength(0);
    const oldRow = await q<{ status: string; reports: unknown[] }>(org, "select status, reports from kmc.ceo_assignments where task_id = $1", [old.rootId]);
    expect(oldRow[0].reports).toHaveLength(1);
    const badR = await reports(bad.rootId);
    expect(badR).toHaveLength(1);
    expect(badR[0].title).toContain("A01 chưa lập được kế hoạch");
    expect(badR[0].body).toContain("HTTP 529 overloaded");
    expect(badR[0].body).toContain("Chạy lại");

    const list = await withOrg(ctxOf(org), (c) => listAssignments(c));
    expect(list.map((r) => r.request)).toEqual(expect.arrayContaining(["phát triển SEO web kavix.vn", "lập kế hoạch quảng cáo Facebook", "xin chào hỏi linh tinh"]));
    const first = list.find((r) => r.request.startsWith("Hôm nay phòng marketing"))!;
    expect(first).toMatchObject({ status: "done", total: 2, done: 2, failed: 0 });
    expect(first.reports.length).toBe(4); // receipt, progress, data (page only), expert answer
    const pending = list.find((r) => r.request === "xin chào hỏi linh tinh")!;
    expect(pending.waiting).toBeGreaterThan(0);
  });

  it("xong sớm hơn hẹn → báo kết quả ngay, không chờ tới giờ hẹn", async () => {
    const run = await withOrg(ctxOf(org, `user:${ceo}`), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10",
      params: { request: "Báo cáo kết quả cho tôi và kế hoạch tuần này" }, createdBy: `user:${ceo}`, ownerUserId: ceo, runKey: "assign-fast" }));
    await drain();
    const a = await assignment(run.rootId);
    expect(new Date(a.eta!).getTime()).toBeGreaterThan(Date.now()); // hẹn còn ở phía trước
    await assignmentSweep(org);
    await drain();
    const r = await reports(run.rootId);
    expect(r.map((x) => x.title.split(":")[0])).toEqual(["A01 nhận việc", "Kết quả việc anh giao"]);
    expect(r[0].body).toContain("EM HIỂU YÊU CẦU"); // A01's expert receipt
    expect(r[1].body).toContain("TRẢ LỜI ANH");
    expect(r[1].body).not.toMatch(/phiếu đề xuất chưa được duyệt/); // 18/12: không có phiếu nào → không được nói CEO chưa duyệt
    expect((await assignment(run.rootId)).status).toBe("done");
  });

  it("AI không khả dụng (hết ngân sách / tắt): vẫn báo nhận việc và gửi bản số liệu, ghi rõ lý do", async () => {
    process.env.AI_MODE = "off";
    try {
      const run = await withOrg(ctxOf(org, `user:${ceo}`), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W10",
        params: { request: "Báo cáo kết quả hôm nay" }, createdBy: `user:${ceo}`, ownerUserId: ceo, runKey: "assign-off" }));
      await drain();
      await assignmentSweep(org);
      await drain();
      const r = await reports(run.rootId);
      expect(r[0].body).toContain("PHƯƠNG ÁN");
      expect(r[r.length - 1].body).toContain("BÁO CÁO KẾT QUẢ");
      expect(r[r.length - 1].body).toContain("A01 chưa viết được phần nhận định");
      expect((await assignment(run.rootId)).status).toBe("done");
    } finally { process.env.AI_MODE = "mock"; }
  });
});
