/* V3.1 — vòng quảng cáo mỗi nhịp tick: đồng bộ (6 giờ/lần) → chạm trần thì dừng → luật lãng phí (1 lần/ngày) → thực hiện đề xuất hợp lệ. */
import { withOrg } from "@/lib/db";
import { syncAds } from "./sync";
import { overspendPauses, runAdAction, ictDate, type Executor } from "./guard";
import { proposeWaste } from "./waste";
import { researchAndPrepare } from "./research";
import { proposeAdAction } from "./guard";
import { uploadLeadConversions } from "./conversions";
import { gadsConfigFromEnv, gadsMutate, opBudgetAmount, opCampaignStatus, opCreateSearchCampaign, opNegativeKeyword, type SearchCampaignPlan } from "./google";
import { metaAdsConfigFromEnv, metaCreateCampaign, metaCreateLeadAdsCampaign, metaSetDailyBudget, metaSetStatus, type MetaLeadAdsPlan } from "./meta";

export const platformExecutor: Executor = async (a) => {
  if (a.platform === "google") {
    const g = gadsConfigFromEnv();
    if (!g) throw new Error("Chưa kết nối Google Ads API");
    const t = String(a.target_external_id ?? "");
    const ops = a.kind === "pause" ? opCampaignStatus(g, t, "PAUSED")
      : a.kind === "enable" ? opCampaignStatus(g, t, "ENABLED")
      : a.kind === "add_negative_keyword" ? opNegativeKeyword(g, t, String(a.payload?.text ?? ""))
      : a.kind === "set_daily_budget" ? opBudgetAmount(g, String(a.payload?.budget_id ?? ""), Number(a.daily_budget_vnd))
      : opCreateSearchCampaign(g, a.payload as unknown as SearchCampaignPlan);
    return gadsMutate(g, ops);
  }
  const m = metaAdsConfigFromEnv();
  if (!m) throw new Error("Chưa kết nối Meta Ads API");
  const t = String(a.target_external_id ?? "");
  if (a.kind === "pause") return metaSetStatus(m, t, "PAUSED");
  if (a.kind === "enable") return metaSetStatus(m, t, "ACTIVE");
  if (a.kind === "set_daily_budget") return metaSetDailyBudget(m, t, Number(a.daily_budget_vnd));
  if (a.kind === "create_campaign" && a.payload?.type === "lead_ads") return metaCreateLeadAdsCampaign(m, a.payload as unknown as MetaLeadAdsPlan);
  if (a.kind === "create_campaign") return metaCreateCampaign(m, a.payload as unknown as { name: string; objective: "OUTCOME_LEADS" });
  throw new Error(`Meta không hỗ trợ ${a.kind}`);
};

export async function adsCycle(orgId: string, opts: { now?: Date; exec?: Executor; sync?: boolean; research?: boolean } = {}) {
  const now = opts.now ?? new Date();
  const ctx = { orgId, actor: "system:ads", role: "kmc_worker" as const };
  const synced = opts.sync === false ? [] : await syncAds(orgId, { now });
  return withOrg(ctx, async (c) => {
    const paused = [...await overspendPauses(c, orgId, "google", now), ...await overspendPauses(c, orgId, "meta", now)];
    const day = ictDate(now);
    const ran = (await c.query("select value->>'day' d from kmc.org_settings where key = 'ads_waste_last'")).rows[0]?.d;
    const waste = ran === day ? null : await proposeWaste(c, orgId, now);
    // V3.1: nghiên cứu từ khóa thật mỗi 7 ngày + chuẩn bị 4 chiến dịch thử nghiệm (phiếu CEO duyệt; Google kiểm tra thử trước khi gửi duyệt).
    const gr = opts.research === false ? null : gadsConfigFromEnv();
    const research = gr ? await researchAndPrepare(c, orgId, gr, {
      propose: async (plan, reason) => {
        await gadsMutate(gr, opCreateSearchCampaign(gr, plan), { validateOnly: true });
        return proposeAdAction(c, orgId, { platform: "google", kind: "create_campaign", payload: plan as unknown as Record<string, unknown>, reason, by: "agent:P3" });
      },
    }, now).catch((e) => ({ ran: false, error: (e as Error).message.slice(0, 300) })) : null;
    if (waste) await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'ads_waste_last',$2,'approved','system:ads')
                              on conflict (org_id, key) do update set value = excluded.value, updated_at = now()`, [orgId, JSON.stringify({ day, ...waste })]);
    const pending = (await c.query(`select a.id from kmc.ad_actions a left join kmc.approvals p on p.id = a.approval_id
                                     where a.status in ('proposed','approved') and (a.kind in ('pause','add_negative_keyword') or p.status = 'approved')
                                     order by a.created_at limit 10`)).rows;
    const results = [];
    for (const r of pending) results.push(await runAdAction(c, orgId, r.id, opts.exec ?? platformExecutor, now));
    const executed = results.filter((x) => x.done).length;
    // Vừa tạo / bật / đổi trên nền tảng → đồng bộ lại ở nhịp sau (không chờ 6 giờ) để trang Quảng cáo thấy ngay.
    if (executed) await c.query("update kmc.org_settings set value = jsonb_build_object('at', '2000-01-01T00:00:00Z') where key = 'ads_sync_last'");
    // Chuyển đổi "Gửi form" về Google Ads (lead CRM có gclid/gbraid/wbraid). Lỗi không làm hỏng vòng quảng cáo.
    let conversions: unknown = null;
    const g = opts.exec ? null : gadsConfigFromEnv();
    if (g) {
      try { conversions = await uploadLeadConversions(c, orgId, g, { now }); }
      catch (e) {
        conversions = { error: (e as Error).message.slice(0, 300) };
        await c.query(`update kmc.org_settings set value = value || jsonb_build_object('last_error', $1::text, 'error_at', $2::text) where key = 'gads_conversion'`, [(e as Error).message.slice(0, 300), now.toISOString()]);
      }
    }
    return { synced, paused: paused.length, waste, research, executed, blocked: results.filter((x) => !x.done).length, conversions };
  });
}
