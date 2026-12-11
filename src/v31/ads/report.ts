/* Theo dõi và báo cáo quảng cáo Google / Facebook (CEO 11/12/2026 13:34).
   Chỉ dùng số liệu thật: kmc.ad_daily (đồng bộ từ Google Ads / Meta mỗi giờ), kmc.leads + kmc.orders (CRM).
   Không ước tính, không điền số khi chưa có dữ liệu: chỉ số không tính được trả về null và hiện "—". */
import type { PoolClient } from "pg";
import { adCaps, monthSpend } from "./guard";

export type Platform = "google" | "meta";
export const PLATFORMS: Platform[] = ["google", "meta"];
export const PLATFORM_LABEL: Record<Platform, string> = { google: "Google", meta: "Facebook" };

/* ----------------------------------------------------------------- kỳ báo cáo (ngày theo giờ Việt Nam) */
export type Period = { key: string; label: string; from: string; to: string; days: number };
export const PERIOD_KEYS: { key: string; label: string }[] = [
  { key: "hom-nay", label: "Hôm nay" }, { key: "hom-qua", label: "Hôm qua" }, { key: "7-ngay", label: "7 ngày" },
  { key: "tuan-truoc", label: "Tuần trước" }, { key: "thang-nay", label: "Tháng này" }, { key: "thang-truoc", label: "Tháng trước" }, { key: "30-ngay", label: "30 ngày" },
];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ict = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(d);
const toUtc = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => fromUtc(toUtc(s) + n * 86400_000);
export const dayCount = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / 86400_000) + 1;
export const viDate = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;

/** Kỳ theo mã (?ky=) hoặc khoảng tự chọn (?tu=&den=, tối đa 366 ngày). Mặc định 7 ngày gần nhất. */
export function periodOf(key: string | undefined, now = new Date(), custom?: { from?: string; to?: string }): Period {
  const today = ict(now);
  const mk = (k: string, label: string, from: string, to: string): Period => ({ key: k, label, from, to, days: dayCount(from, to) });
  if (custom?.from && custom?.to && ISO.test(custom.from) && ISO.test(custom.to)) {
    let [f, t] = custom.from <= custom.to ? [custom.from, custom.to] : [custom.to, custom.from];
    if (t > today) t = today;
    if (f > t) f = t;
    if (dayCount(f, t) > 366) f = addDays(t, -365);
    return mk("tuy-chon", `${viDate(f)} – ${viDate(t)}`, f, t);
  }
  const dow = (new Date(toUtc(today)).getUTCDay() + 6) % 7; // 0 = thứ Hai
  const firstOfMonth = today.slice(0, 8) + "01";
  switch (key) {
    case "hom-nay": return mk("hom-nay", "Hôm nay", today, today);
    case "hom-qua": { const y = addDays(today, -1); return mk("hom-qua", "Hôm qua", y, y); }
    case "tuan-truoc": { const mon = addDays(today, -dow - 7); return mk("tuan-truoc", "Tuần trước", mon, addDays(mon, 6)); }
    case "thang-nay": return mk("thang-nay", "Tháng này", firstOfMonth, today);
    case "thang-truoc": { const last = addDays(firstOfMonth, -1); return mk("thang-truoc", "Tháng trước", last.slice(0, 8) + "01", last); }
    case "30-ngay": return mk("30-ngay", "30 ngày", addDays(today, -29), today);
    default: return mk("7-ngay", "7 ngày", addDays(today, -6), today);
  }
}

/** Kỳ ngay trước, cùng độ dài, để so sánh. */
export const previousPeriod = (p: Period): Period => {
  const to = addDays(p.from, -1), from = addDays(to, -(p.days - 1));
  return { key: "ky-truoc", label: `${viDate(from)} – ${viDate(to)}`, from, to, days: p.days };
};

/* ----------------------------------------------------------------- chỉ số */
export type Totals = { spend: number; impressions: number; clicks: number; conversions: number; platformLeads: number };
export type Funnel = { leads: number; qualified: number; rfq: number; won: number; orders: number; revenue: number };
export type Derived = {
  ctr: number | null; cpc: number | null; cpm: number | null;
  results: number; costPerResult: number | null;            // Google: chuyển đổi; Facebook: lead form + cuộc trò chuyện
  costPerLead: number | null; costPerQualified: number | null; qualifiedRate: number | null; leadPerClick: number | null;
  cpa: number | null; roas: number | null;
};
export const ZERO_TOTALS: Totals = { spend: 0, impressions: 0, clicks: 0, conversions: 0, platformLeads: 0 };
export const ZERO_FUNNEL: Funnel = { leads: 0, qualified: 0, rfq: 0, won: 0, orders: 0, revenue: 0 };
const div = (a: number, b: number) => (b > 0 ? a / b : null);

export function derive(p: Platform | "all", t: Totals, f: Funnel): Derived {
  const results = p === "google" ? t.conversions : p === "meta" ? t.platformLeads + t.conversions : t.conversions + t.platformLeads;
  return {
    ctr: div(t.clicks, t.impressions), cpc: div(t.spend, t.clicks), cpm: t.impressions > 0 ? (t.spend / t.impressions) * 1000 : null,
    results, costPerResult: t.spend > 0 ? div(t.spend, results) : null,
    costPerLead: t.spend > 0 ? div(t.spend, f.leads) : null, costPerQualified: t.spend > 0 ? div(t.spend, f.qualified) : null,
    qualifiedRate: div(f.qualified, f.leads), leadPerClick: div(f.leads, t.clicks),
    cpa: t.spend > 0 ? div(t.spend, f.orders) : null, roas: div(f.revenue, t.spend),
  };
}

/** Mục tiêu CEO giao (spec Google Ads 10/12/2026 23:02). Chỉ áp cho Google; Facebook chưa có mục tiêu được duyệt. */
export const GOOGLE_TARGETS = [
  { key: "ctr", label: "CTR", op: ">=", value: 0.07, fmt: "pct", min: { impressions: 500 } },
  { key: "leadPerClick", label: "Lead / lượt bấm", op: ">=", value: 0.05, fmt: "pct", min: { clicks: 50 } },
  { key: "costPerQualified", label: "Chi / lead đủ điều kiện", op: "<=", value: 150000, fmt: "vnd", min: {} },
  { key: "qualifiedRate", label: "Tỷ lệ lead đủ điều kiện", op: ">=", value: 0.6, fmt: "pct", min: { leads: 5 } },
] as const;
export type TargetCheck = { label: string; value: number | null; target: number; op: ">=" | "<="; fmt: "pct" | "vnd"; status: "dat" | "chua_dat" | "chua_du_so" };

export function checkGoogleTargets(t: Totals, f: Funnel, d: Derived): TargetCheck[] {
  return GOOGLE_TARGETS.map((g) => {
    const v = d[g.key];
    const m = g.min as { impressions?: number; clicks?: number; leads?: number };
    const enough = v !== null && (m.impressions ?? 0) <= t.impressions && (m.clicks ?? 0) <= t.clicks && (m.leads ?? 0) <= f.leads;
    const ok = v !== null && (g.op === ">=" ? v >= g.value : v <= g.value);
    return { label: g.label, value: v, target: g.value, op: g.op, fmt: g.fmt, status: !enough ? "chua_du_so" : ok ? "dat" : "chua_dat" };
  });
}

/* ----------------------------------------------------------------- tải dữ liệu */
export type DayRow = { date: string; platform: Platform } & Totals;
export type CampaignRow = { platform: Platform; id: string; name: string; status: string; objective: string | null; daily: number | null } & Totals & { leads: number; qualified: number };
export type PlatformBlock = { totals: Totals; funnel: Funnel; derived: Derived; prev: { totals: Totals; funnel: Funnel; derived: Derived }; caps: { day: number | null; month: number | null }; monthSpend: number; activeCampaigns: number };
export type AdsReport = {
  period: Period; prevPeriod: Period; generatedAt: string; lastSync: string | null;
  platforms: Record<Platform, PlatformBlock>; all: { totals: Totals; funnel: Funnel; derived: Derived };
  daily: DayRow[]; campaigns: CampaignRow[]; notes: string[];
};

const num = (x: unknown) => Number(x ?? 0) || 0;
const LIVE = ["ENABLED", "ACTIVE"];
const QUALIFIED = ["qualified", "assigned", "quoted", "sample", "negotiating", "won"];
const RFQ = ["quoted", "sample", "negotiating", "won"];

async function totalsBy(c: PoolClient, from: string, to: string): Promise<Record<Platform, Totals>> {
  const rows = (await c.query(
    `select platform, coalesce(sum(spend_vnd),0) spend, coalesce(sum(impressions),0) impr, coalesce(sum(clicks),0) clicks,
            coalesce(sum(conversions),0) conv, coalesce(sum(platform_leads),0) pl
       from kmc.ad_daily where level = 'campaign' and date between $1::date and $2::date group by platform`, [from, to])).rows;
  const out = { google: { ...ZERO_TOTALS }, meta: { ...ZERO_TOTALS } } as Record<Platform, Totals>;
  for (const r of rows) out[r.platform as Platform] = { spend: num(r.spend), impressions: num(r.impr), clicks: num(r.clicks), conversions: num(r.conv), platformLeads: num(r.pl) };
  return out;
}

async function funnelBy(c: PoolClient, from: string, to: string): Promise<Record<Platform, Funnel>> {
  const l = (await c.query(
    `select l.ad_platform p, count(*)::int n,
            count(*) filter (where l.stage = any($3))::int q,
            count(*) filter (where l.lead_type = 'rfq' or l.stage = any($4) or exists (select 1 from kmc.quotes x where x.lead_id = l.id))::int rfq,
            count(*) filter (where l.stage = 'won')::int won
       from kmc.leads l
      where not l.is_test and l.ad_platform in ('google','meta')
        and (l.created_at at time zone 'Asia/Ho_Chi_Minh')::date between $1::date and $2::date
      group by 1`, [from, to, QUALIFIED, RFQ])).rows;
  const o = (await c.query(
    `select ld.ad_platform p, count(*)::int n, coalesce(sum(o.actual_revenue),0) rev
       from kmc.orders o join kmc.leads ld on ld.id = o.lead_id
      where not ld.is_test and ld.ad_platform in ('google','meta') and o.status = 'confirmed'
        and (coalesce(o.confirmed_at, o.created_at) at time zone 'Asia/Ho_Chi_Minh')::date between $1::date and $2::date
      group by 1`, [from, to])).rows;
  const out = { google: { ...ZERO_FUNNEL }, meta: { ...ZERO_FUNNEL } } as Record<Platform, Funnel>;
  for (const r of l) Object.assign(out[r.p as Platform], { leads: r.n, qualified: r.q, rfq: r.rfq, won: r.won });
  for (const r of o) Object.assign(out[r.p as Platform], { orders: r.n, revenue: num(r.rev) });
  return out;
}

const sumT = (a: Totals, b: Totals): Totals => ({ spend: a.spend + b.spend, impressions: a.impressions + b.impressions, clicks: a.clicks + b.clicks, conversions: a.conversions + b.conversions, platformLeads: a.platformLeads + b.platformLeads });
const sumF = (a: Funnel, b: Funnel): Funnel => ({ leads: a.leads + b.leads, qualified: a.qualified + b.qualified, rfq: a.rfq + b.rfq, won: a.won + b.won, orders: a.orders + b.orders, revenue: a.revenue + b.revenue });

export async function loadAdsReport(c: PoolClient, period: Period, now = new Date()): Promise<AdsReport> {
  const prevPeriod = previousPeriod(period);
  const [t, f, pt, pf] = [await totalsBy(c, period.from, period.to), await funnelBy(c, period.from, period.to), await totalsBy(c, prevPeriod.from, prevPeriod.to), await funnelBy(c, prevPeriod.from, prevPeriod.to)];

  const dailyRows = (await c.query(
    `select to_char(date,'YYYY-MM-DD') d, platform, sum(spend_vnd) spend, sum(impressions) impr, sum(clicks) clicks, sum(conversions) conv, sum(platform_leads) pl
       from kmc.ad_daily where level = 'campaign' and date between $1::date and $2::date group by 1,2`, [period.from, period.to])).rows;
  const daily: DayRow[] = [];
  for (let d = period.from; d <= period.to; d = addDays(d, 1))
    for (const p of PLATFORMS) {
      const r = dailyRows.find((x) => x.d === d && x.platform === p);
      daily.push({ date: d, platform: p, spend: num(r?.spend), impressions: num(r?.impr), clicks: num(r?.clicks), conversions: num(r?.conv), platformLeads: num(r?.pl) });
    }

  const campaigns = (await c.query(
    `select e.platform, e.external_id id, e.name, e.status, e.meta->>'objective' objective,
            coalesce((e.meta->>'daily_budget_vnd')::numeric,
                     (select sum((g.meta->>'daily_budget_vnd')::numeric) from kmc.ad_entities g
                       where g.platform = e.platform and g.level = 'adgroup' and g.campaign_external_id = e.external_id and g.status in ('ACTIVE','ENABLED'))) daily,
            coalesce(d.spend,0) spend, coalesce(d.impr,0) impr, coalesce(d.clicks,0) clicks, coalesce(d.conv,0) conv, coalesce(d.pl,0) pl,
            coalesce(l.n,0) leads, coalesce(l.q,0) qualified
       from kmc.ad_entities e
       left join (select platform, external_id, sum(spend_vnd) spend, sum(impressions) impr, sum(clicks) clicks, sum(conversions) conv, sum(platform_leads) pl
                    from kmc.ad_daily where level = 'campaign' and date between $1::date and $2::date group by 1,2) d
              on d.platform = e.platform and d.external_id = e.external_id
       left join (select ad_platform, ad_campaign_external_id cid, count(*)::int n, count(*) filter (where stage = any($3))::int q
                    from kmc.leads where not is_test and (created_at at time zone 'Asia/Ho_Chi_Minh')::date between $1::date and $2::date group by 1,2) l
              on l.ad_platform = e.platform and l.cid = e.external_id
      where e.level = 'campaign'
      order by (e.status in ('ENABLED','ACTIVE')) desc, coalesce(d.spend,0) desc, e.name`, [period.from, period.to, QUALIFIED])).rows.map((r): CampaignRow => ({
    platform: r.platform, id: r.id, name: r.name, status: r.status, objective: r.objective, daily: r.daily === null ? null : num(r.daily),
    spend: num(r.spend), impressions: num(r.impr), clicks: num(r.clicks), conversions: num(r.conv), platformLeads: num(r.pl), leads: num(r.leads), qualified: num(r.qualified),
  }));

  const lastSync = ((await c.query("select value->>'at' ts from kmc.org_settings where key = 'ads_sync_last'")).rows[0]?.ts as string | undefined) ?? null;
  const block = async (p: Platform): Promise<PlatformBlock> => ({
    totals: t[p], funnel: f[p], derived: derive(p, t[p], f[p]),
    prev: { totals: pt[p], funnel: pf[p], derived: derive(p, pt[p], pf[p]) },
    caps: await adCaps(c, p, now), monthSpend: await monthSpend(c, p, now),
    activeCampaigns: campaigns.filter((x) => x.platform === p && LIVE.includes(x.status)).length,
  });
  const platforms = { google: await block("google"), meta: await block("meta") };
  const allT = sumT(t.google, t.meta), allF = sumF(f.google, f.meta);
  const rep: AdsReport = { period, prevPeriod, generatedAt: now.toISOString(), lastSync, platforms, all: { totals: allT, funnel: allF, derived: derive("all", allT, allF) }, daily, campaigns, notes: [] };
  rep.notes = reportNotes(rep);
  return rep;
}

/* ----------------------------------------------------------------- nhận xét tự động (chỉ từ số thật, không dùng AI) */
const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")} đ`;
const pct = (n: number) => `${(n * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;

export function reportNotes(r: Pick<AdsReport, "platforms" | "all" | "campaigns" | "period">): string[] {
  const out: string[] = [];
  if (r.all.totals.spend === 0 && r.all.totals.impressions === 0) {
    const live = r.campaigns.filter((c) => LIVE.includes(c.status));
    out.push(live.length ? `Kỳ ${r.period.label.toLowerCase()} chưa ghi nhận chi phí. Đang bật ${live.length} chiến dịch; số liệu về sau khi nền tảng bắt đầu phân phối (đồng bộ mỗi giờ).` : `Kỳ ${r.period.label.toLowerCase()} chưa có chiến dịch nào chạy, chưa phát sinh chi phí.`);
  }
  for (const p of PLATFORMS) {
    const b = r.platforms[p], n = PLATFORM_LABEL[p];
    if (b.caps.month && b.monthSpend >= 0.8 * b.caps.month) out.push(`${n}: đã chi ${vnd(b.monthSpend)} tháng này, ${pct(b.monthSpend / b.caps.month)} trần ${vnd(b.caps.month)}. Chạm trần hệ thống tự dừng.`);
    if (b.totals.spend === 0) continue;
    if (b.funnel.leads === 0 && b.derived.results === 0) out.push(`${n}: đã chi ${vnd(b.totals.spend)} nhưng chưa có lead hay kết quả nào.`);
    if (p === "google") {
      for (const t of checkGoogleTargets(b.totals, b.funnel, b.derived))
        if (t.status === "chua_dat" && t.value !== null) out.push(`Google: ${t.label} ${t.fmt === "pct" ? pct(t.value) : vnd(t.value)}, chưa đạt mục tiêu ${t.op === ">=" ? "≥" : "≤"} ${t.fmt === "pct" ? pct(t.target) : vnd(t.target)}.`);
    } else {
      if (b.totals.conversions > 0) out.push(`Facebook: ${Math.round(b.totals.conversions)} cuộc trò chuyện mới từ quảng cáo, ${vnd(b.totals.spend / b.totals.conversions)}/cuộc.`);
      if (b.totals.platformLeads > 0) out.push(`Facebook: ${b.totals.platformLeads} lead điền form, ${vnd(b.totals.spend / b.totals.platformLeads)}/lead.`);
    }
    const pv = b.prev.totals.spend;
    if (pv > 0) {
      const ch = (b.totals.spend - pv) / pv;
      if (Math.abs(ch) >= 0.3) out.push(`${n}: chi ${ch > 0 ? "tăng" : "giảm"} ${pct(Math.abs(ch))} so với kỳ trước (${vnd(pv)} → ${vnd(b.totals.spend)}).`);
    }
  }
  for (const c of r.campaigns) if (LIVE.includes(c.status) && c.spend > 0 && c.impressions > 0 && c.clicks === 0 && c.impressions >= 1000) out.push(`${PLATFORM_LABEL[c.platform]} · ${c.name}: ${c.impressions.toLocaleString("vi-VN")} lượt hiển thị nhưng chưa có lượt bấm.`);
  if (r.all.funnel.orders > 0) out.push(`Có ${r.all.funnel.orders} đơn hàng từ khách quảng cáo, doanh thu ${vnd(r.all.funnel.revenue)}${r.all.totals.spend > 0 ? `, ROAS ${(r.all.funnel.revenue / r.all.totals.spend).toLocaleString("vi-VN", { maximumFractionDigits: 2 })}` : ""}.`);
  return out;
}

/* ----------------------------------------------------------------- xuất CSV (mở bằng Excel) */
export function reportCsvRows(r: AdsReport): { columns: string[]; rows: Record<string, unknown>[] } {
  const columns = ["muc", "nen_tang", "ten", "ngay", "chi_vnd", "hien_thi", "luot_bam", "ctr_phan_tram", "cpc_vnd", "chuyen_doi_hoac_tro_chuyen", "lead_form_fb", "lead_crm", "lead_du_dieu_kien", "bao_gia", "don_hang", "doanh_thu_vnd"];
  const r2 = (x: number | null) => (x === null ? "" : Math.round(x));
  const p2 = (x: number | null) => (x === null ? "" : Math.round(x * 10000) / 100);
  const line = (muc: string, nen: string, ten: string, ngay: string, t: Totals, f?: Partial<Funnel>) => {
    const d = derive("all", t, { ...ZERO_FUNNEL, ...f });
    return { muc, nen_tang: nen, ten, ngay, chi_vnd: Math.round(t.spend), hien_thi: t.impressions, luot_bam: t.clicks, ctr_phan_tram: p2(d.ctr), cpc_vnd: r2(d.cpc),
      chuyen_doi_hoac_tro_chuyen: t.conversions, lead_form_fb: t.platformLeads, lead_crm: f?.leads ?? "", lead_du_dieu_kien: f?.qualified ?? "", bao_gia: f?.rfq ?? "", don_hang: f?.orders ?? "", doanh_thu_vnd: f?.revenue ?? "" };
  };
  const ky = `${r.period.from} → ${r.period.to}`;
  const rows: Record<string, unknown>[] = [
    ...PLATFORMS.map((p) => line("Tổng kỳ", PLATFORM_LABEL[p], "", ky, r.platforms[p].totals, r.platforms[p].funnel)),
    line("Tổng kỳ", "Cả hai", "", ky, r.all.totals, r.all.funnel),
    ...r.campaigns.map((c) => line("Chiến dịch", PLATFORM_LABEL[c.platform], c.name, ky, c, { leads: c.leads, qualified: c.qualified })),
    ...r.daily.map((d) => line("Theo ngày", PLATFORM_LABEL[d.platform], "", d.date, d)),
  ];
  return { columns, rows };
}

/* ----------------------------------------------------------------- báo cáo định kỳ: thứ Hai (tuần trước), ngày 1 (tháng trước) */
export type ScheduledKind = "ads_weekly" | "ads_monthly";
/** Kỳ báo cáo đến hạn lúc `now` (sau 07:30 giờ VN). null nếu chưa đến hạn. */
export function duePeriodicReports(now: Date): { kind: ScheduledKind; period: Period; reportDate: string }[] {
  const today = ict(now);
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
  if (hm < "07:30") return [];
  const out: { kind: ScheduledKind; period: Period; reportDate: string }[] = [];
  if (new Date(toUtc(today)).getUTCDay() === 1) out.push({ kind: "ads_weekly", period: periodOf("tuan-truoc", now), reportDate: today });
  if (today.endsWith("-01")) out.push({ kind: "ads_monthly", period: periodOf("thang-truoc", now), reportDate: today });
  return out;
}

export function summaryLine(r: AdsReport): string {
  const g = r.platforms.google, m = r.platforms.meta;
  const fb = [`${m.funnel.leads} lead CRM`, m.totals.platformLeads ? `${m.totals.platformLeads} lead form` : "", m.totals.conversions ? `${Math.round(m.totals.conversions)} cuộc trò chuyện` : ""].filter(Boolean).join(", ");
  return `Google chi ${vnd(g.totals.spend)}, ${g.funnel.leads} lead CRM · Facebook chi ${vnd(m.totals.spend)}, ${fb} · Tổng chi ${vnd(r.all.totals.spend)}${r.all.funnel.orders ? `, ${r.all.funnel.orders} đơn, ${vnd(r.all.funnel.revenue)}` : ""}.`;
}

/** Lập báo cáo định kỳ đến hạn (mỗi kỳ một lần nhờ unique report_type + report_date), báo CEO trong ứng dụng. */
export async function runPeriodicAdsReports(c: PoolClient, orgId: string, now = new Date()): Promise<number> {
  let n = 0;
  for (const due of duePeriodicReports(now)) {
    const exists = (await c.query("select 1 from kmc.reports where report_type = $1 and report_date = $2::date", [due.kind, due.reportDate])).rowCount;
    if (exists) continue;
    const label = due.kind === "ads_weekly" ? `Tuần ${viDate(due.period.from)} – ${viDate(due.period.to)}` : `Tháng ${due.period.from.slice(5, 7)}/${due.period.from.slice(0, 4)}`;
    const rep = await loadAdsReport(c, { ...due.period, key: "tuy-chon", label }, now);
    const ins = await c.query(
      `insert into kmc.reports (org_id, report_type, report_date, data_as_of, body) values ($1,$2,$3::date,$4,$5)
       on conflict (org_id, report_type, report_date) do nothing returning id`, [orgId, due.kind, due.reportDate, rep.lastSync ?? now.toISOString(), JSON.stringify(rep)]);
    if (!ins.rowCount) continue;
    n++;
    const title = `${due.kind === "ads_weekly" ? "Báo cáo quảng cáo tuần" : "Báo cáo quảng cáo tháng"} ${viDate(due.period.from)} – ${viDate(due.period.to)}`;
    await c.query(
      `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
       select $1, u.id, 'ads_report', $2, $3, $4, $5 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = any($6)
       on conflict do nothing`,
      [orgId, title, summaryLine(rep), `/ads/bao-cao?bc=${ins.rows[0].id}`, `${due.kind}:${due.reportDate}`, ["ceo", "marketing"]]);
  }
  return n;
}

/* ----------------------------------------------------------------- chi tiết từng nền tảng */
export type LevelRow = { id: string; name: string; status: string; campaign: string | null; parent: string | null; meta: Record<string, unknown> } & Totals;

/** Số liệu theo cấp (nhóm quảng cáo, mẫu quảng cáo, từ khóa, cụm từ tìm kiếm) trong kỳ, xếp theo chi. */
export async function levelRows(c: PoolClient, p: Platform, level: string, period: Period, limit = 30): Promise<LevelRow[]> {
  return (await c.query(
    `select e.external_id id, e.name, e.status, e.campaign_external_id campaign, e.parent_external_id parent, e.meta,
            coalesce(sum(d.spend_vnd),0) spend, coalesce(sum(d.impressions),0) impr, coalesce(sum(d.clicks),0) clicks,
            coalesce(sum(d.conversions),0) conv, coalesce(sum(d.platform_leads),0) pl
       from kmc.ad_entities e
       left join kmc.ad_daily d on d.platform = e.platform and d.level = e.level and d.external_id = e.external_id and d.date between $3::date and $4::date
      where e.platform = $1 and e.level = $2
      group by 1,2,3,4,5,6
     having $2::text = 'adgroup' or coalesce(sum(d.impressions),0) > 0 or coalesce(sum(d.spend_vnd),0) > 0
      order by coalesce(sum(d.spend_vnd),0) desc, coalesce(sum(d.impressions),0) desc, e.name limit $5`, [p, level, period.from, period.to, limit])).rows.map((r) => ({
    id: r.id, name: r.name, status: r.status, campaign: r.campaign, parent: r.parent, meta: r.meta ?? {},
    spend: num(r.spend), impressions: num(r.impr), clicks: num(r.clicks), conversions: num(r.conv), platformLeads: num(r.pl),
  }));
}

export type RecentLead = { id: string; created_at: Date; name: string | null; company: string | null; province: string | null; segment: string | null; priority: string | null; stage: string; campaign: string | null };
export async function recentLeads(c: PoolClient, p: Platform, period: Period, limit = 15): Promise<RecentLead[]> {
  return (await c.query(
    `select l.id, l.created_at, l.contact_name name, co.legal_name company, l.province, l.segment, l.priority, l.stage, e.name campaign
       from kmc.leads l left join kmc.companies co on co.id = l.company_id
       left join kmc.ad_entities e on e.platform = l.ad_platform and e.level = 'campaign' and e.external_id = l.ad_campaign_external_id
      where not l.is_test and l.ad_platform = $1 and (l.created_at at time zone 'Asia/Ho_Chi_Minh')::date between $2::date and $3::date
      order by l.created_at desc limit $4`, [p, period.from, period.to, limit])).rows;
}

export const STAGE_LABEL: Record<string, string> = {
  new: "Mới", qualifying: "Đang xác minh", qualified: "Đủ điều kiện", assigned: "Đã giao Sales", quoted: "Đã báo giá", sample: "Gửi mẫu",
  negotiating: "Đàm phán", won: "Thành đơn", lost: "Mất", opted_out: "Từ chối liên hệ",
};
export const STATUS_LABEL = (s: string) => (LIVE.includes(s) ? "Đang chạy" : s === "PAUSED" || s === "CAMPAIGN_PAUSED" || s === "ADSET_PAUSED" ? "Tạm dừng" : s === "REMOVED" || s === "DELETED" || s === "ARCHIVED" ? "Đã xóa" : s === "SEEN" ? "—" : s);
export const isLive = (s: string) => LIVE.includes(s);

/** Nhận xét cho trang riêng của một nền tảng: câu "chưa chi" tính theo đúng nền tảng đó. */
export function platformNotes(r: AdsReport, p: Platform): string[] {
  const other = PLATFORM_LABEL[p === "google" ? "meta" : "google"];
  const b = r.platforms[p];
  const out = r.notes.filter((n) => !n.startsWith(other) && !n.startsWith("Kỳ ") && !n.startsWith("Có "));
  if (b.totals.spend === 0) out.unshift(`Kỳ ${r.period.label.toLowerCase()} chưa ghi nhận chi phí ${PLATFORM_LABEL[p]}. ${b.activeCampaigns ? `Đang bật ${b.activeCampaigns} chiến dịch; số liệu về sau khi nền tảng bắt đầu phân phối (đồng bộ mỗi giờ).` : `Chưa có chiến dịch ${PLATFORM_LABEL[p]} nào đang chạy.`}`);
  if (b.funnel.orders > 0) out.push(`Có ${b.funnel.orders} đơn hàng từ khách quảng cáo ${PLATFORM_LABEL[p]}, doanh thu ${vnd(b.funnel.revenue)}.`);
  return out;
}
