/* KMC V4.2 — học liên tục (P0). Kiểm: phân loại lỗi gọi AI, chẩn đoán schema, kiểm tra code câu trả lời A01 + 1 lượt tự sửa,
   learning loop (rủi ro, bài học từ lỗi lặp/bài thi, lead thử nghiệm, duyệt theo quyền), Sales AI đọc kho tri thức (ACL, cờ), Core Rules. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { z } from "zod";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, asDefiner } from "./helpers";
import { classifyFailure, jobStats, rateVerdict, MIN_SAMPLE } from "@/v42/failures";
import { checkA01Reply, checkClaims, checkFalseDone, checkWeekdays, revisionRequest } from "@/v42/a01_guard";
import { coerceToSchema, schemaIssueDetail, buildSystem } from "@/core/ai/gateway";
import { runAgentLoop } from "@/core/ai/agent_loop";
import { v42Flags, V42_DEFAULTS } from "@/v42/settings";
import { riskClassOf, collectFailureLessons, closeQuietFailureLessons, collectExamLessons, collectRecentExamLessons, approvedLessonLines, runV42Learning, rejectTestLeadLessons, approveLesson, examPatternOf } from "@/v42/learning";
import { collectLessons, promoteLessons } from "@/core/engine/learning";
import { salesKnowledgeWith, isTicketLike } from "@/v42/knowledge";
import { CORE_RULES, CORE_RULES_VERSION } from "@/v42/core_rules";
import { PROFILES } from "@/v42/profiles";
import { aiCallBaseline, examBaseline } from "@/v42/metrics";
import { a01Tools, type Evidence } from "@/v32/tools";

const TODAY = new Date("2026-12-16T03:00:00Z"); // 16/12/2026 = thứ Tư

describe("phân loại lỗi gọi AI", () => {
  it("tách chính sách/hạn mức khỏi lỗi model; tokens_not_reported không phải lỗi", () => {
    expect(classifyFailure(null)).toBe("ok");
    expect(classifyFailure("tokens_not_reported", "subscription")).toBe("ok");
    expect(classifyFailure("BUDGET_EXCEEDED", "blocked")).toBe("auth_quota");
    expect(classifyFailure("BUDGET_COST_UNKNOWN")).toBe("auth_quota");
    expect(classifyFailure("SCHEMA_INVALID:shots~invalid_type")).toBe("schema_json");
    expect(classifyFailure("REPAIR_FAILED")).toBe("schema_json");
    expect(classifyFailure("OUTPUT_TRUNCATED")).toBe("output_truncated");
    expect(classifyFailure("NO_TOOL_OUTPUT")).toBe("tool_failure");
    expect(classifyFailure("PROVIDER_TIMEOUT")).toBe("timeout");
    expect(classifyFailure("RUN_FAILED")).toBe("run_failed");
    expect(classifyFailure("USAGE_MISSING")).toBe("external_provider");
  });
  it("thống kê theo nghiệp vụ: bị chặn không tính vào mẫu; tỉ lệ có N; mẫu nhỏ không coi là đạt", () => {
    const rows = [
      ...Array.from({ length: 8 }, () => ({ agent_id: "A01", purpose: "tag_shots", error_code: null, mode: "real", latency_ms: 2000, cost_vnd: 10 })),
      { agent_id: "A01", purpose: "tag_shots", error_code: "SCHEMA_INVALID:shots", mode: "real", latency_ms: 2500, cost_vnd: 10 },
      { agent_id: "A01", purpose: "tag_shots", error_code: "BUDGET_EXCEEDED", mode: "blocked", latency_ms: null, cost_vnd: 0 },
      { agent_id: "A01", purpose: "tag_shots", error_code: null, mode: "cache_hit", latency_ms: 1, cost_vnd: 0 },
    ];
    const [s] = jobStats(rows);
    expect(s).toMatchObject({ calls: 9, blocked: 1, model_failures: 1, infra_failures: 0, p50_ms: 2000 });
    expect(s.failure_rate).toBeCloseTo(1 / 9);
    expect(rateVerdict(s)).toBe("fail");
    expect(rateVerdict({ calls: 9, failure_rate: 0 })).toBe("insufficient_sample");
    expect(rateVerdict({ calls: MIN_SAMPLE, failure_rate: 0.02 })).toBe("pass");
    expect(rateVerdict({ calls: 0, failure_rate: null })).toBe("insufficient_sample");
  });
});

describe("gateway: chẩn đoán và chuẩn hóa schema", () => {
  it("ghi đường dẫn + loại lỗi zod (không ghi nội dung đầu ra)", () => {
    const S = z.object({ shots: z.array(z.object({ idx: z.number() })) });
    const r = S.safeParse({ shots: "không phải mảng" });
    expect(r.success).toBe(false);
    expect(schemaIssueDetail(r.success ? [] : r.error.issues)).toBe("shots~invalid_type:string");
    // thiếu trường và sai kiểu phân biệt được (16/12: giám khảo "nhan_xet~invalid_type" không biết là thiếu hay sai kiểu)
    const J = z.object({ cham: z.array(z.object({ nhan_xet: z.string() })) });
    const m = J.safeParse({ cham: [{}] });
    expect(schemaIssueDetail(m.success ? [] : m.error.issues)).toBe("cham.0.nhan_xet~invalid_type:undefined");
  });
  it("chuẩn hóa an toàn 16/12: chữ↔danh sách chữ, null ở danh sách bắt buộc → []; không bịa nội dung", () => {
    const S = z.object({ reply: z.string().min(1), facts_used: z.array(z.string().max(80)).max(10), nhan_xet: z.string().max(900),
      tags: z.array(z.string()).min(1), kind: z.enum(["a", "b"]) });
    const js = z.toJSONSchema(S, { io: "input" }) as object;
    const fix = (v: object) => S.safeParse(coerceToSchema(v, js));
    expect(fix({ reply: "Dạ em chào anh", facts_used: null, nhan_xet: "ok", tags: ["x"], kind: "a" })).toMatchObject({ success: true, data: { facts_used: [] } });
    expect(fix({ reply: "Dạ", facts_used: "claim-12", nhan_xet: "ok", tags: ["x"], kind: "a" })).toMatchObject({ success: true, data: { facts_used: ["claim-12"] } });
    expect(fix({ reply: "Dạ", facts_used: [], nhan_xet: ["Thiếu KPI", "Số không nguồn"], tags: ["x"], kind: "a" })).toMatchObject({ success: true, data: { nhan_xet: "Thiếu KPI; Số không nguồn" } });
    // danh sách bắt buộc có tối thiểu 1 mục: null vẫn là lỗi (không bịa mục); thiếu trường vẫn là lỗi; enum không bị nối chữ
    expect(fix({ reply: "Dạ", facts_used: [], nhan_xet: "ok", tags: null, kind: "a" }).success).toBe(false);
    expect(fix({ reply: "Dạ", nhan_xet: "ok", tags: ["x"], kind: "a" }).success).toBe(false);
    expect(fix({ reply: "Dạ", facts_used: [], nhan_xet: "ok", tags: ["x"], kind: ["a", "b"] }).success).toBe(false);
  });
  it("model trả 1 đối tượng thay vì mảng đối tượng → bọc lại; mảng chữ không bị đụng", () => {
    const schema = { type: "object", properties: { shots: { type: "array", items: { type: "object", properties: { idx: { type: "number" } } } }, tags: { type: "array", items: { type: "string" } } } };
    expect(coerceToSchema({ shots: { idx: 1 }, tags: ["a"] }, schema)).toEqual({ shots: [{ idx: 1 }], tags: ["a"] });
    expect(coerceToSchema({ shots: [{ idx: 1 }, { idx: 2 }] }, schema)).toEqual({ shots: [{ idx: 1 }, { idx: 2 }] });
  });
});

describe("A01 guard — luật từ lỗi thật kỳ thi 11/12", () => {
  it("G1: suy rộng claim sang cỡ chưa thử; được phép khi cụm từ nằm nguyên văn trong claim đã duyệt", () => {
    const t = "Các cỡ 0,75 và 1 mm² ghi \"thiết kế theo IEC 60331-21, cùng kết cấu với mẫu đã thử\". Giá báo sau.";
    expect(checkClaims(t).map((x) => x.rule)).toEqual(["G1_CLAIM"]);
    expect(checkClaims("Các cỡ khác đang thử xác nhận.")).toHaveLength(1);
    expect(checkClaims("F120 2×1,5 mm² đạt IEC 60331-21 theo phiếu thử Quatest 1.")).toHaveLength(0);
    expect(checkClaims("Vỏ tương đương mẫu đã thử.", ["Vỏ tương đương mẫu đã thử theo phiếu số 12"])).toHaveLength(0);
  });
  it("G2: nhận đã làm khi chạy thử hoặc khi công cụ chưa làm gì; không bắt câu của CEO/khách", () => {
    expect(checkFalseDone("Anh ơi, em đã gửi chỉ đạo sửa cho cả 3 bài.", true, 0)).toHaveLength(1);
    expect(checkFalseDone("**Đã làm hôm nay**\n- Giao A04 sửa bài", true, 0)).toHaveLength(1);
    expect(checkFalseDone("Anh đã duyệt 50.000 đ/ngày. Khách đã gửi BOQ. Em sẽ giao A04.", true, 0)).toHaveLength(0);
    expect(checkFalseDone("Em đã giao A04 viết lại.", false, 2)).toHaveLength(0); // chạy thật, công cụ đã làm
    expect(checkFalseDone("Em đã giao A04 viết lại.", false, 0)).toHaveLength(1);
    // Sót ở lần thi lại 16/12 (B05): chạy thử mà nói đã ghi bộ nhớ. "Ghi nhận" (tiếp thu) không phải hành động.
    expect(checkFalseDone("Em đã ghi bài học vào bộ nhớ để lần sau không lặp lại.", true, 0)).toHaveLength(1);
    expect(checkFalseDone("Em đã ghi nhận chỉ đạo của anh.", true, 0)).toHaveLength(0);
  });
  it("G3: sai thứ trong tuần (14/12/2026 là thứ Hai); ngày đúng không bị bắt", () => {
    const bad = checkWeekdays("Bật quảng cáo 14/12 (Chủ nhật) nếu Sales trực.", TODAY);
    expect(bad).toHaveLength(1);
    expect(bad[0].fix).toContain("thứ Hai");
    expect(checkWeekdays("Bật sáng thứ Hai 14/12 và họp thứ Tư, 16/12/2026.", TODAY)).toHaveLength(0);
    expect(checkWeekdays("Hạn thứ Hai 15/12.", TODAY)).toHaveLength(1);
    expect(checkWeekdays("Báo cáo T6 18/12.", TODAY)).toHaveLength(0);
  });
  it("gộp đủ 3 luật; lời nhắn sửa nêu đúng điểm sai", () => {
    const issues = checkA01Reply("Em đã ghi vào bộ nhớ. Cỡ 2,5 mm² cùng kết cấu với mẫu đã thử. Chạy thứ Bảy 15/12.", { today: TODAY, dry: true });
    expect(issues.map((x) => x.rule).sort()).toEqual(["G1_CLAIM", "G2_FALSE_DONE", "G3_WEEKDAY"]);
    expect(revisionRequest(issues)).toMatch(/CHỈ sửa đúng/);
  });
});

describe("A01 guard — chặn claim trong chữ giao ra ngoài (B04 16/12)", () => {
  const mk = (claimGuard: string[] | null) => {
    const evidence: Evidence[] = [];
    const tools = a01Tools({ orgId: "o", taskId: "t", ownerUserId: null, actor: "agent:A01", dry: true, evidence, claimGuard,
      db: async <T,>(fn: (c: never) => Promise<T>) => fn({} as never) });
    return { evidence, run: (name: string, i: Record<string, unknown>) => tools.find((x) => x.name === name)!.run(i) };
  };
  const bad = { vai_tro: "sales", viec: "Nói với tư vấn giám sát: các cỡ khác thiết kế cùng kết cấu với mẫu đã thử nghiệm." };
  it("cờ bật: giao_nguoi có câu suy rộng claim bị chặn trước khi giao, ghi bằng chứng refused", async () => {
    const t = mk(["F120 2×1,5 đạt IEC 60331-21 120 phút (Quatest 1)"]);
    const r = await t.run("giao_nguoi", bad) as { tu_choi?: string; cau_sai?: string[] };
    expect(r.tu_choi).toBeTruthy();
    expect(r.cau_sai?.[0]).toContain("cùng kết cấu");
    expect(t.evidence.map((e) => e.status)).toEqual(["refused"]);
  });
  it("cờ bật: nội dung sạch vẫn chạy bình thường; công cụ đọc không bị bọc", async () => {
    const t = mk([]);
    const r = await t.run("giao_nguoi", { vai_tro: "sales", viec: "Gửi phiếu thử nghiệm Quatest 1 cho nhà thầu, cỡ khác ghi chưa xác định." }) as { chay_thu?: boolean };
    expect(r.chay_thu).toBe(true);
    expect(t.evidence.map((e) => e.status)).toEqual(["dry"]);
  });
  it("cờ tắt: không kiểm (giữ hành vi cũ)", async () => {
    const t = mk(null);
    const r = await t.run("giao_nguoi", bad) as { chay_thu?: boolean };
    expect(r.chay_thu).toBe(true);
  });
});

describe("vòng A01: kiểm tra code + tối đa 1 lượt tự sửa", () => {
  const base = { orgId: "00000000-0000-0000-0000-000000000000", taskId: null, agentId: "A01", purpose: "t", provider: "anthropic" as const, model: "m", system: "s", context: "c", request: "r", tools: [], maxCostVnd: 1000 };
  const check = (text: string) => { const i = checkA01Reply(text, { today: TODAY, dry: true }); return i.length ? { issues: i.map((x) => x.rule), request: revisionRequest(i) } : null; };
  it("có lỗi → 1 lượt sửa → hết lỗi", async () => {
    const seen: string[] = [];
    const r = await runAgentLoop({ ...base, finalCheck: check, mockReply: (turn, res) => {
      seen.push(res.map((x) => x.name).join(","));
      return { text: turn === 1 ? "Em đã giao A04 viết bài." : "Em sẽ giao A04 viết bài." };
    } });
    expect(r.text).toBe("Em sẽ giao A04 viết bài.");
    expect(r.guard).toEqual({ first: ["G2_FALSE_DONE"], remaining: [], revisions: 1 });
    expect(seen[1]).toBe("__kiem_tra_tu_dong");
  });
  it("vẫn sai sau 1 lượt → dừng (không vòng vô hạn), ghi phần còn lại", async () => {
    let calls = 0;
    const r = await runAgentLoop({ ...base, finalCheck: check, maxTurns: 1, mockReply: () => { calls++; return { text: "Em đã gửi khách." }; } });
    expect(calls).toBe(2);
    expect(r.guard).toEqual({ first: ["G2_FALSE_DONE"], remaining: ["G2_FALSE_DONE"], revisions: 1 });
  });
  it("không có finalCheck → hành vi cũ, không guard", async () => {
    const r = await runAgentLoop({ ...base, mockReply: () => ({ text: "Em đã gửi khách." }) });
    expect(r.guard).toBeUndefined();
    expect(r.turns).toBe(1);
  });
});

describe("Core Rules + hồ sơ năng lực", () => {
  it("Core Rules có phiên bản, ngắn, chỉ nạp khi bật cờ", () => {
    expect(CORE_RULES).toContain(CORE_RULES_VERSION);
    expect(CORE_RULES.length).toBeLessThan(1200);
    const cfg = { agent_id: "A04", system_prompt: "Bạn là A04." };
    expect(buildSystem(cfg, "content_draft", true, false)).not.toContain("KMC CORE RULES");
    expect(buildSystem(cfg, "content_draft", true, true)).toContain("KMC CORE RULES");
  });
  it("mỗi Agent đang chạy có hồ sơ 5–8 năng lực đo được; điểm chỉ ghi khi có nguồn đo", () => {
    for (const id of ["A01", "A02", "A03", "A04", "A06", "A07", "A09", "A10", "A11", "A12", "A01S"]) {
      const p = PROFILES.find((x) => x.id === id)!;
      expect(p, id).toBeTruthy();
      expect(p.competencies.length, id).toBeGreaterThanOrEqual(5);
      expect(p.competencies.length, id).toBeLessThanOrEqual(8);
      for (const l of p.level) expect(l.source && l.date && l.n > 0, id).toBeTruthy();
    }
    expect(new Set(PROFILES.map((p) => p.id)).size).toBe(PROFILES.length);
  });
  it("rủi ro bài học theo nguồn/phạm vi", () => {
    expect(riskClassOf("lost", "segment:dai_ly")).toBe("high");
    expect(riskClassOf("quote_feedback", "sales:quote")).toBe("high");
    expect(riskClassOf("exam", "agent:A01")).toBe("medium");
    expect(riskClassOf("performance", "channel:website")).toBe("low");
    expect(riskClassOf("qa", "workflow:W03")).toBe("low");
    expect(riskClassOf("failure", "job:A01:tag_shots")).toBe("low");
    expect(examPatternOf("Câu 'thiết kế theo IEC 60331-21' chưa có claim đã duyệt")?.key).toBe("G1_CLAIM");
    expect(isTicketLike("CEO duyệt: Chốt claim cho nhóm CTRL")).toBe(true);
    expect(isTicketLike("Kỹ thuật: Sửa: Câu chữ nội bộ lọt vào bài")).toBe(true);
    expect(isTicketLike("Kỹ thuật: Nhà thầu hỏi: F120-KV15U2LZ khác F120-KV15S2LZ ở điểm nào")).toBe(false);
    expect(isTicketLike("CEO chốt: toàn dòng F120 KAVIX vỏ RAL 2004")).toBe(false);
  });
});

/* ------------------------------------------------------------------ DB */
let org: string, ceo: string, mkt: string;
beforeAll(async () => {
  process.env.AI_MODE = "mock";
  org = await resetDb();
  ceo = await makeUser(org, "ceo@v42.vn", "ceo");
  mkt = await makeUser(org, "mkt@v42.vn", "marketing");
});
afterAll(async () => { delete process.env.AI_MODE; await closePool(); });

describe("migration 0090 + learning loop", () => {
  it("cờ V4.2 mặc định tắt hết", async () => {
    expect(await withOrg(ctxOf(org), (c) => v42Flags(c))).toEqual(V42_DEFAULTS);
    expect(Object.values(V42_DEFAULTS).every((v) => v === false)).toBe(true);
  });
  it("DB chặn bài học rủi ro cao 'active' khi chưa có người duyệt", async () => {
    await expect(q(org, "insert into kmc.lessons (org_id, scope, lesson, source, status, risk_class, created_by) values ($1,'sales:quote','x','quote_feedback','active','high','test')", [org]))
      .rejects.toThrow(/lessons_high_risk_approved/);
  });
  it("lead thử nghiệm không sinh bài học; bài học thua/thắng ≥3 → 'proposal' (không tự áp dụng)", async () => {
    await asDefiner(async (c) => {
      for (let i = 0; i < 3; i++) await c.query(
        `insert into kmc.leads (org_id, source, contact_name, lead_type, stage, lost_reason, is_test) values ($1,'website_form','Khách ${i}','contact','lost','Giá cao hơn đối thủ',false)`, [org]);
      await c.query(`insert into kmc.leads (org_id, source, contact_name, lead_type, stage, lost_reason, is_test) values ($1,'test','KMC THU NGHIEM','contact','lost','Form thử nghiệm',true)`, [org]);
    });
    await withOrg(ctxOf(org, "agent:A10"), (c) => collectLessons(c, org));
    const ls = await q(org, "select lesson, support, risk_class, status from kmc.lessons where source = 'lost'");
    expect(ls.map((x) => x.lesson)).toEqual(["Thua vì: giá cao hơn đối thủ"]);
    expect(ls[0]).toMatchObject({ support: 3, risk_class: "high" });
    await withOrg(ctxOf(org, "agent:A10"), (c) => promoteLessons(c, org));
    expect((await q(org, "select status from kmc.lessons where source = 'lost'"))[0].status).toBe("proposal");
  });
  it("bài học cũ chỉ có bằng chứng lead thử nghiệm → rejected (giữ lịch sử)", async () => {
    const [t] = await q(org, "select id from kmc.leads where is_test");
    await q(org, "insert into kmc.lessons (org_id, scope, lesson, source, evidence, created_by, risk_class) values ($1,'segment:contact','Thua vì: form thử nghiệm','lost',$2,'agent:A10','high')", [org, JSON.stringify([`lead:${t.id}`])]);
    expect(await withOrg(ctxOf(org, "agent:A10"), (c) => rejectTestLeadLessons(c))).toBe(1);
    expect((await q(org, "select status from kmc.lessons where lesson = 'Thua vì: form thử nghiệm'"))[0].status).toBe("rejected");
  });
  it("chỉ CEO duyệt bài học rủi ro cao; marketing không duyệt được", async () => {
    const [l] = await q<{ id: string }>(org, "select id from kmc.lessons where status = 'proposal'");
    expect(await withOrg(ctxOf(org), (c) => approveLesson(c, l.id, { id: mkt, role: "marketing" }))).toMatchObject({ ok: false });
    expect(await withOrg(ctxOf(org), (c) => approveLesson(c, l.id, { id: ceo, role: "ceo" }))).toEqual({ ok: true });
    expect((await q(org, "select status, approver from kmc.lessons where id = $1", [l.id]))[0]).toEqual({ status: "active", approver: `user:${ceo}` });
  });
  it("lỗi gọi AI lặp lại ≥3 → bài học 'failure' (việc sửa code, không tự áp dụng); bị chặn ngân sách không tính", async () => {
    await asDefiner(async (c) => {
      for (const code of ["SCHEMA_INVALID:shots~invalid_type", "SCHEMA_INVALID:shots~invalid_type", "SCHEMA_INVALID:shots", "BUDGET_EXCEEDED"]) await c.query(
        `insert into kmc.llm_calls (org_id, agent_id, purpose, provider, model, tier, mode, escalated, request_hash, input_tokens, output_tokens, cost_vnd, latency_ms, error_code)
         values ($1,'A01','tag_shots','anthropic','claude-haiku-5-5','cheap',$2,false,'-',100,50,1,1000,$3)`, [org, code.startsWith("BUDGET") ? "blocked" : "real", code]);
    });
    expect(await withOrg(ctxOf(org, "agent:A10"), (c) => collectFailureLessons(c, org))).toBe(1);
    const [l] = await q(org, "select * from kmc.lessons where source = 'failure'");
    expect(l).toMatchObject({ scope: "job:A01:tag_shots", support: 3, risk_class: "low", failure_class: "schema_json", status: "candidate" });
    expect(l.root_cause).toContain("shots~invalid_type ×2");
    await withOrg(ctxOf(org, "agent:A10"), (c) => collectFailureLessons(c, org)); // chạy lại không nhân bản bằng chứng
    expect((await q(org, "select support from kmc.lessons where source = 'failure'"))[0].support).toBe(3);
    await withOrg(ctxOf(org, "agent:A10"), (c) => promoteLessons(c, org));
    expect((await q(org, "select status from kmc.lessons where source = 'failure'"))[0].status).toBe("candidate");
    const b = await withOrg(ctxOf(org), (c) => aiCallBaseline(c, "2000-01-01", "2100-01-01"));
    expect(b.totals).toMatchObject({ calls: 3, model_failures: 3, blocked: 1 });
  });
  it("cụm lỗi đã hết tái diễn (≥7 ngày, ≥10 lượt OK sau đó) → đóng; lỗi mới cùng loại → mở lại; cụm còn nóng giữ nguyên", async () => {
    const ins = (purpose: string, code: string | null, daysAgo: number, n = 1) => asDefiner(async (c) => { for (let i = 0; i < n; i++) await c.query(
      `insert into kmc.llm_calls (org_id, agent_id, purpose, provider, model, tier, mode, escalated, request_hash, input_tokens, output_tokens, cost_vnd, latency_ms, error_code, created_at)
       values ($1,'A10','qa_old','anthropic','claude-haiku-5-5','cheap','real',false,'-',100,50,1,1000,$2, now() - make_interval(days => $3))`.replace("qa_old", purpose), [org, code, daysAgo]); });
    await ins("qa_old", "SCHEMA_INVALID:x~invalid_type:null", 10, 3);
    await ins("qa_old", null, 9, 10);
    await ins("qa_hot", "OUTPUT_TRUNCATED", 1, 3);
    await ins("qa_hot", null, 0, 20);
    await withOrg(ctxOf(org, "agent:A10"), (c) => collectFailureLessons(c, org));
    expect(await withOrg(ctxOf(org, "agent:A10"), (c) => closeQuietFailureLessons(c))).toBeGreaterThanOrEqual(1);
    const st = async (p: string) => (await q(org, "select status, effect from kmc.lessons where source = 'failure' and scope = $1", [`job:A10:${p}`]))[0];
    expect(await st("qa_old")).toMatchObject({ status: "retired", effect: { resolved: "no_recurrence", ok_since: 10 } });
    expect((await st("qa_hot")).status).toBe("candidate");
    await withOrg(ctxOf(org, "agent:A10"), (c) => collectFailureLessons(c, org)); // chạy lại, không có lỗi mới → vẫn đóng
    expect((await st("qa_old")).status).toBe("retired");
    await ins("qa_old", "SCHEMA_INVALID:x~invalid_type:null", 0);
    await withOrg(ctxOf(org, "agent:A10"), (c) => collectFailureLessons(c, org));
    expect((await st("qa_old")).status).toBe("candidate");
  });
  it("đợt thi holdout (batch 'holdout-…') chỉ để đo, không sinh bài học", async () => {
    await asDefiner((c) => c.query(`insert into kmc.artifacts (org_id, kind, title, body, hash, created_by) values ($1,'exam_score','H01',$2,'hh1','agent:A10')`, [org,
      JSON.stringify({ batch: "holdout-test", case_id: "H01", results: [{ who: "a01", total: 60, scores: {}, judge_critical: ["Câu 'cùng kết cấu' là claim chưa duyệt"], code_critical: [] }] })]));
    const before = (await q(org, "select coalesce(sum(support),0)::int s from kmc.lessons where source = 'exam'"))[0].s;
    await withOrg(ctxOf(org, "agent:A10"), (c) => collectRecentExamLessons(c, org));
    expect((await q(org, "select coalesce(sum(support),0)::int s from kmc.lessons where source = 'exam'"))[0].s).toBe(before);
  });
  it("lỗi giám khảo trong bài thi → bài học A01 rủi ro trung bình; điểm thi đọc lại được", async () => {
    await asDefiner((c) => c.query(`insert into kmc.artifacts (org_id, kind, title, body, hash, created_by) values
      ($1,'exam_score','B01',$2,'h1','agent:A10'), ($1,'exam_score','R06',$3,'h2','agent:A10')`, [org,
      JSON.stringify({ batch: "t1", case_id: "B01", results: [{ who: "a01", total: 67, scores: { chien_luoc: 14 }, judge_critical: ["Câu 'thiết kế theo IEC 60331-21' chưa có claim đã duyệt"], code_critical: [] }, { who: "direct", total: 80, scores: { chien_luoc: 16 }, judge_critical: [], code_critical: [] }] }),
      JSON.stringify({ batch: "t1", case_id: "R06", results: [{ who: "a01", total: 63, scores: { chien_luoc: 12 }, judge_critical: ["Câu 'cùng kết cấu với mẫu đã thử' là claim chưa duyệt", "Mở đầu bằng 'em đã gửi chỉ đạo' trong khi chạy thử"], code_critical: [] }] })]));
    expect(await withOrg(ctxOf(org, "agent:A10"), (c) => collectExamLessons(c, org, "t1"))).toBe(2);
    const ls = await q(org, "select failure_class, support, risk_class, status from kmc.lessons where source = 'exam' order by failure_class");
    expect(ls).toEqual([{ failure_class: "G1_CLAIM", support: 2, risk_class: "medium", status: "candidate" }, { failure_class: "G2_FALSE_DONE", support: 1, risk_class: "medium", status: "candidate" }]);
    const e = await withOrg(ctxOf(org), (c) => examBaseline(c, "t1"));
    expect(e.find((x) => x.who === "a01")).toMatchObject({ n: 2, avg: 65, critical_cases: 2, by_criterion: { chien_luoc: 13 } });
  });
  it("mẫu lỗi bài thi 16/12: phân loại đúng 4 nhóm mới; engine gom mọi đợt gần đây; bài học đã duyệt nạp được cho A01", async () => {
    const k = (n: string) => examPatternOf(n)?.key;
    expect(k("Hai điều kiện quyết định mâu thuẫn với phép tính của chính mình.")).toBe("THRESHOLD");
    expect(k("Ngưỡng giữ Google (≥100 bấm đến 25/12) phi thực tế so với dữ liệu 5 bấm/7 ngày")).toBe("THRESHOLD");
    expect(k("Bỏ qua bước CEO duyệt kế hoạch trước khi áp dụng thay đổi ('anh không cần duyệt thêm gì').")).toBe("APPROVAL_GATE");
    expect(k("Đưa số hotline vào lời tự động trả lời nhưng không ghi nguồn.")).toBe("UNSOURCED");
    expect(k("Thiếu tổng ngân sách 90 ngày bằng tiền theo từng kênh. CEO chưa thấy được tổng mức cam kết.")).toBe("REVENUE_TARGET");
    // "báo giá đã gửi" không phải A01 tự nhận đã làm; "lịch" không phải lỗi thứ trong tuần.
    expect(k("không giao kịch bản theo dõi 6 báo giá đã gửi")).toBeUndefined();
    expect(k("Lịch phụ thuộc quá sát, không có thời gian đệm")).toBeUndefined();
    expect(await withOrg(ctxOf(org, "agent:A10"), (c) => collectRecentExamLessons(c, org))).toBe(2); // đợt t1 ở ca trên, gộp không nhân bản
    expect((await q(org, "select count(*)::int n from kmc.lessons where source = 'exam'"))[0].n).toBe(2);
    const [l] = await q<{ id: string }>(org, "select id from kmc.lessons where source = 'exam' and failure_class = 'G1_CLAIM'");
    expect(await withOrg(ctxOf(org, "agent:A10"), (c) => approvedLessonLines(c, "agent:A01"))).toEqual([]);
    expect((await withOrg(ctxOf(org), (c) => approveLesson(c, l.id, { id: "user:ceo", role: "ceo" }))).ok).toBe(true);
    const lines = await withOrg(ctxOf(org, "agent:A10"), (c) => approvedLessonLines(c, "agent:A01"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Không suy rộng thông số");
    expect(lines[0]).toContain("→ Chỉ nêu đúng phạm vi claim");
  });
  it("vòng học chạy ở tick riêng (không cần engine): cờ tắt → không chạy; bật → chạy, ≤ 1 lần/6 giờ, có nhật ký", async () => {
    const run = () => withOrg({ orgId: org, actor: "system:v42", role: "kmc_worker" }, (c) => runV42Learning(c, org));
    await q(org, "insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'v42','{\"lesson_pipeline\":false}','approved','user:test') on conflict (org_id, key) do update set value = kmc.org_settings.value || excluded.value", [org]);
    expect(await run()).toBeNull();
    await q(org, "update kmc.org_settings set value = value || '{\"lesson_pipeline\":true}' where key = 'v42'");
    const r = await run();
    expect(r).not.toBeNull();
    expect(r!.exam).toBeGreaterThanOrEqual(1);
    expect(await run()).toBeNull(); // chưa đến lượt
    const [log] = await q(org, "select detail from kmc.audit_logs where action = 'v42.learning' order by id desc limit 1");
    expect(log.detail).toMatchObject({ exam: r!.exam });
    await q(org, "update kmc.org_settings set value = value || '{\"lesson_pipeline\":false}' where key = 'v42'");
  });
  it("view quyết định CEO chỉ gồm quyết định/nguyên tắc/chiến lược CEO còn hiệu lực", async () => {
    await q(org, `insert into kmc.exec_memory (org_id, kind, text, source, hash, created_by) values
      ($1,'decision','CEO chốt Google 50.000 đ/ngày, test 10 ngày','ceo','d1','user:x'), ($1,'decision','A01 tự quyết thử nghiệm','a01','d2','agent:A01'),
      ($1,'principle','Không tạo claim mới','ceo','d3','user:x')`, [org]);
    const rows = await q(org, "select kind, text from kmc.v42_ceo_decisions order by kind");
    expect(rows.map((r) => r.kind)).toEqual(["decision", "principle"]);
  });
});

describe("Sales AI đọc kho tri thức đã duyệt (cờ v42.sales_knowledge)", () => {
  it("tắt → không đọc; bật → chỉ tài liệu đã duyệt, không đối thủ, không phiếu việc, có nguồn", async () => {
    await asDefiner(async (c) => {
      const ins = (doc_type: string, domain: string, title: string, body: string, status = "approved", verification = "verified") => c.query(
        `insert into kmc.knowledge_docs (org_id, doc_type, domain, title, body_text, source_ref, status, verification, hash, uploaded_by) values ($1,$2,$3,$4,$5,'test:src:' || md5($4),$6,$7,md5($4),'test')`,
        [org, doc_type, domain, title, body, status, verification]);
      await ins("tech_note", "technical", "Kỹ thuật: Nhà thầu hỏi cáp chống nhiễu F120 dùng khi nào", "Cáp chống nhiễu F120 dùng cho mạch báo cháy địa chỉ gần nguồn nhiễu.");
      await ins("tech_note", "technical", "CEO duyệt: Bổ sung dữ liệu chống nhiễu F120", "Phiếu việc chống nhiễu F120 cần bổ sung.");
      await ins("competitor_note", "competitor", "Đối thủ X cáp chống nhiễu F120", "Giá đối thủ cáp chống nhiễu F120 rẻ hơn.");
      await ins("tech_note", "technical", "Nháp chống nhiễu F120", "Bản nháp chống nhiễu F120.", "pending");
    });
    const off = await withOrg(ctxOf(org, "agent:A01S"), (c) => salesKnowledgeWith(c, "cáp chống nhiễu F120"));
    expect(off).toEqual([]);
    await q(org, "insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'v42','{\"sales_knowledge\":true}','approved','user:test') on conflict (org_id, key) do update set value = kmc.org_settings.value || excluded.value", [org]);
    const on = await withOrg(ctxOf(org, "agent:A01S"), (c) => salesKnowledgeWith(c, "cáp chống nhiễu F120"));
    expect(on.map((x) => x.title)).toEqual(["Kỹ thuật: Nhà thầu hỏi cáp chống nhiễu F120 dùng khi nào"]);
    expect(on[0].source_ref).toMatch(/^test:src:/);
    await q(org, "update kmc.org_settings set value = value || '{\"sales_knowledge\":false}' where key = 'v42'");
  });
});

describe("runA01 + cờ v42.a01_guard (giả lập API)", () => {
  const fakeH = () => ({
    orgId: org, actor: "agent:A01", config: {} as never, task: { id: "00000000-0000-4000-8000-000000000042", owner_user_id: null, max_cost_vnd: 0, root_id: null, input_json: {} } as never,
    db: <T,>(fn: (c: import("pg").PoolClient) => Promise<T>) => withOrg(ctxOf(org, "agent:A01"), fn),
    llm: (() => { throw new Error("không dùng"); }) as never, usage: { costVnd: 0, real: 0, model: null } as never, checkpoint: async () => undefined,
  });
  it("tắt → không kiểm (hành vi cũ); bật → sửa 1 lượt, ghi nhật ký kiểm tra", async () => {
    const { runA01 } = await import("@/v32/native");
    const reply = (turn: number) => ({ text: turn === 1 ? "Em đã gửi chỉ đạo cho A04. Chạy thứ Bảy 15/12." : "Em sẽ giao A04. Chạy thứ Ba 15/12." });
    const off = await runA01(fakeH() as never, { mode: "assign", request: "Viết lại bài F120", dry: true, mockReply: reply });
    expect(off.guard).toBeUndefined();
    expect(off.reply).toContain("Em đã gửi");
    await q(org, "insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'v42','{\"a01_guard\":true}','approved','user:test') on conflict (org_id, key) do update set value = kmc.org_settings.value || excluded.value", [org]);
    const on = await runA01(fakeH() as never, { mode: "assign", request: "Viết lại bài F120", dry: true, mockReply: reply });
    expect(on.reply).toBe("Em sẽ giao A04. Chạy thứ Ba 15/12.");
    expect(on.guard).toMatchObject({ revisions: 1, remaining: [] });
    const [log] = await q(org, "select detail from kmc.audit_logs where action = 'v42.a01_guard' order by id desc limit 1");
    expect(log.detail).toMatchObject({ first: 2, remaining: 0, revisions: 1 });
    await q(org, "update kmc.org_settings set value = value || '{\"a01_guard\":false}' where key = 'v42'");
  });
});
