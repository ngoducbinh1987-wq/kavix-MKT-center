/* KMC V3.2 — dữ liệu A01 tự thu thập trước khi nghĩ (không hỏi CEO điều hệ thống tự tra được).
   Toàn bộ lấy từ cơ sở dữ liệu thật; số nào chưa có thì để null. Gọn để vừa ~6.000 token. */
import type { PoolClient } from "pg";
import { loadAdsReport, periodOf, PLATFORMS, type AdsReport } from "@/v31/ads/report";
import { ensureGoals, goalStatus, METRICS } from "@/core/engine/goals";
import { capabilityStatus } from "./registry";
import { recall, memLine } from "./memory";
import { ictDate } from "@/lib/util";

const n = (x: unknown) => (x === null || x === undefined ? null : Number(x));

function adsBrief(r: AdsReport) {
  return Object.fromEntries(PLATFORMS.map((p) => {
    const b = r.platforms[p];
    return [p === "meta" ? "facebook" : "google", {
      chi: b.totals.spend, hien_thi: b.totals.impressions, bam: b.totals.clicks, chuyen_doi_hoac_tro_chuyen: b.totals.conversions, lead_form: b.totals.platformLeads,
      lead_crm: b.funnel.leads, lead_du_dk: b.funnel.qualified, bao_gia: b.funnel.rfq, don: b.funnel.orders, doanh_thu: b.funnel.revenue,
      ctr: b.derived.ctr, cpc: b.derived.cpc, chi_moi_lead_du_dk: b.derived.costPerQualified, roas: b.derived.roas,
      chi_ky_truoc: b.prev.totals.spend, tran_ngay: b.caps.day, tran_thang: b.caps.month, da_chi_thang_nay: b.monthSpend,
    }];
  }));
}

export async function executiveContext(c: PoolClient, orgId: string, request: string, now = new Date()) {
  const r7 = await loadAdsReport(c, periodOf("7-ngay", now), now);
  const status = await capabilityStatus(c);
  const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows as T[];
  const one = async (sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0] ?? {};

  const funnel = await one(`select count(*) filter (where created_at > now() - interval '30 days')::int lead_30d,
      count(*) filter (where created_at > now() - interval '30 days' and stage in ('qualified','assigned','quoted','sample','negotiating','won'))::int du_dk_30d,
      count(*) filter (where stage in ('new','qualifying','qualified','assigned') and sla_due_at < now())::int qua_han_sla,
      count(*) filter (where stage in ('quoted','sample','negotiating'))::int dang_bao_gia_dam_phan,
      count(*) filter (where stage = 'won' and updated_at > now() - interval '30 days')::int thang_30d
    from kmc.leads where not is_test`).catch(() => ({}));
  const orders = await one(`select count(*)::int don_30d, coalesce(sum(actual_revenue),0)::bigint doanh_thu_30d from kmc.orders where status = 'confirmed' and coalesce(confirmed_at, created_at) > now() - interval '30 days'`).catch(() => ({}));
  const customers = await q(`select coalesce(quality_tier,'chưa xếp') hang, count(*)::int so from kmc.customer_master group by 1 order by 2 desc`).catch(() => []);
  const companies = await one(`select count(*)::int tong, count(*) filter (where status = 'verified')::int da_xac_minh, count(*) filter (where created_at > now() - interval '7 days')::int moi_7_ngay from kmc.companies`).catch(() => ({}));
  const stuck = await q(`select t.workflow_id wf, t.agent_id agent, t.status, left(t.title,90) viec, left(coalesce(t.output_json->>'summary', t.last_error),220) ly_do
      from kmc.tasks t where t.status in ('blocked','failed','needs_review') and t.updated_at > now() - interval '14 days' order by t.updated_at desc limit 10`);
  const approvals = await q(`select action_type loai, left(summary,140) noi_dung, created_at::date ngay from kmc.approvals where status = 'pending' order by created_at desc limit 8`);
  const content = await one(`select count(*) filter (where status = 'published' and updated_at > now() - interval '30 days')::int dang_30d,
      count(*) filter (where status in ('draft','qa_fail','qa_pass','approved','scheduled','blocked','failed'))::int dang_lam, count(*) filter (where status in ('qa_fail','blocked','failed'))::int ket from kmc.content_items`).catch(() => ({}));
  const ai = await one(`select coalesce(sum(cost_vnd) filter (where created_at >= date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')),0)::int thang,
      coalesce(sum(cost_vnd) filter (where (created_at at time zone 'Asia/Ho_Chi_Minh')::date = (now() at time zone 'Asia/Ho_Chi_Minh')::date),0)::int hom_nay,
      count(*) filter (where created_at > now() - interval '7 days')::int luot_7d, count(*) filter (where created_at > now() - interval '7 days' and error_code is not null and error_code <> 'tokens_not_reported')::int loi_7d
    from kmc.llm_calls`);
  const goals = await Promise.all((await ensureGoals(c, orgId)).map((g) => goalStatus(c, g))).catch(() => []);
  const gsc = (await one("select value from kmc.org_settings where key = 'gsc_top_queries'")).value as { rows?: { query: string; clicks: number; impressions: number; position: number }[]; to?: string } | undefined;
  const trial = (await one("select value from kmc.org_settings where key = 'ads_trial'")).value ?? null;
  const legacyGuidance = ((await one("select value from kmc.org_settings where key = 'ceo_guidance'")).value as { items?: { text: string }[] } | undefined)?.items?.slice(-10).map((x) => x.text) ?? [];
  const mem = await recall(c, request);
  const adActions = await q(`select platform, kind, target_external_id muc_tieu, status, left(reason,120) ly_do, created_at::date ngay from kmc.ad_actions where status in ('proposed','approved','failed') or created_at > now() - interval '3 days' order by created_at desc limit 8`).catch(() => []);

  return {
    hom_nay: ictDate(now),
    bo_nho_dieu_hanh: mem.map(memLine),
    chi_dao_cu_cua_ceo: legacyGuidance,
    quang_cao_7_ngay: adsBrief(r7),
    chien_dich: r7.campaigns.map((x) => ({ nen_tang: x.platform === "meta" ? "facebook" : "google", ma: x.id, ten: x.name, trang_thai: x.status, muc_tieu: x.objective, ngan_sach_ngay: x.daily, chi_7d: x.spend, bam_7d: x.clicks, ket_qua_7d: x.conversions + x.platformLeads, lead_7d: x.leads })),
    quang_cao_dong_bo_luc: r7.lastSync,
    ngan_sach_thu_nghiem_ceo_duyet: trial,
    thay_doi_quang_cao_gan_day: adActions,
    pheu_ban_hang: { ...funnel, ...orders },
    data_khach_hang_theo_hang: customers,
    doanh_nghiep_crm: companies,
    noi_dung: content,
    viec_dang_ket: stuck,
    cho_ceo_duyet: approvals,
    muc_tieu: goals.filter((g) => g.target !== null).map((g) => ({ ky: g.period, chi_tieu: METRICS[g.metric as keyof typeof METRICS] ?? g.metric, muc_tieu: n(g.target), thuc_te: Math.round(g.actual), cham_nhip: g.behind })),
    tu_khoa_search_console: gsc?.rows?.slice(0, 10) ?? [],
    chi_phi_ai: { thang_nay: ai.thang, tran_thang: 2_000_000, hom_nay: ai.hom_nay, luot_goi_7d: ai.luot_7d, loi_7d: ai.loi_7d },
    nang_luc_dang_thieu_dieu_kien: Object.values(status).filter((s) => !s.available).map((s) => `${s.id}: ${s.reason}`),
    _status: status,
  };
}
export type ExecContext = Awaited<ReturnType<typeof executiveContext>>;
