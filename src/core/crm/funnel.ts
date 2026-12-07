/* KMC V2 — Chuỗi doanh thu: Campaign → Lead → Qualified → RFQ → Opportunity → Order → Revenue.
   Số liệu lấy từ view kmc.v_campaign_funnel (migration 0020). Chưa đo = null (hiển thị N/A), không bao giờ thay bằng 0.
   Định nghĩa:
   - Qualified  : stage ∈ qualified, assigned, rfq, quoted, sample, negotiating, won
   - RFQ        : stage ∈ rfq, quoted, sample, negotiating, won, hoặc đã có báo giá
   - Opportunity: stage ∈ quoted, sample, negotiating, won, hoặc đã có báo giá
   - CPL = chi phí / lead; CAC = chi phí / khách có đơn xác nhận; ROAS = doanh thu đơn xác nhận / chi phí */
import type { PoolClient } from "pg";

export interface CampaignFunnel {
  campaign_id: string; name: string; channel: string | null; status: string; start_date: string | null; end_date: string | null;
  budget_vnd: number; target_leads: number | null; target_cpl_vnd: number | null; target_revenue_vnd: number | null;
  spend_vnd: number | null; spend_synced_at: string | null; spend_sources: string | null;
  leads: number; qualified: number; rfq: number; opportunities: number; orders: number; revenue_vnd: number | null; customers: number; dealers_with_orders: number;
  cpl_vnd: number | null; cac_vnd: number | null; roas: number | null;
  lead_to_qualified: number | null; qualified_to_rfq: number | null; rfq_to_order: number | null;
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function campaignFunnels(c: PoolClient, activeOnly = false): Promise<CampaignFunnel[]> {
  const rows = (await c.query(`select * from kmc.v_campaign_funnel where (not $1 or status = 'active') order by status = 'active' desc, start_date desc nulls last, name`, [activeOnly])).rows;
  return rows.map((r) => ({
    ...r,
    start_date: r.start_date ? new Date(r.start_date).toISOString().slice(0, 10) : null,
    end_date: r.end_date ? new Date(r.end_date).toISOString().slice(0, 10) : null,
    budget_vnd: Number(r.budget_vnd ?? 0), target_leads: num(r.target_leads), target_cpl_vnd: num(r.target_cpl_vnd), target_revenue_vnd: num(r.target_revenue_vnd),
    spend_vnd: num(r.spend_vnd), leads: Number(r.leads), qualified: Number(r.qualified), rfq: Number(r.rfq), opportunities: Number(r.opportunities),
    orders: Number(r.orders), revenue_vnd: num(r.revenue_vnd), customers: Number(r.customers), dealers_with_orders: Number(r.dealers_with_orders),
    cpl_vnd: num(r.cpl_vnd), cac_vnd: num(r.cac_vnd), roas: num(r.roas),
    lead_to_qualified: num(r.lead_to_qualified), qualified_to_rfq: num(r.qualified_to_rfq), rfq_to_order: num(r.rfq_to_order),
  })) as CampaignFunnel[];
}

/** Tổng toàn bộ marketing (mọi chiến dịch + lead không gắn chiến dịch). */
export async function marketingTotals(c: PoolClient): Promise<{ leads: number; qualified: number; rfq: number; opportunities: number; orders: number; revenue_vnd: number | null; spend_vnd: number | null; dealers_with_orders: number; unattributed_leads: number }> {
  const r = (await c.query(`
    select (select count(*) from kmc.leads where stage <> 'opted_out')::int leads,
           (select count(*) from kmc.leads where stage in ('qualified','assigned','rfq','quoted','sample','negotiating','won'))::int qualified,
           (select count(*) from kmc.leads l where l.stage in ('rfq','quoted','sample','negotiating','won') or exists (select 1 from kmc.quotes q where q.lead_id = l.id))::int rfq,
           (select count(*) from kmc.leads l where l.stage in ('quoted','sample','negotiating','won') or exists (select 1 from kmc.quotes q where q.lead_id = l.id))::int opportunities,
           (select count(*) from kmc.orders where status = 'confirmed')::int orders,
           (select sum(actual_revenue) from kmc.orders where status = 'confirmed') revenue_vnd,
           (select sum(value) from kmc.metrics_daily where metric_name in ('ad_spend_vnd','spend') and value is not null) spend_vnd,
           (select count(distinct o.company_id) from kmc.orders o join kmc.companies co on co.id = o.company_id
             where o.status = 'confirmed' and co.category in ('dai_ly_vat_tu_dien','dai_ly_pccc','npp_tinh'))::int dealers_with_orders,
           (select count(*) from kmc.leads where campaign_id is null and stage <> 'opted_out')::int unattributed_leads`)).rows[0];
  return { ...r, revenue_vnd: num(r.revenue_vnd), spend_vnd: num(r.spend_vnd) };
}

// ------------------------------------------------------------------ Phát hiện chiến dịch không đạt KPI + chẩn đoán (rule, không AI)

export const CAMPAIGN_RULE_VERSION = "camp-v1-2026-12-07";

export interface CampaignIssue { reason: "spend_no_leads" | "cpl_high" | "leads_behind" | "spend_missing" | "low_lead_quality" | "low_rfq" | "low_close"; text: string }
export interface CampaignAction { owner_role: "marketing" | "sales" | "ceo"; agent: string; action: string; needs_ceo: boolean; approval?: "ads_change" | "price_commit" }

/** Tỉ lệ thời gian chiến dịch đã chạy (0..1). Không có ngày bắt đầu → null. */
export function elapsed(f: Pick<CampaignFunnel, "start_date" | "end_date">, now: Date): number | null {
  if (!f.start_date) return null;
  const s = new Date(f.start_date + "T00:00:00+07:00").getTime();
  const e = f.end_date ? new Date(f.end_date + "T23:59:59+07:00").getTime() : s + 30 * 86_400_000;
  if (now.getTime() <= s) return 0;
  return Math.min(1, (now.getTime() - s) / Math.max(1, e - s));
}

export function diagnoseCampaign(f: CampaignFunnel, now: Date): CampaignIssue[] {
  const out: CampaignIssue[] = [];
  const el = elapsed(f, now);
  const paid = f.budget_vnd > 0;
  const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")} đ`;
  if (paid && f.spend_vnd === null && (el ?? 0) >= 0.1)
    out.push({ reason: "spend_missing", text: "Chiến dịch có ngân sách nhưng chưa có số chi tiêu → không tính được CPL/ROAS" });
  if (paid && f.spend_vnd !== null && f.spend_vnd >= 0.5 * f.budget_vnd && f.leads === 0)
    out.push({ reason: "spend_no_leads", text: `Đã chi ${vnd(f.spend_vnd)} (≥ 50% ngân sách ${vnd(f.budget_vnd)}) nhưng 0 lead` });
  if (f.target_cpl_vnd && f.cpl_vnd !== null && f.cpl_vnd > 1.3 * f.target_cpl_vnd)
    out.push({ reason: "cpl_high", text: `CPL ${vnd(f.cpl_vnd)} vượt mục tiêu ${vnd(f.target_cpl_vnd)} hơn 30%` });
  if (f.target_leads && el !== null && el >= 0.25 && f.leads < 0.7 * f.target_leads * el)
    out.push({ reason: "leads_behind", text: `Lead ${f.leads}/${f.target_leads}; theo nhịp lẽ ra ~${Math.round(f.target_leads * el)}` });
  if (f.leads >= 10 && f.lead_to_qualified !== null && f.lead_to_qualified < 0.3)
    out.push({ reason: "low_lead_quality", text: `Chỉ ${Math.round(f.lead_to_qualified * 100)}% lead đủ điều kiện (${f.qualified}/${f.leads})` });
  if (f.qualified >= 5 && f.qualified_to_rfq !== null && f.qualified_to_rfq < 0.3)
    out.push({ reason: "low_rfq", text: `Chỉ ${Math.round(f.qualified_to_rfq * 100)}% lead đủ điều kiện yêu cầu báo giá (${f.rfq}/${f.qualified})` });
  if (f.rfq >= 5 && f.rfq_to_order !== null && f.rfq_to_order < 0.1)
    out.push({ reason: "low_close", text: `RFQ → đơn chỉ ${Math.round(f.rfq_to_order * 100)}% (${f.orders}/${f.rfq})` });
  return out;
}

/** Hành động tối ưu theo từng vấn đề. Việc vượt quyền A01 (ngân sách, dừng QC, đổi đối tượng, giá) → CEO duyệt. */
export function optimizationActions(f: CampaignFunnel, issues: CampaignIssue[]): CampaignAction[] {
  const paid = f.budget_vnd > 0;
  const a: CampaignAction[] = [];
  for (const i of issues) {
    switch (i.reason) {
      case "spend_missing":
        a.push({ owner_role: "marketing", agent: "A08", action: "Nhập chi tiêu chiến dịch (CSV tài khoản QC hoặc nhập tay có nguồn) ở Phân tích → Chiến dịch", needs_ceo: false }); break;
      case "spend_no_leads":
        a.push({ owner_role: "ceo", agent: "A01", action: "Tạm dừng chiến dịch hoặc đổi nội dung/đối tượng quảng cáo trước khi chi tiếp", needs_ceo: true, approval: "ads_change" });
        a.push({ owner_role: "marketing", agent: "A03", action: "Kiểm tra trang đích: form có hoạt động, có gắn UTM, CTA rõ", needs_ceo: false }); break;
      case "cpl_high":
        a.push({ owner_role: "ceo", agent: "A01", action: "Giảm ngân sách nhóm quảng cáo CPL cao, dồn sang nhóm có CPL thấp", needs_ceo: true, approval: "ads_change" }); break;
      case "leads_behind":
        if (paid) a.push({ owner_role: "ceo", agent: "A01", action: "Cân nhắc mở rộng đối tượng hoặc tăng ngân sách (trong trần đã duyệt)", needs_ceo: true, approval: "ads_change" });
        a.push({ owner_role: "marketing", agent: "A03", action: `Bổ sung nội dung/landing cho ${f.name}: bài SEO theo dòng sản phẩm, kiểm tra CTA và form`, needs_ceo: false }); break;
      case "low_lead_quality":
        a.push({ owner_role: "marketing", agent: "A03", action: "Thêm câu hỏi lọc trên form (loại công trình, khối lượng), nêu rõ đối tượng B2B trong nội dung", needs_ceo: false });
        if (paid) a.push({ owner_role: "ceo", agent: "A01", action: "Thu hẹp đối tượng quảng cáo sang nhà thầu/đại lý", needs_ceo: true, approval: "ads_change" }); break;
      case "low_rfq":
        a.push({ owner_role: "sales", agent: "A09", action: "Gọi lại lead đủ điều kiện chưa yêu cầu báo giá; gửi catalogue và bảng giá tham khảo đã duyệt", needs_ceo: false }); break;
      case "low_close":
        a.push({ owner_role: "sales", agent: "A09", action: "Ghi lý do thua cho từng báo giá; rà giá và điều kiện giao hàng", needs_ceo: false });
        a.push({ owner_role: "ceo", agent: "A01", action: "Xem lại chính sách giá/chiết khấu cho đại lý theo lý do thua", needs_ceo: true, approval: "price_commit" }); break;
    }
  }
  return a;
}
