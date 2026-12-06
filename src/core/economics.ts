/** Tư duy kinh tế của A01 (CEO 06/12/2026): chi phí (AI + quảng cáo) phải đổi được lead, RFQ, đại lý.
 *  - costBenefit: chi phí và kết quả theo kênh, chi phí trên mỗi lead / lead đủ điều kiện.
 *  - a01Economics: A01 tự điều tiết chi AI theo nhịp ngân sách tháng (cắt bước AI tùy chọn khi tiêu nhanh,
 *    mở lại khi về nhịp); với quảng cáo — A01 không có quyền đổi ngân sách, nên khi chi mà không ra kết quả
 *    thì trình CEO đề xuất giảm/dừng (ngân sách là quyền CEO). Mọi quyết định ghi vào kmc.a01_decisions. */
import type { PoolClient } from "pg";

export type Channel = "google_ads" | "seo_web" | "social" | "dealer" | "other";
export interface ChannelEcon {
  channel: Channel; label: string; ai_vnd: number; ads_vnd: number; cost_vnd: number;
  leads: number; qualified: number; revenue_vnd: number | null; cost_per_lead: number | null; cost_per_qualified: number | null;
}
export const CHANNEL_LABEL: Record<Channel, string> = {
  google_ads: "Quảng cáo Google", seo_web: "Website + SEO", social: "Zalo/Facebook", dealer: "Phát triển đại lý", other: "Khác / quản trị",
};

/** Lead → kênh theo UTM/nguồn. */
export function leadChannel(l: { lead_type: string; source: string; utm: Record<string, unknown> | null }): Channel {
  const u = l.utm ?? {};
  const src = String(u.utm_source ?? u.source ?? "").toLowerCase(), med = String(u.utm_medium ?? u.medium ?? "").toLowerCase();
  if (l.lead_type === "dealer_application") return "dealer";
  if (/(cpc|ppc|paid|ads)/.test(med) || u.gclid) return "google_ads";
  if (/(facebook|fb|zalo|tiktok|youtube)/.test(src)) return "social";
  if (l.source === "website_form" || /google|organic|bing/.test(src)) return "seo_web";
  return "other";
}
/** Việc AI → kênh theo quy trình. */
export function workflowChannel(wf: string | null): Channel {
  if (wf === "W03") return "seo_web";
  if (wf === "W02") return "dealer";
  return "other";
}

export async function costBenefit(c: PoolClient, days = 30): Promise<{ channels: ChannelEcon[]; total: ChannelEcon }> {
  const ai = (await c.query(
    `select t.workflow_id, coalesce(sum(l.cost_vnd),0)::float v from kmc.llm_calls l left join kmc.tasks t on t.id = l.task_id
      where l.created_at > now() - make_interval(days => $1) group by 1`, [days])).rows as { workflow_id: string | null; v: number }[];
  const ads = Number((await c.query(`select coalesce(sum(value),0)::float v from kmc.metrics_daily where metric_name = 'ad_spend_vnd' and date > (now() at time zone 'Asia/Ho_Chi_Minh')::date - $1::int`, [days])).rows[0].v);
  const leads = (await c.query(
    `select l.lead_type, l.source, l.utm, l.stage, (select sum(o.actual_revenue) from kmc.orders o where o.lead_id = l.id)::float rev
       from kmc.leads l where l.created_at > now() - make_interval(days => $1) and l.stage <> 'opted_out'`, [days])).rows;
  const rows = new Map<Channel, ChannelEcon>();
  const get = (ch: Channel) => {
    if (!rows.has(ch)) rows.set(ch, { channel: ch, label: CHANNEL_LABEL[ch], ai_vnd: 0, ads_vnd: 0, cost_vnd: 0, leads: 0, qualified: 0, revenue_vnd: null, cost_per_lead: null, cost_per_qualified: null });
    return rows.get(ch)!;
  };
  for (const a of ai) get(workflowChannel(a.workflow_id)).ai_vnd += Number(a.v);
  if (ads) get("google_ads").ads_vnd += ads;
  for (const l of leads) {
    const r = get(leadChannel(l));
    r.leads++;
    if (["qualified", "quoted", "won"].includes(l.stage)) r.qualified++;
    if (l.rev !== null) r.revenue_vnd = (r.revenue_vnd ?? 0) + Number(l.rev);
  }
  const fin = (r: ChannelEcon) => {
    r.cost_vnd = r.ai_vnd + r.ads_vnd;
    r.cost_per_lead = r.leads ? r.cost_vnd / r.leads : null;
    r.cost_per_qualified = r.qualified ? r.cost_vnd / r.qualified : null;
    return r;
  };
  const channels = [...rows.values()].map(fin).sort((a, b) => b.cost_vnd - a.cost_vnd);
  const total = fin(channels.reduce((t, r) => ({ ...t, ai_vnd: t.ai_vnd + r.ai_vnd, ads_vnd: t.ads_vnd + r.ads_vnd, leads: t.leads + r.leads, qualified: t.qualified + r.qualified,
    revenue_vnd: r.revenue_vnd === null ? t.revenue_vnd : (t.revenue_vnd ?? 0) + r.revenue_vnd }),
  { channel: "other", label: "Tổng", ai_vnd: 0, ads_vnd: 0, cost_vnd: 0, leads: 0, qualified: 0, revenue_vnd: null, cost_per_lead: null, cost_per_qualified: null } as ChannelEcon));
  return { channels, total };
}

/** Nhịp chi AI tháng: 1 = đúng nhịp; > 1 = tiêu nhanh hơn số ngày đã qua. null khi chưa có hạn mức. */
export function aiPace(spent: number, limit: number, now = new Date()): number | null {
  if (!limit) return null;
  const ict = new Date(now.getTime() + 7 * 3600_000);
  const dim = new Date(Date.UTC(ict.getUTCFullYear(), ict.getUTCMonth() + 1, 0)).getUTCDate();
  const elapsed = (ict.getUTCDate() - 1 + ict.getUTCHours() / 24) / dim;
  return (spent / limit) / Math.max(elapsed, 1 / dim);
}

const OPTIONAL_OFF = { brief_outline: false, ceo_narrative: false, qa_ai_review: false };
export const ADS_NO_RESULT_DAYS = 14;
export const ADS_NO_RESULT_MIN_VND = 2_000_000;

export interface EconDecision { action: "cost_cut" | "cost_restore" | "escalate_ceo"; reason: string }

/** Chạy mỗi ngày (cùng báo cáo CEO). Trả về các quyết định đã thực hiện. */
export async function a01Economics(c: PoolClient, orgId: string, now = new Date()): Promise<EconDecision[]> {
  const done: EconDecision[] = [];
  const rec = async (d: EconDecision, detail: Record<string, unknown>) => {
    await c.query("insert into kmc.a01_decisions (org_id, agent_id, level, action, owner_role, reason, detail) values ($1,'A01',$2,$3,$4,$5,$6)",
      [orgId, d.action === "escalate_ceo" ? "ceo" : "a01", d.action, d.action === "escalate_ceo" ? "ceo" : null, d.reason, JSON.stringify(detail)]);
    done.push(d);
  };
  const today = await c.query("select 1 from kmc.a01_decisions where action in ('cost_cut','cost_restore') and created_at > now() - interval '20 hours' limit 1");
  const b = (await c.query("select limit_amount::float lim, (spent + reserved)::float used from kmc.budgets where scope = 'ai:month' and period_start = kmc.budget_period('ai:month') and approved_by is not null")).rows[0];
  const pace = b ? aiPace(Number(b.used), Number(b.lim), now) : null;
  const feat = (await c.query("select value from kmc.org_settings where key = 'ai_features'")).rows[0]?.value as Record<string, boolean> | undefined;
  const lastCut = (await c.query("select detail from kmc.a01_decisions where action = 'cost_cut' and created_at > date_trunc('month', now()) order by created_at desc limit 1")).rows[0]?.detail as { previous?: Record<string, boolean> } | undefined;
  const lastRestore = (await c.query("select created_at from kmc.a01_decisions where action = 'cost_restore' and created_at > date_trunc('month', now()) order by created_at desc limit 1")).rows[0];

  if (!today.rowCount && pace !== null) {
    const anyOn = feat && Object.values(feat).some(Boolean);
    if (pace > 1.2 && anyOn) {
      await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'ai_features',$2,'approved','agent:A01')
        on conflict (org_id, key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`, [orgId, JSON.stringify(OPTIONAL_OFF)]);
      await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'ai_batch','{"enabled":true}','approved','agent:A01')
        on conflict (org_id, key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`, [orgId]);
      await rec({ action: "cost_cut", reason: `Chi AI đang nhanh gấp ${pace.toFixed(1)} lần nhịp tháng — A01 tắt các bước AI tùy chọn, dồn việc không gấp sang Batch (rẻ hơn)` }, { pace, previous: feat });
    } else if (pace < 0.8 && lastCut?.previous && !lastRestore) {
      await c.query(`update kmc.org_settings set value = $2, updated_by = 'agent:A01', updated_at = now() where org_id = $1 and key = 'ai_features'`, [orgId, JSON.stringify(lastCut.previous)]);
      await rec({ action: "cost_restore", reason: `Chi AI đã về dưới nhịp (${pace.toFixed(1)}) — A01 bật lại các bước AI tùy chọn đã tắt` }, { pace });
    }
  }

  // Quảng cáo chi ≥ 2 triệu trong 14 ngày mà chưa có lead đủ điều kiện → trình CEO (1 lần/7 ngày).
  const ads = (await c.query(`select coalesce(sum(value),0)::float v from kmc.metrics_daily where metric_name = 'ad_spend_vnd' and date > (now() at time zone 'Asia/Ho_Chi_Minh')::date - $1::int`, [ADS_NO_RESULT_DAYS])).rows[0].v as number;
  if (ads >= ADS_NO_RESULT_MIN_VND) {
    const cb = await costBenefit(c, ADS_NO_RESULT_DAYS);
    const g = cb.channels.find((x) => x.channel === "google_ads");
    const recent = await c.query("select 1 from kmc.a01_decisions where action = 'escalate_ceo' and detail->>'kind' = 'ads_no_result' and created_at > now() - interval '7 days'");
    if (!g?.qualified && !recent.rowCount) {
      const best = cb.channels.filter((x) => x.qualified && x.channel !== "google_ads").sort((a, b) => (a.cost_per_qualified ?? 0) - (b.cost_per_qualified ?? 0))[0];
      const reason = `Quảng cáo Google đã chi ${Math.round(ads).toLocaleString("vi-VN")} đ trong ${ADS_NO_RESULT_DAYS} ngày, chưa có lead đủ điều kiện. A01 đề xuất giảm 50% hoặc tạm dừng, xem lại từ khóa/trang đích${best ? `; dồn sang ${best.label} (${Math.round(best.cost_per_qualified ?? 0).toLocaleString("vi-VN")} đ/lead đủ điều kiện)` : ""}.`;
      await c.query(`insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
        select $1, u.id, 'ceo_decision', 'A01 đề xuất chỉnh ngân sách quảng cáo', $2, '/analytics/cost', 'ads_no_result:' || to_char(now(), 'IYYY-IW') || ':' || u.id
          from kmc.users u where u.status = 'active' and u.role = 'ceo' on conflict do nothing`, [orgId, reason]);
      await rec({ action: "escalate_ceo", reason }, { kind: "ads_no_result", ads_vnd: ads });
    }
  }
  return done;
}
