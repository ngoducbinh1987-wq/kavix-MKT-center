/* KMC V4 P2 — state machine 12 trạng thái, cổng kiểm soát, phân quyền A01/A12/CEO, SOP/Skill registry. Postgres thật. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb } from "./helpers";
import { createWorkItem, transition, TRANSITIONS, STATES, type NewWorkItem } from "@/v4/workitems";

let orgId: string;
const as = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId, actor, role: "kmc_worker" }, fn);
const A01 = "agent:A01", A12 = "agent:A12", CEO = "ceo:Ngô Đức Bình";
let n = 0;
const item = (o: Partial<NewWorkItem> = {}): NewWorkItem => ({
  objective_id: "OBJ-F120-Q1", sop_id: "SOP-03", title: "Tối ưu từ khóa Google F120", owner: A01, risk: "low",
  required_output: "Danh sách từ khóa phủ định", due_at: "2026-12-20T10:00:00Z", acceptance_criteria: ["Có danh sách và lý do"],
  idempotency_key: `t-${++n}`, ...o,
});
const err = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };

beforeAll(async () => { orgId = await resetDb(); });
afterAll(async () => { await closePool(); });

describe("V4 state machine", () => {
  it("bảng chuyển TypeScript khớp hàm DB cho mọi cặp trạng thái", async () => {
    const rows = await as(A01, async (c) => (await c.query("select f, t, kmc.v4_transition_ok(f, t) ok from unnest($1::text[]) f, unnest($1::text[]) t", [STATES])).rows);
    for (const r of rows) expect(r.ok, `${r.f}->${r.t}`).toBe(TRANSITIONS[r.f as keyof typeof TRANSITIONS].includes(r.t));
  });

  it("luồng rút gọn cho việc rủi ro thấp; COMPLETED cần bằng chứng + nghiệm thu", async () => {
    const w = await as(A01, (c) => createWorkItem(c, orgId, A01, item({ fast_track: true })));
    expect(w.state).toBe("BACKLOG");
    for (const s of ["READY", "PLANNING", "APPROVED", "EXECUTING", "VERIFYING"] as const) await as(A01, (c) => transition(c, w.id, s));
    expect(await err(as(A01, (c) => transition(c, w.id, "COMPLETED")))).toMatch(/bằng chứng/);
    expect(await err(as(A01, (c) => transition(c, w.id, "COMPLETED", { evidence: [{ n8n: "exec 1" }] })))).toMatch(/nghiệm thu/);
    const done = await as(A01, (c) => transition(c, w.id, "COMPLETED", { evidence: [{ n8n: "exec 1" }], acceptance_met: true }));
    expect(done.state).toBe("COMPLETED");
    expect(await err(as(A01, (c) => transition(c, w.id, "FAILED")))).toMatch(/đã đóng|không hợp lệ/);
    const log = await as(A01, async (c) => (await c.query("select to_state from kmc.work_item_log where work_item_id = $1 order by id", [w.id])).rows.map((r) => r.to_state));
    expect(log).toEqual(["BACKLOG", "READY", "PLANNING", "APPROVED", "EXECUTING", "VERIFYING", "COMPLETED"]);
  });

  it("chặn chuyển trái quy định và tạo sẵn kết quả duyệt", async () => {
    const w = await as(A01, (c) => createWorkItem(c, orgId, A01, item()));
    expect(await err(as(A01, (c) => transition(c, w.id, "EXECUTING")))).toMatch(/không hợp lệ/);
    expect(await err(as(A01, (c) => c.query("insert into kmc.work_items (org_id, objective_id, sop_id, title, owner, risk, required_output, due_at, acceptance_criteria, idempotency_key, created_by, a02_verdict) values ($1,'o','SOP-01','abc','x','low','y',now(),'[\"a\"]','k-x','x','PASS')", [orgId])))).toMatch(/kèm sẵn/);
    expect(await err(as(A01, (c) => transition(c, w.id, "READY").then(() => transition(c, w.id, "BLOCKED"))))).toMatch(/lý do/);
  });

  it("việc rủi ro cao: không đi tắt, cần A12 PASS, A01 không tự ghi kết luận, tối đa 1 vòng sửa", async () => {
    const w = await as(A01, (c) => createWorkItem(c, orgId, A01, item({ risk: "high", budget_vnd: 100000 })));
    await as(A01, (c) => transition(c, w.id, "READY"));
    await as(A01, (c) => transition(c, w.id, "PLANNING", { plan: { v: 1 } }));
    expect(await err(as(A01, (c) => transition(c, w.id, "APPROVED")))).toMatch(/rút gọn|PASS/);
    await as(A01, (c) => transition(c, w.id, "PENDING_REVIEW"));
    expect(await err(as(A01, (c) => transition(c, w.id, "APPROVED", { a02_verdict: "PASS" })))).toMatch(/kiểm soát viên/);
    expect(await err(as(A01, (c) => c.query("update kmc.work_items set risk = 'low' where id = $1", [w.id])))).toMatch(/hạ rủi ro/);
    await as(A12, (c) => transition(c, w.id, "PLANNING", { a02_verdict: "REVISE", a02_rounds: 1 }));
    await as(A01, (c) => transition(c, w.id, "PENDING_REVIEW", { plan: { v: 2 } }));
    await as(A12, (c) => transition(c, w.id, "PLANNING", { a02_verdict: "REVISE", a02_rounds: 2 }));
    await as(A01, (c) => transition(c, w.id, "PENDING_REVIEW", { plan: { v: 3 } }));
    expect(await err(as(A12, (c) => transition(c, w.id, "PLANNING", { a02_verdict: "REVISE", a02_rounds: 3 })))).toMatch(/hai vòng/);
    const ok = await as(A12, (c) => transition(c, w.id, "APPROVED", { a02_verdict: "PASS", a02_rounds: 3 }));
    expect(ok.state).toBe("APPROVED");
  });

  it("A12 BLOCK: không duyệt được nếu CEO không quyết; việc cần CEO phải có CEO duyệt", async () => {
    const w = await as(A01, (c) => createWorkItem(c, orgId, A01, item({ risk: "high", requires_ceo: true })));
    for (const s of ["READY", "PLANNING", "PENDING_REVIEW"] as const) await as(A01, (c) => transition(c, w.id, s));
    await as(A12, (c) => transition(c, w.id, "PENDING_APPROVAL", { a02_verdict: "BLOCK", a02_rounds: 1 }));
    expect(await err(as(A01, (c) => transition(c, w.id, "APPROVED", { ceo_approved_by: CEO })))).toMatch(/CEO\/người có quyền/);
    expect(await err(as(CEO, (c) => transition(c, w.id, "APPROVED", { ceo_approved_by: CEO })))).toMatch(/BLOCK|PASS/);
    const ok = await as(CEO, (c) => transition(c, w.id, "APPROVED", { ceo_approved_by: CEO, ceo_override_by: CEO }));
    expect(ok.state).toBe("APPROVED");
  });

  it("chống tạo trùng bằng idempotency_key", async () => {
    const a = await as(A01, (c) => createWorkItem(c, orgId, A01, item({ idempotency_key: "dup-1" })));
    const b = await as(A01, (c) => createWorkItem(c, orgId, A01, item({ idempotency_key: "dup-1" })));
    expect(b).toMatchObject({ id: a.id, duplicate: true });
  });
});

describe("V4 registry + kiểm toán", () => {
  it("AI không sửa SOP; SOP quan trọng chỉ active khi CEO duyệt; phát hiện kiểm toán chỉ A12 ghi và không sửa được", async () => {
    const spec = JSON.stringify(Object.fromEntries(["muc_tieu", "pham_vi", "kich_hoat", "dau_vao", "phu_trach", "quyen_han", "buoc_bat_buoc", "buoc_linh_hoat", "cong_cu", "cong_kiem_soat", "dieu_kien_duyet", "kpi_sla", "dau_ra", "nghiem_thu", "ngoai_le", "rollback", "nhat_ky"].map((k) => [k, "x"])));
    const ins = "insert into kmc.sops (org_id, sop_id, version, title, priority, spec, created_by) values ($1,'SOP-99','1.0','t','P0',$2,$3)";
    expect(await err(as(A01, (c) => c.query(ins, [orgId, spec, A01])))).toMatch(/AI không được/);
    await as("system:v4-seed", (c) => c.query(ins, [orgId, spec, "system:v4-seed"]));
    expect(await err(as("system:x", (c) => c.query("update kmc.sops set status = 'active' where sop_id = 'SOP-99'")))).toMatch(/CEO/);
    await as(CEO, (c) => c.query("update kmc.sops set status = 'active', approved_by = $1, approved_at = now() where sop_id = 'SOP-99'", [CEO]));
    const f = "insert into kmc.audit_findings (org_id, subject, verdict, severity, created_by) values ($1,'weekly','PASS','info',$2) returning id";
    expect(await err(as(A01, (c) => c.query(f, [orgId, A01])))).toMatch(/kiểm soát viên|check/);
    const id = (await as(A12, (c) => c.query(f, [orgId, A12]))).rows[0].id;
    expect(await err(as(A12, (c) => c.query("update kmc.audit_findings set verdict = 'BLOCK' where id = $1", [id])))).toMatch(/append-only|permission denied/);
  });
});

describe("V4 SOP, Skills, A12", () => {
  it("12 SOP đủ 18 mục, 12 Skill đủ 8 mục; seed chạy lại không tạo trùng; SOP ở trạng thái nháp chờ CEO", async () => {
    const { SOPS } = await import("@/v4/sops");
    const { SKILLS4, skillBody, skillsForSop } = await import("@/v4/skills");
    const { seedV4 } = await import("@/v4/seed");
    expect(SOPS.map((s) => s.sop_id)).toEqual(Array.from({ length: 12 }, (_, i) => `SOP-${String(i + 1).padStart(2, "0")}`));
    expect(SKILLS4).toHaveLength(13); // 12 Skill V4 + Skill 13 Sales Execution (4.1)
    for (const k of SKILLS4) expect(skillBody(k)).toMatch(/## Cách làm\n\S/);
    expect(skillsForSop("SOP-03").map((s) => s.id)).toContain("google-ads");
    const a = await as("system:v4-seed", (c) => seedV4(c, orgId));
    expect(a).toEqual({ sops: 12, skills: 13, a12: 1 });
    expect(await as("system:v4-seed", (c) => seedV4(c, orgId))).toEqual({ sops: 0, skills: 0, a12: 0 });
    const st = await as(A01, async (c) => (await c.query("select status, count(*)::int n from kmc.sops where sop_id <> 'SOP-99' group by 1")).rows);
    expect(st).toEqual([{ status: "draft", n: 12 }]);
  });

  it("A12 không khả dụng (chưa có key) → ghi UNAVAILABLE, chuyển CEO, không tự duyệt", async () => {
    const { auditWorkItem } = await import("@/v4/a02");
    const w = await as(A01, (c) => createWorkItem(c, orgId, A01, item({ risk: "high", budget_vnd: 50000 })));
    for (const s of ["READY", "PLANNING", "PENDING_REVIEW"] as const) await as(A01, (c) => transition(c, w.id, s));
    const r = await auditWorkItem(orgId, w.id);
    expect(r).toMatchObject({ verdict: "UNAVAILABLE", state: "PENDING_APPROVAL" });
    const f = await as(A01, async (c) => (await c.query("select verdict, notify_ceo, created_by from kmc.audit_findings where id = $1", [r.findingId])).rows[0]);
    expect(f).toEqual({ verdict: "UNAVAILABLE", notify_ceo: true, created_by: "agent:A12" });
  });

  it("A12 (mô phỏng) REVISE → A01 sửa → PASS → APPROVED; nextState đúng luật", async () => {
    const { auditWorkItem, nextState } = await import("@/v4/a02");
    expect(nextState("REVISE", { requires_ceo: false, a02_rounds: 1 })).toBe("PLANNING");
    expect(nextState("REVISE", { requires_ceo: false, a02_rounds: 2 })).toBe("PENDING_APPROVAL");
    expect(nextState("BLOCK", { requires_ceo: false, a02_rounds: 0 }, true)).toBe("BLOCKED");
    expect(nextState("BLOCK", { requires_ceo: false, a02_rounds: 0 })).toBe("PENDING_APPROVAL");
    expect(nextState("PASS", { requires_ceo: true, a02_rounds: 0 })).toBe("PENDING_APPROVAL");
    const w = await as(A01, (c) => createWorkItem(c, orgId, A01, item({ risk: "high", budget_vnd: 50000 })));
    for (const s of ["READY", "PLANNING", "PENDING_REVIEW"] as const) await as(A01, (c) => transition(c, w.id, s));
    process.env.AI_MODE = "mock";
    try {
      const r1 = await auditWorkItem(orgId, w.id, { mock: () => ({ verdict: "REVISE", severity: "medium", findings: [{ van_de: "Thiếu số gốc CPL", can_cu: "work_items.plan", cach_sua: "Thêm CPL 30 ngày" }], notify_ceo: false, chi_vi_thieu_du_lieu: false, thieu_du_lieu: [] }) });
      expect(r1).toMatchObject({ verdict: "REVISE", state: "PLANNING" });
      await as(A01, (c) => transition(c, w.id, "PENDING_REVIEW", { plan: { cpl_30d: "chưa xác định" } }));
      const r2 = await auditWorkItem(orgId, w.id, { mock: () => ({ verdict: "PASS", severity: "info", findings: [], notify_ceo: false, chi_vi_thieu_du_lieu: false, thieu_du_lieu: [] }) });
      expect(r2).toMatchObject({ verdict: "PASS", state: "APPROVED" });
      const w2 = await as(A01, (c) => createWorkItem(c, orgId, A01, item({ risk: "high", budget_vnd: 50000, idempotency_key: "miss-1" })));
      for (const st of ["READY", "PLANNING", "PENDING_REVIEW"] as const) await as(A01, (c) => transition(c, w2.id, st));
      const r3 = await auditWorkItem(orgId, w2.id, { mock: () => ({ verdict: "BLOCK", severity: "high", findings: [{ van_de: "Thiếu xuất CRM", can_cu: "inputs", cach_sua: "Sales xuất CRM 30 ngày" }], notify_ceo: true, chi_vi_thieu_du_lieu: true, thieu_du_lieu: ["Bản xuất CRM 30 ngày"] }) });
      expect(r3).toMatchObject({ verdict: "BLOCK", state: "BLOCKED" });
      const b = await as(A01, async (c) => (await c.query("select blocked_reason from kmc.work_items where id = $1", [w2.id])).rows[0].blocked_reason);
      expect(b).toMatch(/Chờ dữ liệu.*CRM/);
    } finally { delete process.env.AI_MODE; }
  });
});

describe("V4 cổng công cụ A01", () => {
  it("A01 tạo + chuyển nhiệm vụ qua cổng; có nhật ký; chống trùng phiên; kill switch chặn; kết thúc ghi sổ subscription một lần", async () => {
    const { runTool, finishRun, toolCatalog } = await import("@/v4/a01_api");
    const names = toolCatalog(orgId).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["xem_quang_cao", "xem_crm", "tao_nhiem_vu", "chuyen_trang_thai", "xin_kiem_soat", "xem_nhiem_vu"]));
    const call = (name: string, input: Record<string, unknown>) => runTool(orgId, name, { run_id: "run-poc-1", issue_id: "iss-1", input });
    const r = await call("tao_nhiem_vu", { ...item({ idempotency_key: "api-1", fast_track: true }), owner: undefined });
    expect(r.ok, r.error).toBe(true);
    const id = (r.result as { id: string }).id;
    expect((await call("chuyen_trang_thai", { id, trang_thai: "EXECUTING" })).error).toMatch(/không hợp lệ/);
    expect((await call("chuyen_trang_thai", { id, trang_thai: "READY" })).ok).toBe(true);
    const sessions = await as(A01, async (c) => (await c.query("select status from kmc.tasks where idempotency_key = 'v4:a01:run-poc-1'")).rows);
    expect(sessions).toEqual([{ status: "running" }]);
    const logs = await as(A01, async (c) => Number((await c.query("select count(*) n from kmc.audit_logs where action = 'v4.a01.tool' and target_id = 'run-poc-1'")).rows[0].n));
    expect(logs).toBe(3);
    await as(CEO, (c) => c.query("update kmc.control_flags set active = true, reason = 'test' where scope = 'all'"));
    try { expect((await call("xem_nhiem_vu", {})).error).toMatch(/Dừng khẩn cấp/); }
    finally { await as(CEO, (c) => c.query("update kmc.control_flags set active = false where scope = 'all'")); }
    const f = { run_id: "run-poc-1", summary: "PoC", status: "succeeded" as const, model: "claude-opus-5-5", input_tokens: 1200, output_tokens: 300, duration_ms: 5000 };
    expect(await finishRun(orgId, f)).toMatchObject({ ok: true });
    expect(await finishRun(orgId, f)).toMatchObject({ ok: true, duplicate: true });
    const led = await as(A01, async (c) => (await c.query("select mode, cost_vnd::float cost, input_tokens from kmc.llm_calls where request_hash = 'run:run-poc-1'")).rows);
    expect(led).toEqual([{ mode: "subscription", cost: 0, input_tokens: 1200 }]);
    // Lượt không gọi công cụ nào vẫn đóng được và ghi sổ
    expect(await finishRun(orgId, { ...f, run_id: "run-poc-empty" })).toMatchObject({ ok: true });
    // Gói Max không báo token: không phải lỗi gọi AI (báo nhầm 24/72 ngày 15/12/2026). Chỉ lượt thất bại mới có error_code.
    await finishRun(orgId, { run_id: "run-poc-notok", summary: "x", status: "succeeded" });
    await finishRun(orgId, { run_id: "run-poc-fail", summary: "Paperclip 403", status: "failed" });
    const codes = await as(A01, async (c) => (await c.query("select request_hash, error_code from kmc.llm_calls where request_hash in ('run:run-poc-notok','run:run-poc-fail') order by request_hash")).rows);
    expect(codes).toEqual([{ request_hash: "run:run-poc-fail", error_code: "RUN_FAILED" }, { request_hash: "run:run-poc-notok", error_code: null }]);
    // Dòng cũ 'tokens_not_reported' (sổ append-only, không sửa được) không tính là lỗi trong cảnh báo sức khỏe.
    await as(A01, (c) => c.query(
      `insert into kmc.llm_calls (org_id, agent_id, purpose, provider, model, tier, mode, request_hash, error_code)
       select $1, 'A01', 'a01_v4_run', 'anthropic', 'claude-code', 'subscription', 'subscription', 'run:old-' || g, 'tokens_not_reported' from generate_series(1, 8) g`, [orgId]));
    const { checkHealth } = await import("@/core/engine/health");
    const issues = await as(A01, (c) => checkHealth(c, new Date()));
    expect(issues.find((i) => i.check === "ai_errors")).toBeUndefined();
  });
});

describe("V4 máy chấm SOP (tiêu chí 1–7 bằng code)", () => {
  it("SOP-03…07: mọi kích hoạt/quyền/công cụ/KPI/SLA/đầu ra trỏ tới cơ chế có thật, KPI chạy được", async () => {
    const { scoreSopCode } = await import("@/v4/sop_score");
    const { toolCatalog } = await import("@/v4/a01_api");
    const tools = toolCatalog(orgId).map((t) => t.name);
    for (const id of ["SOP-01", "SOP-02", "SOP-03", "SOP-04", "SOP-05", "SOP-06", "SOP-07", "SOP-08", "SOP-09", "SOP-10", "SOP-11", "SOP-12"]) {
      const r = await as(A01, (c) => scoreSopCode(c, id, tools));
      expect(r.tru_diem.filter((x) => !x.startsWith("10:") && !x.startsWith("8: chưa đạt")), id).toEqual([]);
      // Điều kiện nghiệm thu: có, chạy được trên DB thật (đạt hay chưa là kết quả vận hành).
      expect(r.nghiem_thu!.length, id).toBeGreaterThanOrEqual(2);
      expect(r.nghiem_thu!.filter((n) => n.loi || n.dat === null), id).toEqual([]);
      expect([1, 2, 3, 4, 5, 6, 7].map((k) => r.diem[k]), id).toEqual([10, 10, 10, 10, 10, 10, 10]);
    }
    const none = await as(A01, (c) => scoreSopCode(c, "SOP-99", tools));
    expect(none.diem[1]).toBe(0);
  });
});

describe("V4 sự kiện SOP → n8n → Paperclip", () => {
  it("chạm 80% trần ngày Facebook: một sự kiện, không trùng; ack thì hết chờ; lỗi thì đếm lần thử", async () => {
    const { pendingSopEvents, ackSopEvents } = await import("@/v4/events");
    await as("system:test", async (c) => {
      const today = (await c.query("select ((now() at time zone 'Asia/Ho_Chi_Minh')::date)::text d")).rows[0].d;
      await c.query("insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by) values ($1,'ads:meta:day',100000,$2,'ceo:test'), ($1,'ads:meta:month',3000000,$2,'ceo:test')", [orgId, today]);
      await c.query("insert into kmc.ad_daily (org_id, platform, level, external_id, date, spend_vnd, impressions, clicks, conversions, platform_leads) values ($1,'meta','campaign','c-ev',$2,85000,1000,10,3,0)", [orgId, today]);
    });
    const r1 = await as("system:n8n", (c) => pendingSopEvents(c, orgId));
    const ev = r1.events.filter((e) => e.su_kien === "E-NGAN-SACH-80");
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ sop: "SOP-07", noi_dung: expect.stringMatching(/Facebook hôm nay chi 85\.000 đ \/ trần ngày 100\.000 đ/) });
    const r2 = await as("system:n8n", (c) => pendingSopEvents(c, orgId));
    expect(r2.events.filter((e) => e.su_kien === "E-NGAN-SACH-80")).toHaveLength(1);
    await as("system:n8n", (c) => ackSopEvents(c, [ev[0].id], false, "HTTP 502"));
    expect(await as("system:n8n", async (c) => (await c.query("select attempts, last_error from kmc.v4_events where id = $1", [ev[0].id])).rows[0])).toEqual({ attempts: 1, last_error: "HTTP 502" });
    await as("system:n8n", (c) => ackSopEvents(c, [ev[0].id], true));
    const r3 = await as("system:n8n", (c) => pendingSopEvents(c, orgId));
    expect(r3.events.filter((e) => e.su_kien === "E-NGAN-SACH-80")).toHaveLength(0);
  });
});

describe("V4 công cụ thực thi A01 + nghiệm thu SOP", () => {
  it("tín hiệu → cơ hội (lead project, chia Sales), không xử lý lại; cập nhật lead có nhật ký; nghiệm thu SOP ghi audit_findings", async () => {
    const { runTool, toolCatalog } = await import("@/v4/a01_api");
    const names = toolCatalog(orgId).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["xem_tin_hieu", "xu_ly_tin_hieu", "cap_nhat_lead", "cham_diem_sop", "xin_nghiem_thu_sop"]));
    expect(names.some((n) => /gui_tin|nhan_tin|goi_dien/.test(n))).toBe(false);
    const sid = await as("system:test", async (c) => (await c.query(
      `insert into kmc.market_signals (org_id, kind, title, summary, province, product_line, source_url, source_host, confidence, confidence_basis, action, route_agent, due_at, rule_version, status, hash)
       values ($1,'project','Dự án nhà xưởng KCN Yên Phong 2','Gói thầu PCCC nhà xưởng 20.000 m2, cần cáp tín hiệu chống cháy','Bắc Ninh','F120','https://vd.test/goi-thau-1','vd.test',0.8,'tin RSS','Đánh giá cơ hội cho Sales','A01',now() + interval '2 days','test','new','h-sig-1') returning id`, [orgId])).rows[0].id);
    const call = (name: string, input: Record<string, unknown>) => runTool(orgId, name, { run_id: "run-exec-1", issue_id: null, input });
    // Cổng thứ tự: công cụ hành động bị từ chối khi lượt chưa có nhiệm vụ EXECUTING, và lần từ chối được ghi nhật ký.
    const early = await call("xu_ly_tin_hieu", { id: sid, ket_luan: "co_hoi", ly_do: "x" });
    expect(early.ok).toBe(false);
    expect(early.error).toMatch(/EXECUTING/);
    const gateLog = await as(A01, async (c) => (await c.query("select detail->>'cong_thu_tu' g from kmc.audit_logs where action = 'v4.a01.tool' and target_id = 'run-exec-1' and result = 'error'")).rows);
    expect(gateLog).toEqual([{ g: "tu_choi" }]);
    const wi = await call("tao_nhiem_vu", { ...item({ sop_id: "SOP-05", idempotency_key: "exec-gate-1", fast_track: true }), owner: undefined });
    expect(wi.ok, wi.error).toBe(true);
    const wid = (wi.result as { id: string }).id;
    for (const st of ["READY", "PLANNING", "APPROVED", "EXECUTING"]) expect((await call("chuyen_trang_thai", { id: wid, trang_thai: st })).ok, st).toBe(true);
    const r = await call("xu_ly_tin_hieu", { id: sid, ket_luan: "co_hoi", ly_do: "Gói thầu PCCC nhà xưởng có hạng mục cáp tín hiệu", ten_du_an: "Nhà xưởng KCN Yên Phong 2" });
    expect(r.ok, r.error).toBe(true);
    const leadId = (r.result as { lead_id: string }).lead_id;
    const [l] = await as(A01, async (c) => (await c.query("select lead_type, source, province, need from kmc.leads where id = $1", [leadId])).rows);
    expect(l).toMatchObject({ lead_type: "project", source: expect.stringMatching(/^deal_hunter/), province: expect.any(String) });
    expect(l.need).toMatch(/vd\.test\/goi-thau-1/);
    expect(((await call("xu_ly_tin_hieu", { id: sid, ket_luan: "bo_qua", ly_do: "x" })).result as { loi: string }).loi).toMatch(/đã xử lý/);
    const u = await call("cap_nhat_lead", { id: leadId, ghi_chu: "Cần Sales gọi chủ đầu tư", buoc_tiep_theo: "Gọi xác nhận nhu cầu", han_buoc_tiep: "2026-12-15T09:00:00+07:00" });
    expect(u.ok, u.error).toBe(true);
    const evs = await as(A01, async (c) => (await c.query("select actor, note from kmc.lead_events where lead_id = $1 and actor = 'agent:A01'", [leadId])).rows);
    expect(evs[0].note).toMatch(/Gọi xác nhận/);
    const { auditSop } = await import("@/v4/a02");
    const { scoreSopCode } = await import("@/v4/sop_score");
    const code = await as(A01, (c) => scoreSopCode(c, "SOP-05", names));
    process.env.AI_MODE = "mock";
    try {
      const acc = await auditSop(orgId, "SOP-05", code, { mock: () => ({ diem_nghiem_thu: 10, diem_ngoai_le: 10, diem_thuc_thi: 10, verdict: "PASS", findings: [] }) });
      expect(acc.diem["1"]).toBe(10);
      expect(acc.tong).toBe(70 + 20 + Math.min(code.diem["10a"], 10));
      const [f] = await as(A01, async (c) => (await c.query("select subject, verdict from kmc.audit_findings where id = $1", [acc.findingId])).rows);
      expect(f).toEqual({ subject: "sop:SOP-05", verdict: "PASS" });
    } finally { delete process.env.AI_MODE; }
  });
});

describe("V4 nghiệm thu SOP: rút gọn dữ liệu cho A12", () => {
  it("giữ 4 nhiệm vụ, công cụ ghi kèm bằng chứng, công cụ đọc chỉ đếm; vừa ngữ cảnh", async () => {
    const { compactSopEvidence } = await import("@/v4/a02");
    const items = Array.from({ length: 8 }, (_, i) => ({ id: `w${i}`, evidence: "x".repeat(5000), plan: { a: "y".repeat(3000) }, acceptance_criteria: ["z"] }));
    const tools = [...Array.from({ length: 60 }, () => ({ tool: "xem_quang_cao", result: "ok" })), ...Array.from({ length: 60 }, () => ({ tool: "chuyen_trang_thai", result: "ok" })),
      { tool: "xu_ly_tin_hieu", result: "ok", bang_chung: "b".repeat(2000) }, { tool: "xem_crm", result: "error", loi: "hết giờ" }];
    const out = compactSopEvidence({ items, log: [{ work_item_id: "w0", from_state: "READY", to_state: "PLANNING" }, { work_item_id: "w7", from_state: "READY", to_state: "PLANNING" }], findings: [], tools, outputs: [] });
    expect(out.nhiem_vu).toHaveLength(4);
    expect(out.nhat_ky).toHaveLength(1);
    expect(out.ket_qua_cong_cu.ghi).toHaveLength(2);
    expect(out.ket_qua_cong_cu.doc_so_lan).toEqual({ xem_quang_cao: 60, chuyen_trang_thai: 60 });
    expect(JSON.stringify(out).length).toBeLessThan(12_000);
  });
});

describe("V4 nhật ký công cụ A01 có mã bằng chứng", () => {
  it("công cụ đọc số liệu lưu kết quả rút gọn; A02 thấy trong doc_so_lieu", async () => {
    const { compactSopEvidence } = await import("@/v4/a02");
    const out = compactSopEvidence({ items: [{ id: "w0" }], log: [], findings: [], outputs: [],
      tools: [{ tool: "xem_quang_cao", ma: "run123#2", result: "ok", ket_qua: JSON.stringify({ chi: 24502 }) }, { tool: "xem_quang_cao", ma: "run123#3", result: "ok", ket_qua: JSON.stringify({ chi: 25000 }) }] });
    expect(out.ket_qua_cong_cu.doc_so_lieu).toHaveLength(1);
    expect(JSON.stringify(out.ket_qua_cong_cu.doc_so_lieu[0])).toContain("run123#3");
  });
  it("kết quả công cụ gắn theo nhiệm vụ, tối đa 3 mỗi nhiệm vụ, vừa ngữ cảnh", async () => {
    const { compactSopEvidence } = await import("@/v4/a02");
    const names = ["xem_quang_cao", "xem_crm", "xem_website", "xem_tin_hieu", "giao_nguoi", "xem_nhiem_vu"];
    const tools = [1, 2, 3, 4].flatMap((nv) => names.map((tool, j) => ({ tool, nhiem_vu: nv, ma: `r${nv}#${j}`, result: "ok", ket_qua: "k".repeat(1500), bang_chung: "b".repeat(600) })));
    const items = Array.from({ length: 4 }, (_, i) => ({ id: `w${i}`, evidence: "x".repeat(5000), plan: "p".repeat(3000), acceptance_criteria: ["z"] }));
    const out = compactSopEvidence({ items, log: [], findings: [], tools, outputs: [] });
    const dsl = out.ket_qua_cong_cu.doc_so_lieu;
    expect(dsl).toHaveLength(12);
    for (const nv of [1, 2, 3, 4]) expect(dsl.filter((d) => d.nhiem_vu === nv)).toHaveLength(3);
    expect(out.ket_qua_cong_cu.ghi.every((g) => (g as { nhiem_vu: unknown }).nhiem_vu != null)).toBe(true);
    expect(JSON.stringify(out).length).toBeLessThan(16_000);
  });
});
