import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, drain, asDefiner } from "./helpers";
import { createWorkflowRun } from "@/core/workflows";
import { mesFacts, constructionClaim, numbersNotInFacts, type MesProduct } from "@/agents/technical";
import { a01Resolve } from "@/core/autonomy";
import { aiPace, a01Economics, costBenefit, leadChannel } from "@/core/economics";
import { decideApproval } from "@/core/approvals";

/** CEO 06/12/2026: A11 Kỹ thuật đọc MES; chỉ trình CEO khi MES không có; A01 tư duy kinh tế (AI + quảng cáo). */

let org: string, ceo: string;
// Dữ liệu thật đọc từ MES BMT ngày 06/12/2026 (F120-KV15S2LZ, spec v1 RELEASED).
const F120: MesProduct = {
  code: "F120-KV15S2LZ", group_code: "SFR", group_name: "Cáp tín hiệu F120 chống nhiễu", sales_name: "Cáp tín hiệu KAVIX F120 2 lõi x 1.5mm, có chống nhiễu (S), vỏ LSZH",
  description: "1P×2×1.5 mm² SI/vỏ LSZH, shield AL/PET + drain", brand: "KAVIX", spec_version: 1, spec_status: "RELEASED", released_at: "2026-10-25T09:12:28Z",
  spec: { cores: 2, pairs: 1, insulation: "SIL", sheath: "LSZH", ins_thickness_mm: "0.6", sheath_thickness_mm: "0.75", shield: true, alpet_width_mm: "20", conductor_mat: "BC",
    wire_dia_mm: "0.24", wire_count: 30, drain_mat: "TCCA", drain_dia_mm: "0.2", drain_wires: 15, sheath_color: "RAL 2004", insulation_colors: "Trắng + Nâu", pack_type: "Bobin gỗ", m_per_pack: "500", source_basis: "S2. 1P theo MASTER" },
  results: { a_total_mm2: "1.35716802635079", od_mm: "7.0357865538", od_actual_mm: null, rdc_calc: "13.0156147170318842041541", rdc_limit: "13.3", total_kgkm: "65.5797", tech_check: "Cần pilot và duyệt BOM" },
  synced_at: "2026-12-06T16:40:00Z",
};

beforeAll(async () => {
  org = await resetDb();
  ceo = await makeUser(org, "ceo@test.vn", "ceo");
  await asDefiner((c) => c.query(
    `insert into kmc.mes_products (org_id, code, group_code, group_name, sales_name, description, brand, spec_version, spec_status, released_at, spec, results, source_ref)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'MES snapshot test')`,
    [org, F120.code, F120.group_code, F120.group_name, F120.sales_name, F120.description, F120.brand, F120.spec_version, F120.spec_status, F120.released_at, JSON.stringify(F120.spec), JSON.stringify(F120.results)]));
  // agent A11 exists for this org (seed adds missing agents)
  expect((await q(org, "select 1 from kmc.agent_configs where agent_id = 'A11' and is_current")).length).toBe(1);
});
afterAll(async () => { await closePool(); });

describe("A11 — dữ liệu MES", () => {
  it("chép đúng số MES, ghi rõ giá trị tính toán và đường kính sợi", () => {
    const f = mesFacts(F120).join("\n");
    expect(f).toContain("30 sợi × Ø0,24 mm (đường kính sợi)");
    expect(f).toContain("1,357 mm² (giá trị tính toán)");
    expect(f).toContain("7,04 mm (tính toán, chưa đo thực tế)");
    expect(f).toContain("Cần pilot và duyệt BOM");
    expect(f).not.toMatch(/IEC|chống cháy 120|chứng nhận/);
  });
  it("claim cấu tạo chỉ có cấu tạo, không có kết quả đo/thử nghiệm", () => {
    const cl = constructionClaim(F120)!;
    expect(cl).toContain("cách điện cao su silicone dày danh định 0,6 mm");
    expect(cl).not.toMatch(/Ω|kg\/km|IEC|đường kính ngoài/);
    expect(constructionClaim({ ...F120, spec_status: "DRAFT" })).toBeNull();
  });
  it("số không có trong MES bị phát hiện", () => {
    const facts = mesFacts(F120).join("\n");
    expect(numbersNotInFacts("Vỏ dày 0,75 mm, OD 7,04 mm", facts)).toEqual([]);
    expect(numbersNotInFacts("Chịu 750,5 °C", facts)).toEqual(["750,5"]);
    expect(numbersNotInFacts("Cáp 2 lõi x 1,5 mm² (tên thương mại 1.5mm)", facts)).toEqual([]); // from the sales name "1.5mm"
  });

  it("W11: trả lời từ MES, tự lập claim cấu tạo đã duyệt; câu hỏi chống cháy (MES không có) → trình CEO", async () => {
    const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W11", params: { question: "Cáp F120-KV15S2LZ cấu tạo thế nào, chống cháy được bao nhiêu phút theo IEC 60331?" }, createdBy: "test", runKey: "w11" }));
    await drain();
    const t = (await q<{ status: string }>(org, "select status from kmc.tasks where id = $1", [run.rootId]))[0];
    expect(t.status).toBe("succeeded");
    const cl = await q<{ status: string; claim_type: string; reviewed_by_agent: string }>(org, "select status, claim_type, reviewed_by_agent from kmc.claims where code = 'CLM-F120-KV15S2LZ-CAU-TAO-V1'");
    expect(cl).toEqual([{ status: "approved", claim_type: "spec", reviewed_by_agent: "A11" }]);
    const note = await q<{ body_text: string; status: string }>(org, "select body_text, status from kmc.knowledge_docs where doc_type = 'tech_note'");
    expect(note[0].status).toBe("approved");
    expect(note[0].body_text).toContain("MES chưa có");
    const ap = await q<{ id: string; action_type: string; status: string; artifact_hash: string }>(org, "select id, action_type, status, artifact_hash from kmc.approvals where action_type = 'tech_proposal'");
    expect(ap).toHaveLength(1);
    expect((await q(org, "select * from kmc.notifications where kind = 'ceo_decision' and user_id = $1", [ceo])).length).toBe(1);
    // CEO duyệt → thành ghi chú kỹ thuật đã duyệt
    await withOrg(ctxOf(org), (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, ap[0].id, "approved", "Đồng ý gửi mẫu thử", ap[0].artifact_hash));
    expect((await q(org, "select * from kmc.knowledge_docs where source_ref = $1 and status = 'approved'", [`tech_proposal:${ap[0].id}`])).length).toBe(1);
  });

  it("A11 không được tự duyệt claim tiêu chuẩn/chứng nhận (DB chặn)", async () => {
    await expect(withOrg(ctxOf(org), (c) => c.query(
      `insert into kmc.claims (org_id, code, claim_type, statement, evidence_ref, status, submitted_by, reviewed_by_agent, reviewed_at)
       values ($1,'CLM-X','standard','Đạt IEC 60331','x','approved','agent:A11','A11',now())`, [org]))).rejects.toThrow(/claims_approved_reviewer_check/);
  });

  it("A01 giao câu hỏi kỹ thuật cho A11 (không giao người, không lên CEO)", async () => {
    const run = await withOrg(ctxOf(org), (c) => createWorkflowRun(c, { orgId: org, workflowId: "W09", params: {}, createdBy: "test", runKey: "deleg" }));
    const t = (await q<{ id: string; root_id: string; org_id: string; title: string; agent_id: string; workflow_id: string }>(org, "select id, coalesce(root_id,id) root_id, org_id, title, agent_id, workflow_id from kmc.tasks where id = $1", [run.rootId]))[0];
    const o = await withOrg(ctxOf(org), (c) => a01Resolve(c, t, "blocked", { summary: "Thiếu thông số", proposed_actions: [], missing_inputs: ["Thông số chiều dày vỏ F120-KV15S2LZ"] }));
    expect(o).toMatchObject({ handled: true, action: "delegate" });
    expect((await q(org, "select * from kmc.tasks where workflow_id = 'W11' and created_by = 'agent:A01'")).length).toBe(1);
  });
});

describe("A01 — chi phí và lợi ích", () => {
  it("nhịp chi AI", () => {
    const mid = new Date("2026-12-15T05:00:00Z"); // ~ ngày 15/31
    expect(aiPace(1_000_000, 2_000_000, mid)!).toBeGreaterThan(1);
    expect(aiPace(300_000, 2_000_000, mid)!).toBeLessThan(0.8);
    expect(aiPace(1, 0)).toBeNull();
  });
  it("phân kênh lead", () => {
    expect(leadChannel({ lead_type: "rfq", source: "website_form", utm: { utm_source: "google", utm_medium: "cpc" } })).toBe("google_ads");
    expect(leadChannel({ lead_type: "rfq", source: "website_form", utm: {} })).toBe("seo_web");
    expect(leadChannel({ lead_type: "dealer_application", source: "website_form", utm: {} })).toBe("dealer");
  });
  it("chi AI quá nhịp → A01 tắt bước AI tùy chọn (1 lần/ngày), ghi lý do", async () => {
    await withOrg(ctxOf(org), async (c) => {
      await c.query("insert into kmc.budgets (org_id, scope, limit_amount, spent, period_start, approved_by) values ($1,'ai:month',1000,999,kmc.budget_period('ai:month'),'ceo') on conflict (org_id, scope, period_start) do update set limit_amount = 1000, spent = 999", [org]);
      await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'ai_features','{"brief_outline":true,"ceo_narrative":false,"qa_ai_review":true}','approved','test')
        on conflict (org_id, key) do update set value = excluded.value`, [org]);
    });
    const d = await withOrg(ctxOf(org), (c) => a01Economics(c, org, new Date("2026-12-03T05:00:00Z")));
    expect(d.map((x) => x.action)).toEqual(["cost_cut"]);
    const f = (await q<{ value: Record<string, boolean> }>(org, "select value from kmc.org_settings where key = 'ai_features'"))[0].value;
    expect(Object.values(f).some(Boolean)).toBe(false);
    expect(await withOrg(ctxOf(org), (c) => a01Economics(c, org, new Date("2026-12-03T06:00:00Z")))).toEqual([]); // not twice a day
  });
  it("quảng cáo chi ≥ 2 triệu/14 ngày không ra lead đủ điều kiện → trình CEO một lần; báo cáo có chi phí theo kênh", async () => {
    await withOrg(ctxOf(org), (c) => c.query(
      `insert into kmc.metrics_daily (org_id, date, channel, metric_name, value, source_ref, synced_at) values ($1, current_date - 2, 'google_ads', 'ad_spend_vnd', 2500000, 'test', now())`, [org]));
    const d = await withOrg(ctxOf(org), (c) => a01Economics(c, org));
    expect(d.map((x) => x.action)).toContain("escalate_ceo");
    expect((await q(org, "select * from kmc.notifications where kind = 'ceo_decision' and title like 'A01 đề xuất chỉnh ngân sách quảng cáo%'")).length).toBe(1);
    const again = await withOrg(ctxOf(org), (c) => a01Economics(c, org));
    expect(again.map((x) => x.action)).not.toContain("escalate_ceo");
    const cb = await withOrg(ctxOf(org), (c) => costBenefit(c, 30));
    expect(cb.channels.find((x) => x.channel === "google_ads")?.ads_vnd).toBe(2500000);
  });
});
