/* KMC V2 — kiểm thử end-to-end các quy trình mới (DB Postgres thật chạy đủ migration; không dùng MOCK làm bằng chứng).
   Quy trình đã có test E2E từ trước (xem docs/kmc-v2/03_TEST_EVIDENCE.md): tìm & xác minh đại lý (uat_workflows U01/U22),
   tạo–kiểm duyệt–xuất bản nội dung (uat_workflows W03 + publish.test), ngân sách token (uat_cost), báo cáo CEO (uat_workflows W09). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, approveBudget, drain } from "./helpers";
import { runEngine } from "@/core/engine/engine";
import { createWorkflowRun, propagateBlocked } from "@/core/workflows";
import { ingestInboundLead } from "@/core/leads";
import { campaignFunnels, diagnoseCampaign } from "@/core/crm/funnel";
import { buildKpiSnapshot } from "@/core/reports";

let orgId: string;
let ceo: string;
const MONDAY = new Date("2026-12-07T01:00:00Z");           // 08:00 thứ Hai 07/12/2026 (giờ VN)
const set = (key: string, value: unknown) => withOrg(ctxOf(orgId), (c) => c.query(
  `insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,$2,$3,'approved','test') on conflict (org_id, key) do update set value = excluded.value`,
  [orgId, key, JSON.stringify(value)]));
const count = async (sql: string, p: unknown[] = []) => Number((await q<{ n: string }>(orgId, sql, p))[0].n);
const llmCalls = () => count("select count(*) n from kmc.llm_calls");

beforeAll(async () => {
  orgId = await resetDb();
  ceo = await makeUser(orgId, "ceo@kavix.test", "ceo", { salesLead: true });
  await set("acting_roles", { sales: "ceo", marketing: "ceo", technical: "ceo" });
  await set("dealer_targets", { primary: ["Ninh Bình", "Phú Thọ", "Hà Nội", "Bắc Ninh", "Thái Nguyên"], secondary: [] });
  await approveBudget(orgId, 2_000_000);
});
afterAll(async () => { await closePool(); });

describe("E2E-1 Tự lập kế hoạch marketing tuần", () => {
  it("lượt engine đầu tuần tạo đúng 1 kế hoạch có việc theo chức danh, báo từng người, 0 lần gọi AI; chạy lại không tạo thêm", async () => {
    const before = await llmCalls();
    const r = await runEngine(orgId, { force: true, now: MONDAY });
    expect(r.ran).toBe(true);
    const plans = await q<{ items: { role: string; task: string; auto: boolean; ai_budget_vnd: number }[]; inputs: Record<string, unknown>; period_start: string }>(orgId, "select items, inputs, period_start::text from kmc.plans where period = 'week'");
    expect(plans).toHaveLength(1);
    expect(plans[0].period_start).toBe("2026-12-07");
    const items = plans[0].items;
    expect(items.some((i) => i.role === "marketing" && /bài SEO/.test(i.task) && i.auto && i.ai_budget_vnd > 0)).toBe(true);
    expect(items.some((i) => i.role === "sales" && /doanh nghiệp tiềm năng/.test(i.task))).toBe(true);
    expect(plans[0].inputs.ai_week_budget_vnd).toBeGreaterThan(0);
    expect(await count("select count(*) n from kmc.notifications where kind = 'weekly_plan'")).toBeGreaterThanOrEqual(1);
    expect(await llmCalls()).toBe(before);
    await runEngine(orgId, { force: true, now: new Date(MONDAY.getTime() + 3600_000) });
    expect(await count("select count(*) n from kmc.plans where period = 'week'")).toBe(1);
  });
});

describe("E2E-2 Chuỗi doanh thu: chiến dịch → lead → RFQ → cơ hội → đơn → doanh thu, CPL/CAC/ROAS", () => {
  let campId: string;
  it("lead từ form có utm_campaign tự gắn chiến dịch, được phân loại (điểm, sản phẩm phù hợp) và chuyển Sales", async () => {
    campId = (await q<{ id: string }>(orgId, `insert into kmc.campaigns (org_id, name, objective, channel, utm_campaign, start_date, end_date, target_leads, target_cpl_vnd, budget_vnd, budget_approved_by, status, created_by)
       values ($1,'F120 PCCC Ninh Bình T12','30 lead nhà thầu PCCC','google_ads','f120-pccc-nb-t12', '2026-12-01','2026-12-31', 30, 200000, 3000000, 'user:ceo', 'active','test') returning id`, [orgId]))[0].id;
    const lead = await withOrg(ctxOf(orgId), (c) => ingestInboundLead(c, orgId, "website_form", "h-e2e-1", {
      event_id: "evt-e2e-0001", form: "rfq", company_name: "Cty PCCC An Phát", contact_name: "Anh Phát", phone: "0912345001", email: null,
      province: "Ninh Bình", need: "Cần 2.000 m cáp báo cháy chống cháy cho nhà xưởng", product_interest: null, consent: true,
      utm: { utm_source: "google", utm_campaign: "F120-PCCC-NB-T12" }, page_url: "https://kavix.vn/cap-chong-chay" }));
    const l = (await q<{ campaign_id: string; stage: string; sales_owner: string | null }>(orgId, "select campaign_id, stage, sales_owner from kmc.leads where id = $1", [lead.leadId]))[0];
    expect(l.campaign_id).toBe(campId);                         // khớp không phân biệt hoa thường
    expect(l.stage).toBe("assigned");
    expect(l.sales_owner).toBe(ceo);
    await runEngine(orgId, { force: true, now: new Date(MONDAY.getTime() + 2 * 3600_000) });
    const s = (await q<{ lead_score: number; product_fit: string[]; next_action: string }>(orgId, "select lead_score, product_fit, next_action from kmc.leads where id = $1", [lead.leadId]))[0];
    expect(s.lead_score).toBeGreaterThanOrEqual(70);
    expect(s.product_fit).toContain("F120");
    expect(s.next_action).toBeTruthy();
    // Lead không có utm khớp → không gắn (không đoán)
    const other = await withOrg(ctxOf(orgId), (c) => ingestInboundLead(c, orgId, "website_form", "h-e2e-2", {
      event_id: "evt-e2e-0002", form: "contact", contact_name: "Chị B", phone: "0912345002", province: "Hà Nội", need: "hỏi giá", consent: true, utm: { utm_campaign: "khong-ton-tai" } }));
    expect((await q<{ campaign_id: string | null }>(orgId, "select campaign_id from kmc.leads where id = $1", [other.leadId]))[0].campaign_id).toBeNull();

    // RFQ → báo giá → đơn xác nhận; chi tiêu có nguồn
    await q(orgId, "update kmc.leads set stage = 'rfq' where id = $1", [lead.leadId]);
    await q(orgId, `insert into kmc.quotes (org_id, lead_id, quote_ref, status, amount_vnd, sent_at, created_by) values ($1,$2,'BG-E2E-1','sent', 120000000, now(), 'test')`, [orgId, lead.leadId]);
    await q(orgId, "update kmc.leads set stage = 'quoted' where id = $1", [lead.leadId]);
    const co = (await q<{ id: string }>(orgId, `insert into kmc.companies (org_id, legal_name, normalized_name, province, category, created_by) values ($1,'Cty PCCC An Phát','pccc an phat','Ninh Bình','dai_ly_pccc','test') returning id`, [orgId]))[0].id;
    await q(orgId, `insert into kmc.orders (org_id, order_ref, lead_id, company_id, actual_revenue, status, is_first_order, confirmed_at, confirmed_by) values ($1,'DH-E2E-1',$2,$3, 96000000,'confirmed', true, now(), $4)`, [orgId, lead.leadId, co, ceo]);
    await q(orgId, `insert into kmc.metrics_daily (org_id, date, channel, campaign_id, metric_name, value, source_ref, synced_at) values ($1,current_date - 2,'google_ads',$2,'ad_spend_vnd', 400000,'Báo cáo Google Ads 05/12 (test)', now())`, [orgId, campId]);

    const f = (await withOrg(ctxOf(orgId), (c) => campaignFunnels(c))).find((x) => x.campaign_id === campId)!;
    expect([f.leads, f.qualified, f.rfq, f.opportunities, f.orders, f.customers, f.dealers_with_orders]).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(f.spend_vnd).toBe(400000);
    expect(f.revenue_vnd).toBe(96000000);
    expect(f.cpl_vnd).toBe(400000);           // 400.000 / 1 lead
    expect(f.cac_vnd).toBe(400000);           // 400.000 / 1 khách có đơn
    expect(f.roas).toBe(240);                 // 96.000.000 / 400.000
    const o = (await q<{ campaign_id: string; order_date: string }>(orgId, "select campaign_id, order_date::text from kmc.orders where order_ref = 'DH-E2E-1'"))[0];
    expect(o.campaign_id).toBe(campId);      // đơn kế thừa chiến dịch từ lead
    expect(o.order_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("chiến dịch chưa có số chi tiêu → CPL/CAC/ROAS là N/A (null), không phải 0", async () => {
    await q(orgId, `insert into kmc.campaigns (org_id, name, objective, channel, status, created_by) values ($1,'SEO F120','lead tự nhiên','seo','active','test')`, [orgId]);
    const f = (await withOrg(ctxOf(orgId), (c) => campaignFunnels(c))).find((x) => x.name === "SEO F120")!;
    expect([f.spend_vnd, f.cpl_vnd, f.cac_vnd, f.roas, f.revenue_vnd]).toEqual([null, null, null, null, null]);
  });
});

describe("E2E-3 Phát hiện chiến dịch kém hiệu quả → nhiệm vụ tối ưu; việc vượt quyền trình CEO", () => {
  it("chi ≥ 50% ngân sách mà 0 lead → W13 chẩn đoán bằng code, giao việc, tạo approval ads_change cho CEO; không trùng, 0 lần gọi AI", async () => {
    const id = (await q<{ id: string }>(orgId, `insert into kmc.campaigns (org_id, name, objective, channel, utm_campaign, start_date, end_date, target_leads, budget_vnd, budget_approved_by, status, created_by)
       values ($1,'Meta F120 Hà Nội','lead nhà thầu','meta_ads','meta-f120-hn','2026-11-25','2026-12-15', 40, 2000000,'user:ceo','active','test') returning id`, [orgId]))[0].id;
    await q(orgId, `insert into kmc.metrics_daily (org_id, date, channel, campaign_id, metric_name, value, source_ref, synced_at) values ($1,current_date - 1,'meta_ads',$2,'ad_spend_vnd',1200000,'CSV Meta Ads tuần 49 (test)', now())`, [orgId, id]);
    const f = (await withOrg(ctxOf(orgId), (c) => campaignFunnels(c))).find((x) => x.campaign_id === id)!;
    expect(diagnoseCampaign(f, MONDAY).map((i) => i.reason).sort()).toEqual(["leads_behind", "spend_no_leads"]);

    const before = await llmCalls();
    await runEngine(orgId, { force: true, now: new Date(MONDAY.getTime() + 3 * 3600_000) });
    expect(await count("select count(*) n from kmc.events where kind = 'campaign_underperforming' and subject_id = $1", [id])).toBe(2);
    expect(await count("select count(*) n from kmc.tasks where workflow_id = 'W13' and campaign_id = $1", [id])).toBe(1); // 1 lần chạy/chiến dịch/tuần
    await drain();
    const t = (await q<{ status: string; output_json: { summary: string } }>(orgId, "select status, output_json from kmc.tasks where workflow_id = 'W13' and campaign_id = $1", [id]))[0];
    expect(t.status).toBe("succeeded");
    expect(t.output_json.summary).toMatch(/chờ CEO duyệt/);
    const ap = await q<{ action_type: string; status: string; target_type: string }>(orgId, "select action_type, status, target_type from kmc.approvals where target_id = $1", [id]);
    expect(ap.length).toBeGreaterThanOrEqual(1);
    expect(ap.every((a) => a.action_type === "ads_change" && a.status === "pending" && a.target_type === "campaign")).toBe(true);
    expect(await count("select count(*) n from kmc.artifacts a join kmc.tasks t on t.id = a.task_id where a.kind = 'campaign_optimization' and t.campaign_id = $1", [id])).toBe(1);
    expect(await llmCalls()).toBe(before);
    // Chạy lại cùng tuần → không tạo thêm sự kiện/việc
    await runEngine(orgId, { force: true, now: new Date(MONDAY.getTime() + 4 * 3600_000) });
    expect(await count("select count(*) n from kmc.tasks where workflow_id = 'W13' and campaign_id = $1", [id])).toBe(1);
    // Không chi tiền, không đổi chiến dịch khi chưa có CEO duyệt
    expect((await q<{ status: string; budget_vnd: string }>(orgId, "select status, budget_vnd from kmc.campaigns where id = $1", [id]))[0]).toEqual({ status: "active", budget_vnd: "2000000" });
  });
});

describe("E2E-4 Phục hồi khi Agent/API lỗi", () => {
  it("lỗi tạm thời (503) → tự chạy lại kèm các bước sau; quá 2 lần → báo CEO; lỗi nghiệp vụ không tự chạy lại", async () => {
    const run = await withOrg(ctxOf(orgId), (c) => createWorkflowRun(c, { orgId, workflowId: "W09", params: {}, createdBy: "test", runKey: "e2e-health" }));
    const kpi = run.taskIds.kpi, report = run.taskIds.report;
    const fail = async (msg: string) => {
      await q(orgId, "update kmc.tasks set status = 'running' where id = $1", [kpi]);
      await q(orgId, "update kmc.tasks set status = 'failed', last_error = $2 where id = $1", [kpi, msg]);
      await withOrg(ctxOf(orgId), (c) => propagateBlocked(c, kpi, "bước trước lỗi"));
    };
    await fail("ProviderRejected: HTTP 503 overloaded");
    expect((await q<{ status: string }>(orgId, "select status from kmc.tasks where id = $1", [report]))[0].status).toBe("blocked");
    let t0 = MONDAY.getTime() + 5 * 3600_000;
    await runEngine(orgId, { force: true, now: new Date(t0) });
    const k1 = (await q<{ status: string; recoveries: number }>(orgId, "select status, recoveries from kmc.tasks where id = $1", [kpi]))[0];
    expect(k1).toEqual({ status: "queued", recoveries: 1 });
    expect((await q<{ status: string }>(orgId, "select status from kmc.tasks where id = $1", [report]))[0].status).toBe("queued");

    await fail("fetch failed: ECONNRESET"); t0 += 3600_000;
    await runEngine(orgId, { force: true, now: new Date(t0) });
    expect((await q<{ recoveries: number }>(orgId, "select recoveries from kmc.tasks where id = $1", [kpi]))[0].recoveries).toBe(2);
    await fail("HTTP 503"); t0 += 3600_000;
    await runEngine(orgId, { force: true, now: new Date(t0) });
    expect((await q<{ status: string }>(orgId, "select status from kmc.tasks where id = $1", [kpi]))[0].status).toBe("failed");
    expect(await count("select count(*) n from kmc.events where kind = 'health_issue' and needs_ceo and payload->>'check' = 'retry_exhausted'")).toBe(1);
    expect(await count("select count(*) n from kmc.notifications where kind = 'ceo_decision' and title like 'Cảnh báo vận hành%'")).toBeGreaterThanOrEqual(1);

    // Lỗi nghiệp vụ (không phải mạng/AI quá tải) → không tự chạy lại
    const run2 = await withOrg(ctxOf(orgId), (c) => createWorkflowRun(c, { orgId, workflowId: "W09", params: {}, createdBy: "test", runKey: "e2e-health-2" }));
    await q(orgId, "update kmc.tasks set status = 'running' where id = $1", [run2.taskIds.kpi]);
    await q(orgId, "update kmc.tasks set status = 'failed', last_error = 'SCHEMA_INVALID: thiếu trường' where id = $1", [run2.taskIds.kpi]);
    await runEngine(orgId, { force: true, now: new Date(t0 + 3600_000) });
    expect((await q<{ status: string; recoveries: number }>(orgId, "select status, recoveries from kmc.tasks where id = $1", [run2.taskIds.kpi]))[0]).toEqual({ status: "failed", recoveries: 0 });
  });

  it("vòng tự chủ ngừng > 60 phút (cron gián đoạn) → ghi nhận và tự chạy lại", async () => {
    await runEngine(orgId, { force: true, now: new Date(MONDAY.getTime() + 20 * 3600_000) });
    expect(await count("select count(*) n from kmc.events where kind = 'health_issue' and payload->>'check' = 'engine_gap'")).toBeGreaterThanOrEqual(1);
  });
});

describe("E2E-5 Báo cáo CEO từ dữ liệu thật", () => {
  it("doanh thu, đại lý mới có đơn, RFQ lấy đúng từ bảng; chi phí quảng cáo có nguồn", async () => {
    const k = await withOrg(ctxOf(orgId), (c) => buildKpiSnapshot(c, new Date()));
    const v = (key: string) => k.kpis.find((x) => x.key === key)?.value;
    const rev = Number((await q<{ s: string }>(orgId, "select sum(actual_revenue) s from kmc.orders where status = 'confirmed'"))[0].s);
    expect(v("confirmed_revenue")).toBe(rev);
    expect(v("new_dealers_with_order")).toBe(1);
    expect(typeof v("total_cost")).toBe("number");   // đã có chi phí quảng cáo có nguồn → không còn N/A
  });

  it("A01 giao cho vai trò CEO đang kiêm (acting_roles) → không báo 'chưa có tài khoản'; vai trò không ai kiêm → vẫn báo", async () => {
    const t = (await q<{ id: string; root_id: string }>(orgId, "select id, root_id from kmc.tasks limit 1"))[0];
    await withOrg(ctxOf(orgId), (c) => c.query(
      `insert into kmc.a01_decisions (org_id, task_id, root_id, agent_id, level, action, owner_role, reason, detail)
       values ($1,$2,$3,'A01','a01','assign','marketing','test acting','{}'), ($1,$2,$3,'A01','a01','assign','admin','test acting','{}')`, [orgId, t.id, t.root_id]));
    const risk = async () => (await withOrg(ctxOf(orgId), (c) => buildKpiSnapshot(c, new Date()))).risks.find((r) => r.text.startsWith("A01 giao việc cho vai trò chưa có tài khoản"))?.text;
    expect(await risk()).toMatch(/: admin —/);              // marketing do CEO kiêm, admin chưa ai kiêm
    await set("acting_roles", { sales: "ceo", marketing: "ceo", technical: "ceo", admin: "ceo" });
    expect(await risk()).toBeUndefined();
    await set("acting_roles", { sales: "ceo", marketing: "ceo", technical: "ceo" });
  });
});

describe("E2E-6 Hồ sơ năng lực + hiệu quả từng Agent (dữ liệu Dashboard CEO)", () => {
  it("11 chức danh đủ nhiệm vụ, công cụ, quyền, KPI/tiêu chí; KPI đo từ DB, chưa có dữ liệu → null", async () => {
    const { CHARTERS, agentPerformance } = await import("@/agents/charter");
    expect(CHARTERS.map((a) => a.id)).toEqual(["A01", "A02", "A03", "A04", "A05", "A06", "A07", "A08", "A09", "A10", "A11"]);
    for (const a of CHARTERS) {
      expect(a.mission.length).toBeGreaterThan(10);
      expect(a.acceptance.length).toBeGreaterThan(0);
      expect(a.authority.length).toBeGreaterThan(0);
      if (!a.tools.length || a.ai === "none") expect(a.status_note ?? a.tools.join("")).toBeTruthy();
    }
    const p = await withOrg(ctxOf(orgId), (c) => agentPerformance(c));
    expect(p.A01.kpi.plans).toBe(1);
    expect(p.A08.kpi.campaigns_active).toBeGreaterThanOrEqual(2);
    expect(p.A08.kpi.spend_30d).toBe(1_600_000);           // 400.000 (Google Ads) + 1.200.000 (Meta) đã nhập có nguồn
    expect(p.A04.kpi.qa_first_pass).toBeNull();             // chưa có bài trong DB test → N/A, không phải 0
  });
});
