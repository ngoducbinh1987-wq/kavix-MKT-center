import { costBenefit } from "./economics";
import type { PoolClient } from "pg";
import { ictDate } from "@/lib/util";

/** KPI snapshot for W09. Every number carries its source; unmeasured values are null (shown "N/A"), never 0. */
export interface Kpi {
  key: string;
  label: string;
  value: number | null;
  unit: "count" | "vnd";
  source: string;
  note?: string;
}
export interface ReportItem {
  text: string;
  owner: string;
  due: string;
  link: string;
}
export interface KpiSnapshot {
  data_as_of: string;
  period: { from: string; to: string; label: string };
  kpis: Kpi[];
  sources: { provider: string; mode: string; health: string; last_sync_at: string | null; note: string }[];
  pending_approvals: { id: string; summary: string; action_type: string; created_at: string }[];
  overdue_tasks: { id: string; title: string; agent_id: string; due_at: string; status: string }[];
  opportunities: ReportItem[];
  risks: ReportItem[];
  suggestions: ReportItem[];
}

const PROVIDER_LABEL: Record<string, string> = {
  crm_internal: "CRM nội bộ", website_form: "Form website (webhook)", wordpress: "WordPress kavix.vn", gsc: "Google Search Console",
  ga4: "GA4", anthropic: "AI API (Anthropic)", openai: "AI API (OpenAI)", email_internal: "Email nội bộ", google_ads: "Google Ads", meta_ads: "Meta Ads",
  orders: "Đơn hàng / doanh thu", facebook: "Facebook Page", zalo: "Zalo OA",
};

export async function buildKpiSnapshot(c: PoolClient, now = new Date()): Promise<KpiSnapshot> {
  const today = ictDate(now);
  const monthStart = today.slice(0, 8) + "01";
  const integ = (await c.query("select provider, mode, health, last_sync_at, last_error from kmc.integrations order by provider")).rows;
  const ig = (p: string) => integ.find((x) => x.provider === p);
  const live = (p: string) => !!ig(p) && ig(p).mode !== "disabled" && ig(p).health === "ok";

  const q1 = async (sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows[0];
  const monthWhere = "created_at >= ($1::date at time zone 'Asia/Ho_Chi_Minh')";

  const qualified = await q1(`select count(distinct lead_id)::int n from kmc.lead_events where to_stage in ('qualified','quoted','won') and actor like 'user:%' and ${monthWhere}`, [monthStart]);
  const rfq = await q1(`select count(distinct lead_id)::int n from kmc.lead_events where event_type = 'rfq' and ${monthWhere}`, [monthStart]);
  const ordersAny = await q1("select count(*)::int n from kmc.orders where status = 'confirmed'");
  const newDealers = await q1(`select count(distinct company_id)::int n from kmc.orders where status = 'confirmed' and is_first_order and confirmed_at >= ($1::date at time zone 'Asia/Ho_Chi_Minh')`, [monthStart]);
  const revenue = await q1(`select sum(actual_revenue) s from kmc.orders where status = 'confirmed' and confirmed_at >= ($1::date at time zone 'Asia/Ho_Chi_Minh')`, [monthStart]);
  const ai = await q1(`select coalesce(sum(actual),0)::numeric s, count(*)::int n from kmc.cost_reservations where status = 'settled' and created_at >= ($1::date at time zone 'Asia/Ho_Chi_Minh')`, [monthStart]);
  const ads = await q1(`select sum(value) s, count(*)::int n from kmc.metrics_daily where metric_name = 'ad_spend_vnd' and date >= $1::date`, [monthStart]);
  const crmLive = live("crm_internal");
  // Orders come from Sales confirming them in the CRM. The source can be connected (health ok) before the first order exists;
  // revenue stays N/A until then so the report never shows a 0 that only means "nobody has entered anything yet".
  const ordersLive = ordersAny.n > 0;
  // Ads are "known" once spend rows exist, or once both ad accounts are connected and syncing (no rows = nothing ran = 0 đ).
  const adsKnown = (ads.n ?? 0) > 0 || (live("google_ads") && live("meta_ads"));

  const kpis: Kpi[] = [
    { key: "qualified_leads", label: "Lead đủ điều kiện (tháng)", value: crmLive ? qualified.n : null, unit: "count", source: "CRM nội bộ — Sales xác nhận", note: crmLive ? undefined : "CRM chưa được Sales đưa vào sử dụng" },
    { key: "rfq", label: "Yêu cầu báo giá (tháng)", value: crmLive ? rfq.n : null, unit: "count", source: "lead_events (form RFQ + Sales nhập)", note: live("website_form") ? undefined : "Form website chưa nối webhook — chỉ tính RFQ nhập tay" },
    { key: "new_dealers_with_order", label: "Đại lý mới có đơn (tháng)", value: ordersLive ? newDealers.n : null, unit: "count", source: "orders do Sales/kế toán xác nhận", note: ordersLive ? undefined : "Chưa có dữ liệu đơn hàng xác nhận" },
    { key: "confirmed_revenue", label: "Doanh thu xác nhận (tháng)", value: ordersLive ? Number(revenue.s ?? 0) : null, unit: "vnd", source: "orders do Sales/kế toán xác nhận", note: ordersLive ? undefined : "Chưa có dữ liệu đơn hàng xác nhận" },
    {
      key: "total_cost", label: "Tổng chi phí marketing (tháng)",
      value: adsKnown ? Number(ai.s) + Number(ads.s ?? 0) : null, unit: "vnd",
      source: "Sổ chi phí AI (token API × bảng giá) + metrics_daily (ads)",
      note: adsKnown ? undefined : `Chi phí AI đã ghi nhận: ${Math.round(Number(ai.s)).toLocaleString("vi-VN")} đ (${ai.n} lượt gọi thật). Ads: chưa kết nối — tổng = N/A`,
    },
  ];

  const sources = ["crm_internal", "website_form", "wordpress", "gsc", "ga4", "anthropic", "email_internal", "orders", "google_ads", "meta_ads"].map((p) => {
    const r = ig(p);
    return {
      provider: PROVIDER_LABEL[p] ?? p,
      mode: r?.mode ?? "disabled",
      health: r?.health ?? "not_configured",
      last_sync_at: r?.last_sync_at ? new Date(r.last_sync_at).toISOString() : null,
      note: r?.last_error ?? (r && r.mode !== "disabled" ? "" : "Chưa kết nối"),
    };
  });

  const pending = (await c.query("select id, summary, action_type, created_at from kmc.approvals where status = 'pending' and expires_at > now() order by created_at limit 20")).rows;
  const overdue = (await c.query("select id, title, agent_id, due_at, status from kmc.tasks where status in ('queued','running','needs_review','blocked') and due_at < now() order by due_at limit 20")).rows;

  const opportunities: ReportItem[] = [];
  const risks: ReportItem[] = [];
  const suggestions: ReportItem[] = [];
  const tomorrow = ictDate(new Date(now.getTime() + 86400_000));

  const aUnowned = await q1("select count(*)::int n from kmc.companies where tier = 'A' and owner_user_id is null and status not in ('merged','rejected')");
  if (aUnowned.n) opportunities.push({ text: `${aUnowned.n} doanh nghiệp hạng A chưa có Sales phụ trách`, owner: "Trưởng Sales", due: tomorrow, link: "/crm?tier=A&owner=none" });
  const newLeads = await q1("select count(*)::int n from kmc.leads where stage in ('new','assigned') and created_at > now() - interval '7 days'");
  if (newLeads.n) opportunities.push({ text: `${newLeads.n} lead mới trong 7 ngày chờ Sales xác minh`, owner: "Sales", due: tomorrow, link: "/crm/leads" });
  const qaPass = await q1("select count(*)::int n from kmc.content_items where status = 'qa_pass'");
  if (qaPass.n) opportunities.push({ text: `${qaPass.n} bài đã QA pass, có thể gửi duyệt`, owner: "Marketing", due: tomorrow, link: "/content" });

  if (overdue.length) risks.push({ text: `${overdue.length} nhiệm vụ quá hạn`, owner: "A01/Admin", due: today, link: "/tasks?filter=overdue" });
  // A01 tự xử lý vướng mắc trong 24 giờ qua — CEO chỉ xem, không phải duyệt.
  const a01 = await q1(`select count(*)::int n, count(*) filter (where action = 'retry')::int retry, count(*) filter (where action = 'launch')::int launch,
      count(*) filter (where action in ('assign','accept','handoff'))::int handed from kmc.a01_decisions where created_at > now() - interval '24 hours' and level <> 'ceo'`);
  // Hiệu quả chi phí 30 ngày theo kênh (AI + quảng cáo) — A01 dùng để dồn nguồn lực vào kênh ra kết quả.
  const cb = await costBenefit(c, 30);
  const fmt = (x: number | null) => (x === null ? "N/A" : `${Math.round(x).toLocaleString("vi-VN")} đ`);
  for (const ch of cb.channels.filter((x) => x.cost_vnd > 0 || x.leads > 0).slice(0, 4)) {
    suggestions.push({ text: `${ch.label}: chi ${fmt(ch.cost_vnd)} (AI ${fmt(ch.ai_vnd)}, quảng cáo ${fmt(ch.ads_vnd)}) → ${ch.leads} lead, ${ch.qualified} đủ điều kiện; ${fmt(ch.cost_per_qualified)}/lead đủ điều kiện`, owner: "A01", due: tomorrow, link: "/analytics/cost" });
  }
  const econ = (await c.query("select reason from kmc.a01_decisions where action in ('cost_cut','cost_restore') and created_at > now() - interval '24 hours' order by created_at desc limit 2")).rows;
  for (const e of econ) suggestions.push({ text: e.reason, owner: "A01", due: today, link: "/analytics/cost" });
  // Vai trò tạm kiêm (org_settings.acting_roles, ví dụ {"marketing":"ceo"}) có người nhận thật → không phải rủi ro
  // (notifyRole/notifyOwner đã gửi cho người kiêm). Báo sai 15/12/2026: CEO kiêm admin/marketing/technical vẫn bị nhắc tạo tài khoản.
  const noOwner = await q1(`select count(distinct d.owner_role)::int n, string_agg(distinct d.owner_role, ', ') roles from kmc.a01_decisions d
      left join kmc.org_settings s on s.org_id = d.org_id and s.key = 'acting_roles'
      where d.created_at > now() - interval '7 days' and d.action in ('assign','handoff','accept') and d.owner_role is not null
        and not exists (select 1 from kmc.users u where u.status = 'active' and u.role = coalesce(s.value->>d.owner_role, d.owner_role))`);
  if (noOwner.n) risks.push({ text: `A01 giao việc cho vai trò chưa có tài khoản: ${noOwner.roles} — tạo tài khoản để việc không bị dừng`, owner: "CEO", due: tomorrow, link: "/settings/users" });
  if (a01.n) suggestions.push({ text: `A01 đã tự xử lý ${a01.n} vướng mắc trong 24 giờ: chạy lại ${a01.retry}, chạy phương án ${a01.launch}, giao người phụ trách ${a01.handed}`, owner: "A01", due: today, link: "/settings/agents#a01" });
  const slaBreach = await q1("select count(*)::int n from kmc.leads where stage in ('new','assigned') and sla_due_at < now()");
  if (slaBreach.n) risks.push({ text: `${slaBreach.n} lead quá SLA liên hệ đầu tiên`, owner: "Trưởng Sales", due: today, link: "/crm/leads?sla=breach" });
  const unknownCost = await q1("select count(*)::int n from kmc.cost_reservations where status = 'unknown'");
  if (unknownCost.n) risks.unshift({ text: `${unknownCost.n} lượt gọi AI chưa rõ chi phí — đang chặn chi tiêu AI`, owner: "Admin", due: today, link: "/settings#budget" });
  const dlq = await q1("select count(*)::int n from kmc.dead_letters where replayed_at is null");
  if (dlq.n) risks.push({ text: `${dlq.n} lỗi trong hàng đợi chết (DLQ) chờ xử lý`, owner: "Admin", due: today, link: "/settings#dlq" });
  const budgetHigh = (await c.query("select scope, spent, reserved, limit_amount from kmc.budgets where limit_amount > 0 and (spent + reserved) >= 0.8 * limit_amount and period_start = kmc.budget_period(scope)")).rows;
  for (const b of budgetHigh) risks.push({ text: `Ngân sách ${b.scope} đã dùng ${Math.round((100 * (Number(b.spent) + Number(b.reserved))) / Number(b.limit_amount))}%`, owner: "CEO", due: today, link: "/settings#budget" });
  const missing = sources.filter((s) => s.health !== "ok").map((s) => s.provider);
  if (missing.length) risks.push({ text: `Nguồn chưa đồng bộ: ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? "…" : ""}`, owner: "Admin/Marketing", due: tomorrow, link: "/settings#integrations" });

  if (pending.length) suggestions.push({ text: `Xử lý ${pending.length} yêu cầu duyệt`, owner: "CEO/Marketing/Kỹ thuật", due: today, link: "/approvals" });
  const pendingClaims = await q1("select count(*)::int n from kmc.claims where status = 'pending'");
  if (pendingClaims.n) suggestions.push({ text: `Kỹ thuật duyệt ${pendingClaims.n} claim đang chờ (cần để viết nội dung PH60/F120)`, owner: "Kỹ thuật/QC", due: tomorrow, link: "/knowledge" });
  const approvedClaims = await q1("select count(*)::int n from kmc.claims where status = 'approved'");
  if (!approvedClaims.n) suggestions.push({ text: "Chưa có claim kỹ thuật nào được duyệt — Agent nội dung sẽ chặn bài nêu tiêu chuẩn/chứng nhận", owner: "Kỹ thuật/QC", due: tomorrow, link: "/knowledge" });

  return {
    data_as_of: now.toISOString(),
    period: { from: monthStart, to: today, label: `Tháng ${today.slice(5, 7)}/${today.slice(0, 4)} (đến ${today.slice(8, 10)}/${today.slice(5, 7)})` },
    kpis, sources,
    pending_approvals: pending.map((p) => ({ ...p, created_at: new Date(p.created_at).toISOString() })),
    overdue_tasks: overdue.map((t) => ({ ...t, due_at: new Date(t.due_at).toISOString() })),
    opportunities: opportunities.slice(0, 3), risks: risks.slice(0, 3), suggestions: suggestions.slice(0, 5),
  };
}
