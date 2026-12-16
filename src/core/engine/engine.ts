/* KMC 2.0 Autonomous Engine.
   Chạy trong worker (mỗi 15 phút, cấu hình được). Toàn bộ phát hiện + lập việc bằng SQL/rule: KHÔNG gọi AI.
   AI chỉ chạy khi engine tạo workflow (W02/W03) — và chỉ khi có dữ liệu mới, còn ngân sách, chưa vượt trần ngày.
   Không liên hệ khách hàng: mọi hành động với khách là việc của người (Sales), engine chỉ nhắc.
   Tắt: org_settings.autonomy_engine.enabled = false. */
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { createWorkflowRun } from "@/core/workflows";
import { aiPace } from "@/core/economics";
import { proposeSeoKeywords, loadSeoSignals } from "@/agents/research_director";
import { getScoreTargets, importCompanies } from "@/core/dealer/import";
import type { RawCompany } from "@/core/dealer/normalize";
import { scoreLead, productFit, nextActionFor, companyNextAction, LEAD_RULE_VERSION, type ProductLine } from "@/core/crm/score";
import { ensureGoals, goalStatus, ictDate, METRICS, type GoalStatus } from "./goals";
import { runAllEvals, failingAgents, SUITE_VERSION } from "@/core/evals/suites";
import { collectLessons, promoteLessons, measureLessonEffects } from "./learning";
import { v42Flags } from "@/v42/settings";
import { collectFailureLessons, rejectTestLeadLessons, collectRecentExamLessons } from "@/v42/learning";
import { analyzePerformance } from "@/core/performance";
import { checkHealth } from "./health";
import { ensureQuarterPlan, ensureMonthPlan, ensureDayPlan, diagnoseGoal } from "./director";
import { pickCandidates as pickVerifyCandidates } from "@/agents/verify";
import { ensureWeeklyPlan } from "./plan";
import { campaignFunnels, diagnoseCampaign } from "@/core/crm/funnel";
import { v3Config } from "@/v3/config";
import { V3_VERIFY_BACKLOG_SQL } from "@/v3/metrics";
import { pickTarget, DISCOVER_CATEGORIES } from "@/agents/prospecting";

export interface EngineConfig { enabled: boolean; interval_min: number; max_llm_workflows_per_day: number; max_articles_per_week: number; max_prospect_urls_per_run: number }
export const ENGINE_DEFAULTS: EngineConfig = { enabled: true, interval_min: 15, max_llm_workflows_per_day: 2, max_articles_per_week: 2, max_prospect_urls_per_run: 10 };

export interface Detection { kind: string; key: string; subject_type?: string; subject_id?: string | null; priority: number; payload: Record<string, unknown>; stateful: boolean }

export interface EngineResult {
  ran: boolean; reason?: string; run_id?: string;
  detected: number; new_events: number; actions_code: number; actions_notify: number; workflows_created: number; resolved: number; skipped_budget: number;
  notes: string[];
}

async function loadConfig(c: PoolClient): Promise<EngineConfig> {
  const v = (await c.query("select value from kmc.org_settings where key = 'autonomy_engine'")).rows[0]?.value ?? {};
  return { ...ENGINE_DEFAULTS, ...v };
}

/** Gửi thông báo trong ứng dụng cho vai trò phụ trách (theo acting_roles; thiếu người → CEO trong ứng dụng, không email). */
export async function notifyOwner(c: PoolClient, orgId: string, roleIn: string, title: string, body: string, link: string, key: string, kind = "engine_action"): Promise<number> {
  const acting = (await c.query("select value from kmc.org_settings where key = 'acting_roles'")).rows[0]?.value as Record<string, string> | undefined;
  const role = acting?.[roleIn] ?? roleIn;
  const ins = (r: string, k: string) => c.query(
    `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
     select $1, u.id, $2, $3, $4, $5, $6 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = $7 on conflict do nothing`,
    [orgId, kind, title.slice(0, 200), body.slice(0, 3000), link, k, r]);
  let n = (await ins(role, key)).rowCount ?? 0;
  if (!n && role !== "ceo") n = (await ins("ceo", `${key}:ceo`)).rowCount ?? 0;
  return n;
}

// ---------------------------------------------------------------- 1. Hành động bằng code (không tạo việc, không AI)

/** Chấm điểm lại lead khi dữ liệu đầu vào đổi (so input_hash) + điền sản phẩm phù hợp + hành động tiếp theo nếu trống.
 *  lead-v2 (15/12/2026): thêm dữ liệu CRM (loại khách, dự án, số lượng, giá trị, tin khách nhắn, Zalo, đánh giá Sales, đơn hàng).
 *  Giữ các khóa khác trong score_breakdown (classify, flags). onlyId: chấm ngay 1 hồ sơ sau khi Sales sửa;
 *  recentOnly: vòng chăm sóc mỗi phút chỉ chấm hồ sơ vừa đổi / quy tắc cũ / quá 1 ngày (điểm tương tác giảm theo thời gian). */
export async function rescoreLeads(c: PoolClient, opts: { onlyId?: string; recentOnly?: boolean } = {}): Promise<number> {
  const targets = (await getScoreTargets(c)).primary;
  const rows = (await c.query(`
    select l.*, co.legal_name company_name, co.fit_score company_fit, co.category company_category,
           greatest(l.created_at, (select max(e.created_at) from kmc.lead_events e where e.lead_id = l.id and e.event_type in ('stage_change','note','rfq','created'))) as last_act,
           (select count(*)::int from kmc.sales_messages m join kmc.sales_conversations cv on cv.id = m.conversation_id
             where m.direction = 'in' and cv.lead_id in (select l.id union all select ch.id from kmc.leads ch where ch.merged_into = l.id)) inbound_count,
           exists (select 1 from kmc.sales_conversations cv where cv.lead_id = l.id and cv.opted_out) conv_opted_out,
           (select count(*)::int from kmc.orders o where o.lead_id = l.id and o.status = 'confirmed') order_count
      from kmc.leads l left join kmc.companies co on co.id = l.company_id
     where l.merged_into is null and ($1::uuid is null or l.id = $1)
       and (not $2::boolean or l.updated_at > now() - interval '10 minutes' or coalesce(l.score_breakdown->>'rule_version', '') <> $3
            or coalesce((l.score_breakdown->>'scored_at')::timestamptz, 'epoch') < now() - interval '1 day')
     order by l.updated_at desc limit 1000`, [opts.onlyId ?? null, !!opts.recentOnly, LEAD_RULE_VERSION])).rows;
  let n = 0;
  for (const l of rows) {
    const s = scoreLead({ ...l, last_activity_at: l.last_act, last_customer_at: l.last_customer_reply_at, zalo_connected: l.zalo_state === "connected",
      orders: l.order_count, opted_out: l.conv_opted_out }, targets);
    const na = !l.next_action ? nextActionFor(l.stage, s.product_fit, !!l.contact_phone) : null;
    if (l.score_breakdown?.input_hash === s.input_hash && !na) {
      // Điểm không đổi: chỉ đóng dấu ngày chấm (1 lần/ngày) để vòng mỗi phút không chấm lại mãi.
      const at = l.score_breakdown?.scored_at ? new Date(l.score_breakdown.scored_at).getTime() : 0;
      if (Date.now() - at > 86_400_000) await c.query("update kmc.leads set score_breakdown = jsonb_set(score_breakdown, '{scored_at}', to_jsonb(now()::text)) where id = $1", [l.id]);
      continue;
    }
    await c.query(
      `update kmc.leads set lead_score = $2, score_breakdown = coalesce(score_breakdown, '{}'::jsonb) || $3::jsonb, product_fit = $4, last_activity_at = $5,
              next_action = coalesce(next_action, $6), next_action_at = coalesce(next_action_at, case when $6::text is null then null else now() + make_interval(hours => $7) end)
        where id = $1`,
      [l.id, s.score, JSON.stringify({ parts: s.parts, band: s.band, grade: s.grade, missing: s.missing, input_hash: s.input_hash, rule_version: LEAD_RULE_VERSION, scored_at: new Date().toISOString() }),
        s.product_fit, l.last_act, na?.action ?? null, na?.dueHours ?? 0]);
    n++;
  }
  return n;
}

/** Doanh nghiệp tiềm năng: sản phẩm phù hợp + hành động tiếp theo cho Sales (chỉ khi còn trống). */
export async function enrichCompanies(c: PoolClient): Promise<number> {
  const rows = (await c.query(`
    select co.*, exists (select 1 from kmc.leads l where l.company_id = co.id) has_lead,
           (select string_agg(e.fact, ' ') from kmc.company_evidence e where e.company_id = co.id) facts
      from kmc.companies co where co.status not in ('rejected','merged') and co.next_action is null
       and not exists (select 1 from kmc.leads l where l.company_id = co.id) limit 500`)).rows;   // trước đây chọn cả hồ sơ không có sản phẩm phù hợp → xử lý lại mãi (10 dòng/lượt)
  let n = 0;
  for (const co of rows) {
    const fit = productFit(co.category, `${co.legal_name} ${co.description ?? ""} ${co.facts ?? ""}`);
    const na = companyNextAction({ tier: co.tier, needs_verification: co.needs_verification, outreach_approved: co.outreach_approved, has_lead: co.has_lead }, fit);
    await c.query(`update kmc.companies set product_fit = $2, next_action = coalesce(next_action, $3),
                     next_action_at = coalesce(next_action_at, case when $3::text is null then null else now() + make_interval(hours => $4) end) where id = $1`,
      [co.id, fit, na?.action ?? null, na?.dueHours ?? 0]);
    n++;
  }
  return n;
}

/** Hàng đợi nhập doanh nghiệp tiềm năng (org_settings.prospect_import_queue): lô hồ sơ có URL nguồn do người/AI nghiên cứu
 *  nạp vào; engine nhập bằng đúng bộ chuẩn hóa – gộp trùng – chấm điểm của A07, mỗi lô 1 lần (theo id). */
export async function processImportQueue(c: PoolClient, orgId: string): Promise<number> {
  const q = (await c.query("select value from kmc.org_settings where key = 'prospect_import_queue' for update")).rows[0]?.value as
    { batches?: { id: string; source: string; rows: RawCompany[]; done_at?: string; stats?: unknown }[] } | undefined;
  const pending = (q?.batches ?? []).filter((b) => !b.done_at && Array.isArray(b.rows));
  if (!pending.length) return 0;
  let n = 0;
  for (const b of pending) {
    const st = await importCompanies(c, orgId, b.rows, `agent:A07 (${b.source})`);
    b.done_at = new Date().toISOString();
    b.stats = { received: st.received, created: st.created, merged_exact: st.merged_exact, sent_to_review: st.sent_to_review, rejected: st.rejected.length };
    b.rows = [];   // không giữ bản sao dữ liệu trong cài đặt sau khi đã nhập
    n += st.created + st.merged_exact;
  }
  await c.query("update kmc.org_settings set value = $1, updated_by = 'agent:A07', updated_at = now() where key = 'prospect_import_queue'", [JSON.stringify(q)]);
  return n;
}

// ---------------------------------------------------------------- 2. Bộ phát hiện sự kiện (SQL)

async function detect(c: PoolClient, goals: GoalStatus[], today: string): Promise<Detection[]> {
  const d: Detection[] = [];
  // V2.1 A09: lead thật mới (≤ 48h, chưa có phương án tư vấn) → lập phương án + nháp tin nhắn cho Sales. Lead thử không tính.
  for (const r of (await c.query(`select l.id, coalesce(l.contact_name, l.need, 'lead') label from kmc.leads l
                                    where l.created_at > now() - interval '48 hours' and l.stage in ('new','qualifying','qualified','assigned','rfq')
                                      and not l.is_test
                                      and not exists (select 1 from kmc.events e where e.kind = 'lead_consult' and e.subject_id = l.id)`)).rows)
    d.push({ kind: "lead_consult", key: `consult:${r.id}`, subject_type: "lead", subject_id: r.id, priority: 85, stateful: false, payload: { label: r.label } });
  // V2.1 A06: bài vừa đăng thật (≤ 7 ngày) chưa tái sử dụng cho mạng xã hội.
  for (const r of (await c.query(`select distinct on (p.content_item_id) p.content_item_id id, ci.title from kmc.publications p join kmc.content_items ci on ci.id = p.content_item_id
                                    where p.environment = 'production' and p.status = 'published' and p.published_at > now() - interval '7 days' and ci.channel = 'website'
                                      and not exists (select 1 from kmc.events e where e.kind = 'article_repurpose' and e.subject_id = p.content_item_id)`)).rows)
    d.push({ kind: "article_repurpose", key: `repurpose:${r.id}`, subject_type: "content_item", subject_id: r.id, priority: 50, stateful: false, payload: { title: r.title } });
  for (const r of (await c.query(`select id, coalesce(contact_name, need, 'lead') label, province, sla_due_at from kmc.leads
                                    where stage in ('new','qualifying') and sla_due_at < now()`)).rows)
    d.push({ kind: "lead_sla_overdue", key: `lead_sla:${r.id}`, subject_type: "lead", subject_id: r.id, priority: 90, stateful: true,
      payload: { label: r.label, province: r.province, due: r.sla_due_at } });

  for (const r of (await c.query(`select id, coalesce(contact_name, need, 'lead') label, next_action, next_action_at, lead_score from kmc.leads
                                    where stage not in ('won','lost','opted_out') and next_action_at < now() and not (stage in ('new','qualifying') and sla_due_at < now())`)).rows)
    d.push({ kind: "lead_action_due", key: `lead_action:${r.id}:${new Date(r.next_action_at).toISOString().slice(0, 13)}`, subject_type: "lead", subject_id: r.id,
      priority: 60 + Math.round((r.lead_score ?? 0) / 5), stateful: true, payload: { label: r.label, action: r.next_action, due: r.next_action_at } });

  for (const r of (await c.query(`select q.id, q.quote_ref, q.lead_id, q.sent_at from kmc.quotes q
                                    where q.status = 'sent' and q.sent_at < now() - interval '3 days'
                                      and not exists (select 1 from kmc.lead_events e where e.lead_id = q.lead_id and e.created_at > q.sent_at)`)).rows)
    d.push({ kind: "quote_followup", key: `quote_followup:${r.id}`, subject_type: "lead", subject_id: r.lead_id, priority: 85, stateful: true, payload: { quote_ref: r.quote_ref, sent_at: r.sent_at } });

  for (const r of (await c.query(`select s.id, s.lead_id, s.product_code, s.sent_at from kmc.samples s
                                    where s.status = 'sent' and s.sent_at < now() - interval '7 days' and s.result is null`)).rows)
    d.push({ kind: "sample_feedback", key: `sample_feedback:${r.id}`, subject_type: "lead", subject_id: r.lead_id, priority: 80, stateful: true, payload: { product: r.product_code, sent_at: r.sent_at } });

  const hot = (await c.query(`select count(*)::int n, string_agg(legal_name, '; ' order by fit_score desc) names from (
                                select co.legal_name, co.fit_score from kmc.companies co
                                 where co.tier = 'A' and not co.outreach_approved and not co.needs_verification and co.status not in ('rejected','merged')
                                   and not exists (select 1 from kmc.leads l where l.company_id = co.id) order by co.fit_score desc limit 10) x`)).rows[0];
  if (hot.n > 0) d.push({ kind: "prospects_to_approve", key: `prospects_to_approve:${today.slice(0, 4)}-w${isoWeek(today)}`, priority: 65, stateful: false, payload: { count: hot.n, names: hot.names } });

  // Chiến dịch đang chạy không đạt KPI (1 sự kiện/vấn đề/chiến dịch/tuần).
  const now = new Date(today + "T12:00:00+07:00");
  for (const f of await campaignFunnels(c, true)) {
    for (const i of diagnoseCampaign(f, now)) {
      d.push({ kind: "campaign_underperforming", key: `campaign:${f.campaign_id}:${i.reason}:${today.slice(0, 4)}-w${isoWeek(today)}`, subject_type: "campaign", subject_id: f.campaign_id,
        priority: i.reason === "spend_no_leads" ? 88 : i.reason === "spend_missing" ? 60 : 75, stateful: false, payload: { name: f.name, reason: i.reason, text: i.text } });
    }
  }

  for (const g of goals.filter((x) => x.behind)) {
    d.push({ kind: "goal_behind", key: `goal_behind:${g.id}:${today}`, subject_type: "goal", subject_id: g.id, priority: g.metric === "ai_cost_vnd" ? 95 : 70, stateful: false,
      payload: { metric: g.metric, period: g.period, target: g.target, actual: g.actual, expected: g.expected } });
  }
  return d;
}

function isoWeek(iso: string): number {
  const d = new Date(iso + "T00:00:00Z"); const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d.getTime() - first.getTime()) / 86_400_000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
}

// ---------------------------------------------------------------- 3. Lập việc / hành động cho từng sự kiện

interface ActCtx { orgId: string; cfg: EngineConfig; llmRunsToday: number; articlesThisWeek: number; paceOk: boolean; notes: string[]; failing: string[] }
type Act = { action: "notify" | "workflow" | "none"; result: Record<string, unknown>; task_root_id?: string | null; needs_ceo?: boolean; skipped_budget?: boolean };

async function act(c: PoolClient, e: Detection & { id: string }, x: ActCtx): Promise<Act> {
  const link = e.subject_type === "lead" && e.subject_id ? `/crm/leads/${e.subject_id}` : "/crm";
  const p = e.payload as Record<string, unknown>;
  switch (e.kind) {
    case "lead_consult":
    case "article_repurpose": {
      // Việc rẻ (model rẻ, < 3.000 đ) có trần riêng 6 lần/ngày, không ăn vào trần 2 quy trình AI/ngày của bài viết.
      const wf = e.kind === "lead_consult" ? "W17" : "W18";
      const today = Number((await c.query("select count(*) n from kmc.events where kind = $1 and action = 'workflow' and acted_at > now() - interval '24 hours'", [e.kind])).rows[0].n);
      if (today >= 6 || !x.paceOk) return { action: "none", result: { skipped: today >= 6 ? "đủ 6 lần/ngày" : "chi AI vượt nhịp" }, skipped_budget: !x.paceOk };
      const run = await createWorkflowRun(c, { orgId: x.orgId, workflowId: wf, params: e.kind === "lead_consult" ? { lead_id: e.subject_id } : { content_item_id: e.subject_id },
        createdBy: "agent:A01", runKey: `engine:${wf}:${e.subject_id}`, title: e.kind === "lead_consult" ? `Phương án tư vấn: ${p.label}` : `Nội dung đa kênh: ${p.title}` });
      return { action: "workflow", task_root_id: run.rootId, result: { workflow: wf, duplicate: run.duplicate } };
    }
    case "lead_sla_overdue":
      await notifyOwner(c, x.orgId, "sales", `Lead quá hạn phản hồi: ${p.label}`, `Lead ${p.label}${p.province ? ` (${p.province})` : ""} đã quá hạn liên hệ đầu tiên. Gọi ngay hoặc cập nhật trạng thái.`, link, e.key, "lead_unassigned");
      return { action: "notify", result: { to: "sales" } };
    case "lead_action_due":
      await notifyOwner(c, x.orgId, "sales", `Đến hạn: ${p.action}`, `Lead ${p.label}: ${p.action}. Làm xong thì cập nhật giai đoạn để hệ thống đặt bước tiếp theo.`, link, e.key);
      return { action: "notify", result: { to: "sales" } };
    case "quote_followup":
      await notifyOwner(c, x.orgId, "sales", `Theo dõi báo giá ${p.quote_ref}`, `Báo giá ${p.quote_ref} gửi hơn 3 ngày chưa có phản hồi. Gọi hỏi khách và ghi phản hồi vào lead.`, link, e.key);
      return { action: "notify", result: { to: "sales" } };
    case "sample_feedback":
      await notifyOwner(c, x.orgId, "sales", `Hỏi phản hồi mẫu ${p.product}`, `Mẫu ${p.product} gửi hơn 7 ngày chưa có phản hồi. Ghi kết quả (tốt / trung bình / không đạt) để hệ thống học.`, link, e.key);
      return { action: "notify", result: { to: "sales" } };
    case "prospects_to_approve":
      await notifyOwner(c, x.orgId, "sales", `${p.count} doanh nghiệp hạng A chờ duyệt liên hệ`, `Hạng A, đã xác minh, chưa liên hệ: ${p.names}. Duyệt ở CRM để Sales gọi giới thiệu.`, "/crm?tier=A", e.key);
      return { action: "notify", result: { to: "sales", count: p.count } };
    case "goal_behind":
      return goalAction(c, e, x);
    case "campaign_underperforming": {
      // Chẩn đoán + giao việc bằng code (W13, 0 đồng AI). Một lần chạy W13/chiến dịch/tuần dù có nhiều vấn đề.
      const run = await createWorkflowRun(c, { orgId: x.orgId, workflowId: "W13", params: { campaign_id: e.subject_id, reason: p.reason, source: "engine:campaign_underperforming" },
        createdBy: "agent:A01", runKey: `engine:W13:${e.subject_id}:${e.key.slice(e.key.lastIndexOf(":") + 1)}`, title: `Tối ưu chiến dịch: ${p.name}`, campaignId: e.subject_id });
      return { action: "workflow", task_root_id: run.rootId, result: { status: p.text, workflow: "W13", duplicate: run.duplicate } };
    }
    case "health_issue": {
      if (p.needs_ceo) await notifyOwner(c, x.orgId, "ceo", "Cảnh báo vận hành KMC", String(p.text), "/settings?tab=health", e.key, "ceo_decision");
      return { action: p.needs_ceo ? "notify" : "none", result: { text: p.text, fixed: p.fixed }, needs_ceo: Boolean(p.needs_ceo) };
    }
    default:
      return { action: "none", result: {} };
  }
}

async function goalAction(c: PoolClient, e: Detection & { id: string }, x: ActCtx): Promise<Act> {
  const p = e.payload as { metric: keyof typeof METRICS; period: string; target: number; actual: number; expected: number };
  const label = METRICS[p.metric];
  const status = `${label}: ${Math.round(p.actual).toLocaleString("vi-VN")} / ${Math.round(p.target).toLocaleString("vi-VN")} (lẽ ra ~${Math.round(p.expected).toLocaleString("vi-VN")} theo nhịp ${p.period === "week" ? "tuần" : "tháng"})`;
  const gate = (agents: string[]) => agents.filter((a) => x.failing.includes(a));
  const llmBlocked = !x.paceOk ? "chi AI đang vượt nhịp tháng" : x.llmRunsToday >= x.cfg.max_llm_workflows_per_day ? `đã đủ ${x.cfg.max_llm_workflows_per_day} việc dùng AI hôm nay` : null;

  if (p.metric === "articles_published") {
    if (x.articlesThisWeek >= x.cfg.max_articles_per_week) return { action: "none", result: { status, reason: "đã đủ số bài/tuần" } };
    if (llmBlocked) return { action: "none", result: { status, reason: llmBlocked }, skipped_budget: true };
    if (gate(["A03", "A10"]).length) return { action: "none", result: { status, reason: `chưa đạt kiểm tra năng lực: ${gate(["A03", "A10"]).join(", ")}` } };
    const sig = await loadSeoSignals(c);
    const pr = proposeSeoKeywords("", sig);
    const prop = pr.run;
    if (!prop) {
      await notifyOwner(c, x.orgId, "marketing", "Chưa có từ khóa viết được", `${status}. ${pr.notes.join(" ") || "Chưa có từ khóa mới từ Search Console."}`, "/knowledge", `${e.key}:nokw`);
      return { action: "notify", result: { status, reason: "không có từ khóa" } };
    }
    const run = await createWorkflowRun(c, { orgId: x.orgId, workflowId: "W03", params: { keyword: prop.keyword, audience: prop.audience, source: "engine:goal_behind" },
      createdBy: "agent:A01", runKey: `engine:W03:${prop.keyword}`, title: `Bài theo mục tiêu: ${prop.keyword}` });
    if (!run.duplicate) { x.llmRunsToday++; x.articlesThisWeek++; }
    return { action: "workflow", task_root_id: run.rootId, result: { status, workflow: "W03", keyword: prop.keyword, source: prop.source, duplicate: run.duplicate } };
  }

  if (p.metric === "companies_verified") {
    // V2.3: đếm theo xác minh thật → còn hồ sơ chờ xác minh thì chạy W21 trước (rẻ, 5 hồ sơ/lượt), hết hồ sơ mới đi tìm thêm.
    // Song song: còn hồ sơ chờ xác minh → mở W21 (rẻ, 5 hồ sơ/lượt, không tính vào trần việc AI lớn trong ngày).
    if (x.paceOk && (await pickVerifyCandidates(c, 1)).length) {
      const slot = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 13);
      const v = await createWorkflowRun(c, { orgId: x.orgId, workflowId: "W21", params: { source: "engine:goal_behind" }, createdBy: "agent:A01", runKey: `engine:W21:${slot}`, title: "Xác minh doanh nghiệp theo KPI" });
      x.notes.push(`Mở W21 xác minh doanh nghiệp${v.duplicate ? " (đã có)" : ""}`);
    }
    const urls = await unprocessedProspectUrls(c, x.cfg.max_prospect_urls_per_run);
    if (urls.length) {
      if (llmBlocked) return { action: "none", result: { status, reason: llmBlocked }, skipped_budget: true };
      if (gate(["A07"]).length) return { action: "none", result: { status, reason: "A07 chưa đạt kiểm tra năng lực" } };
      const run = await createWorkflowRun(c, { orgId: x.orgId, workflowId: "W02", params: { company_urls: urls, source_name: "engine:prospect_sources" },
        createdBy: "agent:A01", runKey: `engine:W02:${urls.join("|").slice(0, 400)}`, title: `Lập hồ sơ ${urls.length} doanh nghiệp từ nguồn công khai` });
      if (!run.duplicate) x.llmRunsToday++;
      return { action: "workflow", task_root_id: run.rootId, result: { status, workflow: "W02", urls: urls.length } };
    }
    await notifyOwner(c, x.orgId, "sales", "Cần nguồn doanh nghiệp tiềm năng", `${status}. Đã xử lý hết nguồn công khai. Tải CSV doanh nghiệp (tên, tỉnh, URL nguồn) ở CRM → Nhập, hoặc thêm URL danh bạ ở Cài đặt.`, "/crm?tab=import", `goal_src:${e.subject_id}:${e.key.slice(-10, -3)}`);
    return { action: "notify", result: { status, reason: "hết nguồn" } };
  }

  // V3 — KPI tuần: thiếu đại lý/nhà thầu → mở lượt tìm đúng nhóm (W15); thiếu cơ hội → quét thị trường (W19). Có trần lượt/ngày, dừng khi nhóm hết hồ sơ mới.
  if (p.metric === "dealers_sourced" || p.metric === "contractors_sourced" || p.metric === "opportunities") {
    const v3 = await v3Config(c);
    if (!v3.enabled) return { action: "none", result: { status, reason: "V3 chưa bật" } };
    if (!x.paceOk) return { action: "none", result: { status, reason: "chi AI đang vượt nhịp tháng" }, skipped_budget: true };
    // KPI đếm doanh nghiệp đã xác minh: còn từ 5 hồ sơ của nhóm chờ xác minh thì xác minh trước (rẻ hơn, gỡ đúng chỗ nghẽn); hết mới đi tìm thêm.
    const backlogSql = V3_VERIFY_BACKLOG_SQL[p.metric];
    const backlog = backlogSql ? Number((await c.query(backlogSql)).rows[0].n) : 0;
    if (backlog >= 5) {
      const done = Number((await c.query("select count(*) n from kmc.tasks where workflow_id = 'W21' and id = root_id and created_by = 'agent:A01' and created_at > now() - interval '24 hours'")).rows[0].n);
      if (done < v3.max_verify_per_day) {
        const slot = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 13);
        const v = await createWorkflowRun(c, { orgId: x.orgId, workflowId: "W21", params: { source: `engine:${p.metric}` }, createdBy: "agent:A01", runKey: `engine:W21:${slot}`, title: "Xác minh doanh nghiệp theo KPI" });
        return { action: "workflow", task_root_id: v.rootId, result: { status, workflow: "W21", backlog, duplicate: v.duplicate } };
      }
      if (backlog >= 30) return { action: "none", result: { status, reason: `còn ${backlog} hồ sơ chờ xác minh, đã đủ ${v3.max_verify_per_day} lượt xác minh hôm nay — chưa tìm thêm` } };
    }
    const wf = p.metric === "opportunities" ? "W19" : "W15", cap = wf === "W19" ? v3.max_scan_per_day : v3.max_discover_per_day;
    const today = Number((await c.query("select count(*) n from kmc.tasks where workflow_id = $1 and id = root_id and created_by = 'agent:A01' and created_at > now() - interval '24 hours'", [wf])).rows[0].n);
    if (today >= cap) return { action: "none", result: { status, reason: `đã đủ ${cap} lượt ${wf} hôm nay` } };
    let params: Record<string, unknown> = { source: `engine:${p.metric}` };
    if (wf === "W15") {
      // Hai chu kỳ không ra kết quả thì dừng (không tạo việc chỉ để bận): 3 lượt gần nhất của nhóm đều không có hồ sơ mới → nghỉ 3 ngày.
      const group = DISCOVER_CATEGORIES.filter((k) => (p.metric === "dealers_sourced" ? /^(npp|dai_ly)/ : /^nha_thau/).test(k));
      const last = (await c.query(`select coalesce((a.body->'import'->>'created')::int, 0) n from kmc.tasks t join kmc.artifacts a on a.task_id = t.id and a.kind = 'prospect_discovery'
                                     where t.workflow_id = 'W15' and t.input_json->>'category' = any($1) and t.created_at > now() - interval '3 days' order by t.created_at desc limit 3`, [group])).rows;
      if (last.length >= 3 && last.every((r) => r.n === 0)) return { action: "none", result: { status, reason: "3 lượt gần nhất không có hồ sơ mới — nghỉ 3 ngày, đổi cách tìm" } };
      const tgt = await pickTarget(c, ictDate(), group);
      params = { ...params, province: tgt.province, category: tgt.category };
    }
    const run = await createWorkflowRun(c, { orgId: x.orgId, workflowId: wf, params, createdBy: "agent:A01", runKey: `engine:${wf}:${p.metric}:${ictDate()}:${today}`, title: wf === "W15" ? `Tìm khách theo KPI tuần` : "Quét thị trường theo KPI tuần" });
    return { action: "workflow", task_root_id: run.rootId, result: { status, workflow: wf, ...params, duplicate: run.duplicate } };
  }
  if (p.metric === "market_reports") return { action: "none", result: { status, reason: "Báo cáo tuần do n8n N06 lập (0 đ)" } };

  if (p.metric === "ai_cost_vnd") return { action: "none", result: { status, reason: "A01 xử lý trong a01Economics (tắt bước AI tùy chọn)" } };

  // Chỉ số bán hàng chậm: A01 chẩn đoán nguyên nhân từ phễu (code), giao đúng người; chỉ báo CEO khi cần quyền CEO. Không tự liên hệ khách.
  const d = await diagnoseGoal(c, { metric: p.metric, target: p.target, actual: p.actual, expected: p.expected });
  const role = d.needs_ceo ? "ceo" : d.role === "ceo" ? "ceo" : d.role;
  await notifyOwner(c, x.orgId, role, `Chậm nhịp: ${label}`, `${status}\nNguyên nhân: ${d.cause}\nViệc: ${d.action} (${d.agent})`, "/dashboard", e.key, d.needs_ceo ? "ceo_decision" : undefined);
  return { action: "notify", result: { status, to: role, cause: d.cause, fix: d.action, agent: d.agent }, needs_ceo: d.needs_ceo };
}

/** URL danh bạ/doanh nghiệp công khai (org_settings.prospect_sources) chưa có trong company_evidence. */
export async function unprocessedProspectUrls(c: PoolClient, limit: number): Promise<string[]> {
  const v = (await c.query("select value from kmc.org_settings where key = 'prospect_sources'")).rows[0]?.value;
  const urls: string[] = (Array.isArray(v?.urls) ? v.urls : []).map((u: unknown) => (typeof u === "string" ? u : (u as { url?: string })?.url)).filter((u: unknown): u is string => typeof u === "string" && /^https?:\/\//.test(u));
  if (!urls.length) return [];
  const done = new Set((await c.query(`select distinct source_url from kmc.company_evidence where source_url = any($1)
                                        union select distinct jsonb_array_elements_text(input_json->'company_urls') from kmc.tasks where workflow_id = 'W02' and step_key = 'prospect' and status in ('queued','running','succeeded','needs_review')`, [urls])).rows.map((r) => r.source_url as string));
  return urls.filter((u) => !done.has(u)).slice(0, limit);
}

// ---------------------------------------------------------------- 4. Vòng chạy

export async function runEngine(orgId: string, opts: { force?: boolean; now?: Date } = {}): Promise<EngineResult> {
  const now = opts.now ?? new Date();
  const ctx = { orgId, actor: "agent:A01", role: "kmc_worker" as const };
  return withOrg(ctx, async (c) => {
    const empty: EngineResult = { ran: false, detected: 0, new_events: 0, actions_code: 0, actions_notify: 0, workflows_created: 0, resolved: 0, skipped_budget: 0, notes: [] };
    const cfg = await loadConfig(c);
    if (!cfg.enabled) return { ...empty, reason: "tắt (autonomy_engine.enabled = false)" };
    if (!opts.force) {
      const last = (await c.query("select started_at from kmc.engine_runs order by started_at desc limit 1")).rows[0];
      if (last && now.getTime() - new Date(last.started_at).getTime() < cfg.interval_min * 60_000) return { ...empty, reason: "chưa đến lượt" };
    }
    // Khóa theo org: hai tick song song không chạy engine cùng lúc.
    const lock = await c.query("select pg_try_advisory_xact_lock(hashtext('kmc_engine:' || $1)) ok", [orgId]);
    if (!lock.rows[0].ok) return { ...empty, reason: "đang chạy ở tiến trình khác" };
    const llmBefore = Number((await c.query("select count(*) n from kmc.llm_calls")).rows[0].n);
    const runId = (await c.query("insert into kmc.engine_runs (org_id, started_at) values ($1, $2) returning id", [orgId, now])).rows[0].id as string;
    const res: EngineResult = { ...empty, ran: true, run_id: runId };

    // Kiểm tra năng lực (0 đồng): 1 lần/tuần hoặc khi đổi phiên bản bộ đề.
    const lastEval = (await c.query("select max(run_at) t, bool_or(suite_version = $1) cur from kmc.agent_evals where kind = 'rule' and run_at > now() - interval '7 days'", [SUITE_VERSION])).rows[0];
    if (!lastEval.t || !lastEval.cur) { const ev = await runAllEvals(c, orgId); res.notes.push(`Kiểm tra năng lực: ${ev.map((r) => `${r.agent_id} ${r.score}`).join(", ")}`); }
    res.actions_code += await processImportQueue(c, orgId);
    res.actions_code += await rescoreLeads(c);
    res.actions_code += await enrichCompanies(c);
    res.actions_code += await collectLessons(c, orgId);
    // V4.2 (cờ v42.lesson_pipeline, mặc định tắt): gom lỗi gọi AI lặp lại thành việc sửa code cho A10; bỏ bài học từ lead thử nghiệm. 0 đ, không gọi AI.
    if ((await v42Flags(c)).lesson_pipeline) {
      const fl = await collectFailureLessons(c, orgId);
      const rj = await rejectTestLeadLessons(c);
      const ex = await collectRecentExamLessons(c, orgId);
      if (fl || rj || ex) res.notes.push(`V4.2: ${fl} cụm lỗi gọi AI lặp lại cần sửa code; loại ${rj} bài học từ lead thử nghiệm; ${ex} nhóm lỗi bài thi A01 (chờ duyệt)`);
    }
    // 14/12/2026: bài học từ số liệu từng bài đăng (web + Facebook); áp dụng qua promoteLessons như bài học khác.
    const perf = await analyzePerformance(c, orgId);
    res.actions_code += perf.candidates;
    if (perf.retired) res.notes.push(`Thu hồi ${perf.retired} bài học từ số liệu bài đăng`);
    const promoted = await promoteLessons(c, orgId);
    if (promoted) res.notes.push(`Áp dụng ${promoted} bài học mới`);
    res.actions_code += promoted;
    const eff = await measureLessonEffects(c, orgId);
    if (eff.retired) res.notes.push(`Thu hồi ${eff.retired} bài học không hiệu quả trên bài thật`);

    const goals = await Promise.all((await ensureGoals(c, orgId, now)).map((g) => goalStatus(c, g, now)));
    const today = new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
    const found = await detect(c, goals, today);
    // Giám sát sức khỏe + tự phục hồi (code). Việc tự sửa được tính vào actions_code; không sửa được → sự kiện cần CEO.
    for (const h of await checkHealth(c, now)) {
      res.actions_code += h.fixed;
      found.push({ kind: "health_issue", key: h.key, priority: h.needs_ceo ? 92 : 40, stateful: false, payload: { check: h.check, text: h.text, fixed: h.fixed, needs_ceo: h.needs_ceo } });
    }
    // Kế hoạch tuần (lượt đầu tiên của tuần), không gọi AI.
    const planned = await ensureWeeklyPlan(c, orgId, goals, now, (role, t, body, link, key) => notifyOwner(c, orgId, role, t, body, link, key, "weekly_plan"));
    if (planned) { res.actions_code += 1; res.notes.push(`Lập kế hoạch tuần: ${planned} việc`); }
    // V2.3: chiến lược 90 ngày (khung bằng code; văn bản do W22 viết 1 lần/kỳ), kế hoạch tháng, kế hoạch ngày + chẩn đoán KPI.
    const todayIct = ictDate(now);
    const qp = await ensureQuarterPlan(c, orgId, todayIct);
    if (qp.created) { res.actions_code += 1; res.notes.push(`Lập khung chiến lược 90 ngày từ ${qp.start}`); }
    if (qp.needsNarrative && (await c.query("select 1 from kmc.org_settings where key = 'pilot_30d'")).rowCount) {
      const run = await createWorkflowRun(c, { orgId, workflowId: "W22", params: { quarter_start: qp.start }, createdBy: "agent:A01", runKey: `engine:W22:${qp.start}`, title: `Chiến lược 90 ngày từ ${qp.start}` });
      if (!run.duplicate) { res.workflows_created++; res.notes.push("Giao W22 viết chiến lược 90 ngày"); }
    }
    const mp = await ensureMonthPlan(c, orgId, todayIct, goals);
    if (mp) { res.actions_code += 1; res.notes.push(`Lập kế hoạch tháng: ${mp} việc`); }
    const dp = await ensureDayPlan(c, orgId, now, goals);
    if (dp.items) { res.actions_code += 1; res.notes.push(`Kế hoạch ngày: ${dp.items} việc${dp.diagnoses.length ? `; chẩn đoán ${dp.diagnoses.length} KPI chậm` : ""}`); }
    res.detected = found.length;

    const b = (await c.query("select limit_amount::float lim, (spent + reserved)::float used from kmc.budgets where scope = 'ai:month' and period_start = kmc.budget_period('ai:month') and approved_by is not null")).rows[0];
    const pace = b ? aiPace(Number(b.used), Number(b.lim), now) : null;
    const x: ActCtx = {
      orgId, cfg, notes: res.notes, paceOk: pace === null || pace <= 1.0, failing: await failingAgents(c),
      llmRunsToday: Number((await c.query("select count(*) n from kmc.events where action = 'workflow' and kind not in ('campaign_underperforming','lead_consult','article_repurpose') and acted_at > now() - interval '24 hours'")).rows[0].n),
      articlesThisWeek: Number((await c.query("select count(*) n from kmc.tasks where workflow_id = 'W03' and step_key = 'brief' and created_at > date_trunc('week', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh' and status <> 'cancelled'")).rows[0].n),
    };

    // Sự kiện mới (chống trùng bằng dedupe_key), ưu tiên cao làm trước.
    for (const e of found.sort((a, b2) => b2.priority - a.priority)) {
      const ins = await c.query(
        `insert into kmc.events (org_id, kind, dedupe_key, subject_type, subject_id, priority, payload) values ($1,$2,$3,$4,$5,$6,$7)
         on conflict (org_id, dedupe_key) do nothing returning id`,
        [orgId, e.kind, e.key, e.subject_type ?? null, e.subject_id ?? null, e.priority, JSON.stringify(e.payload)]);
      if (!ins.rowCount) continue;
      res.new_events++;
      const id = ins.rows[0].id as string;
      const a = await act(c, { ...e, id }, x);
      if (a.action === "notify") res.actions_notify++;
      if (a.action === "workflow" && !a.result.duplicate) res.workflows_created++;
      if (a.skipped_budget) res.skipped_budget++;
      await c.query(`update kmc.events set status = $2, action = $3, result = $4, task_root_id = $5, needs_ceo = $6, acted_at = now(),
                       resolved_at = case when $2 = 'done' then now() end where id = $1`,
        [id, e.stateful ? "acted" : "done", a.action, JSON.stringify(a.result), a.task_root_id ?? null, a.needs_ceo ?? false]);
      if (a.action === "workflow") {
        await c.query("insert into kmc.a01_decisions (org_id, root_id, agent_id, level, action, reason, detail) values ($1,$2,'A01','a01','launch',$3,$4)",
          [orgId, a.task_root_id, `Engine: ${String(a.result.status ?? e.kind)} → tự mở ${a.result.workflow}`, JSON.stringify({ event: e.key, ...a.result })]);
      }
    }

    // Sự kiện có trạng thái (lead quá hạn, báo giá chờ…) mà điều kiện đã hết → đóng.
    const live = found.filter((f) => f.stateful).map((f) => f.key);
    res.resolved = (await c.query(`update kmc.events set status = 'done', resolved_at = now()
                                    where status in ('open','acted') and kind = any($1) and not (dedupe_key = any($2))`,
      [["lead_sla_overdue", "lead_action_due", "quote_followup", "sample_feedback"], live])).rowCount ?? 0;

    const llmAfter = Number((await c.query("select count(*) n from kmc.llm_calls")).rows[0].n);
    await c.query(`update kmc.engine_runs set finished_at = clock_timestamp(), detected = $2, new_events = $3, actions_code = $4, actions_notify = $5,
                     workflows_created = $6, resolved = $7, skipped_budget = $8, llm_calls = $9, detail = $10 where id = $1`,
      [runId, res.detected, res.new_events, res.actions_code, res.actions_notify, res.workflows_created, res.resolved, res.skipped_budget, llmAfter - llmBefore,
        JSON.stringify({ goals: goals.map((g) => ({ metric: g.metric, period: g.period, target: g.target, actual: g.actual, behind: g.behind })), pace, notes: res.notes })]);
    return res;
  });
}

export type { ProductLine };
