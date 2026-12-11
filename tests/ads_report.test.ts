/* Theo dõi & báo cáo quảng cáo Google / Facebook (CEO 11/12/2026 13:34). Postgres thật, dữ liệu kiểm thử ghi thẳng vào bảng. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, asDefiner } from "./helpers";
import { periodOf, previousPeriod, derive, checkGoogleTargets, reportNotes, loadAdsReport, reportCsvRows, platformNotes, duePeriodicReports, runPeriodicAdsReports, levelRows, ZERO_FUNNEL, ZERO_TOTALS } from "@/v31/ads/report";

describe("kỳ báo cáo (giờ Việt Nam)", () => {
  const now = new Date("2026-12-11T06:00:00Z"); // thứ Sáu 11/12/2026 13:00 VN
  it("các kỳ nhanh", () => {
    expect(periodOf("hom-nay", now)).toMatchObject({ from: "2026-12-11", to: "2026-12-11", days: 1 });
    expect(periodOf("hom-qua", now)).toMatchObject({ from: "2026-12-10", to: "2026-12-10" });
    expect(periodOf(undefined, now)).toMatchObject({ key: "7-ngay", from: "2026-12-05", to: "2026-12-11", days: 7 });
    expect(periodOf("tuan-truoc", now)).toMatchObject({ from: "2026-11-30", to: "2026-12-06", days: 7 });
    expect(periodOf("thang-nay", now)).toMatchObject({ from: "2026-12-01", to: "2026-12-11" });
    expect(periodOf("thang-truoc", now)).toMatchObject({ from: "2026-11-01", to: "2026-11-30", days: 30 });
    expect(periodOf("30-ngay", now)).toMatchObject({ from: "2026-11-12", to: "2026-12-11", days: 30 });
  });
  it("23:30 VN vẫn tính là ngày VN", () => {
    expect(periodOf("hom-nay", new Date("2026-12-11T16:30:00Z")).from).toBe("2026-12-11");
    expect(periodOf("hom-nay", new Date("2026-12-11T17:30:00Z")).from).toBe("2026-12-12");
  });
  it("khoảng tự chọn: đảo ngày, chặn tương lai, tối đa 366 ngày, bỏ chuỗi sai", () => {
    expect(periodOf("x", now, { from: "2026-12-09", to: "2026-12-01" })).toMatchObject({ key: "tuy-chon", from: "2026-12-01", to: "2026-12-09" });
    expect(periodOf("x", now, { from: "2026-12-01", to: "2027-01-31" }).to).toBe("2026-12-11");
    expect(periodOf("x", now, { from: "2020-01-01", to: "2026-12-11" }).days).toBe(366);
    expect(periodOf("7-ngay", now, { from: "2026-12-01'--", to: "2026-12-05" }).key).toBe("7-ngay");
  });
  it("kỳ trước cùng độ dài", () => {
    expect(previousPeriod(periodOf("7-ngay", now))).toMatchObject({ from: "2026-11-28", to: "2026-12-04", days: 7 });
  });
  it("báo cáo định kỳ: thứ Hai 07:30 (tuần trước), ngày 1 (tháng trước)", () => {
    expect(duePeriodicReports(new Date("2026-12-14T00:00:00Z"))).toEqual([]); // thứ Hai 07:00 VN — chưa đến giờ
    const mon = duePeriodicReports(new Date("2026-12-14T01:00:00Z"));
    expect(mon.map((x) => [x.kind, x.period.from, x.period.to])).toEqual([["ads_weekly", "2026-12-07", "2026-12-13"]]);
    const first = duePeriodicReports(new Date("2027-02-01T02:00:00Z")); // thứ Hai 01/02/2027
    expect(first.map((x) => [x.kind, x.period.from, x.period.to])).toEqual([["ads_weekly", "2027-01-25", "2027-01-31"], ["ads_monthly", "2027-01-01", "2027-01-31"]]);
    expect(duePeriodicReports(now)).toEqual([]);
  });
});

describe("chỉ số và mục tiêu — không chia cho 0, không đoán", () => {
  it("chưa có số → null", () => {
    const d = derive("google", ZERO_TOTALS, ZERO_FUNNEL);
    expect([d.ctr, d.cpc, d.costPerQualified, d.roas, d.qualifiedRate]).toEqual([null, null, null, null, null]);
    expect(checkGoogleTargets(ZERO_TOTALS, ZERO_FUNNEL, d).every((t) => t.status === "chua_du_so")).toBe(true);
  });
  it("Google: tính đúng và chấm mục tiêu", () => {
    const t = { spend: 1_200_000, impressions: 2000, clicks: 100, conversions: 6, platformLeads: 0 };
    const f = { leads: 8, qualified: 6, rfq: 3, won: 1, orders: 1, revenue: 6_000_000 };
    const d = derive("google", t, f);
    expect(d.ctr).toBeCloseTo(0.05); expect(d.cpc).toBe(12000); expect(d.costPerQualified).toBe(200000); expect(d.roas).toBe(5); expect(d.leadPerClick).toBeCloseTo(0.08);
    const m = Object.fromEntries(checkGoogleTargets(t, f, d).map((x) => [x.label, x.status]));
    expect(m).toEqual({ CTR: "chua_dat", "Lead / lượt bấm": "dat", "Chi / lead đủ điều kiện": "chua_dat", "Tỷ lệ lead đủ điều kiện": "dat" });
  });
  it("Facebook: kết quả = lead form + cuộc trò chuyện", () => {
    const d = derive("meta", { spend: 75000, impressions: 5000, clicks: 40, conversions: 3, platformLeads: 2 }, ZERO_FUNNEL);
    expect(d.results).toBe(5); expect(d.costPerResult).toBe(15000); expect(d.cpm).toBe(15000);
  });
});

let org = "";
const now = new Date("2026-12-14T01:05:00Z"); // thứ Hai 14/12/2026 08:05 VN
const ins = (sql: string, args: unknown[]) => asDefiner((c) => c.query(sql, args));

beforeAll(async () => {
  org = await resetDb();
  await makeUser(org, "ceo@rep.test", "ceo", { salesLead: true });
  await makeUser(org, "mkt@rep.test", "marketing");
  await ins(`insert into kmc.ad_entities (org_id, platform, level, external_id, campaign_external_id, name, status, meta) values
    ($1,'google','campaign','g1','g1','G Search','ENABLED','{"daily_budget_vnd":100000}'),
    ($1,'meta','campaign','m1','m1','M Tin nhắn','ACTIVE','{"objective":"OUTCOME_ENGAGEMENT","daily_budget_vnd":null}'),
    ($1,'meta','adgroup','a1','m1','M Tin nhắn — Tệp data','ACTIVE','{"daily_budget_vnd":26000}'),
    ($1,'meta','adgroup','a2','m1','M Tin nhắn — Tương tự 1%','ACTIVE','{"daily_budget_vnd":49000}'),
    ($1,'google','keyword','k1','g1','cáp chống cháy','ENABLED','{"match":"PHRASE"}')`, [org]);
  await ins(`insert into kmc.ad_daily (org_id, platform, level, external_id, date, spend_vnd, impressions, clicks, conversions, platform_leads) values
    ($1,'google','campaign','g1','2026-12-07',100000,800,40,2,0), ($1,'google','campaign','g1','2026-12-08',90000,700,30,1,0),
    ($1,'meta','campaign','m1','2026-12-08',75000,6000,50,4,0), ($1,'meta','campaign','m1','2026-12-13',70000,5000,30,2,1),
    ($1,'meta','campaign','m1','2026-12-01',50000,3000,10,1,0),
    ($1,'meta','adgroup','a1','2026-12-08',25000,2000,20,2,0),
    ($1,'google','keyword','k1','2026-12-07',100000,800,40,2,0)`, [org]);
  await ins(`insert into kmc.leads (org_id, source, ad_platform, ad_campaign_external_id, stage, created_at, contact_name) values
    ($1,'google_ads','google','g1','qualified','2026-12-08T03:00:00Z','A'), ($1,'google_ads','google','g1','new','2026-12-09T03:00:00Z','B'),
    ($1,'facebook','meta','m1','won','2026-12-10T03:00:00Z','C'), ($1,'google_ads','google','g1','won','2026-12-14T03:00:00Z','Ngoài kỳ')`, [org]);
  await ins(`update kmc.leads set is_test = true where contact_name = 'B'`, []);
});
afterAll(() => closePool());

const run = <T,>(f: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId: org, actor: "system:test", role: "kmc_worker" }, f);

describe("tải báo cáo từ số thật", () => {
  it("tổng, phễu, theo ngày, chiến dịch đúng kỳ (07–13/12)", async () => {
    const r = await run((c) => loadAdsReport(c, periodOf("tuan-truoc", now), now));
    expect(r.period).toMatchObject({ from: "2026-12-07", to: "2026-12-13" });
    expect(r.platforms.google.totals).toEqual({ spend: 190000, impressions: 1500, clicks: 70, conversions: 3, platformLeads: 0 });
    expect(r.platforms.meta.totals).toEqual({ spend: 145000, impressions: 11000, clicks: 80, conversions: 6, platformLeads: 1 });
    expect(r.platforms.google.funnel).toMatchObject({ leads: 1, qualified: 1 }); // lead thử và lead ngoài kỳ không tính
    expect(r.platforms.meta.funnel).toMatchObject({ leads: 1, qualified: 1, won: 1, rfq: 1 });
    expect(r.all.totals.spend).toBe(335000);
    expect(r.daily).toHaveLength(14);
    expect(r.daily.find((d) => d.date === "2026-12-09" && d.platform === "google")?.spend).toBe(0);
    expect(r.platforms.meta.prev.totals.spend).toBe(50000);
    const m1 = r.campaigns.find((c) => c.id === "m1")!;
    expect(m1.daily).toBe(75000); // Meta đặt ngân sách ở nhóm quảng cáo → cộng các nhóm đang chạy
    expect(m1).toMatchObject({ spend: 145000, conversions: 6, leads: 1 });
    expect(r.platforms.google.activeCampaigns).toBe(1);
    expect(r.notes.some((n) => n.startsWith("Facebook: 6 cuộc trò chuyện"))).toBe(true);
    expect(r.notes.some((n) => n.includes("chi tăng") && n.startsWith("Facebook"))).toBe(true);
    expect(platformNotes(r, "google").some((n) => n.startsWith("Facebook"))).toBe(false);
    expect(platformNotes({ ...r, platforms: { ...r.platforms, google: { ...r.platforms.google, totals: { ...r.platforms.google.totals, spend: 0 }, activeCampaigns: 0 } } }, "google")[0]).toContain("Chưa có chiến dịch Google nào đang chạy");
    const { columns, rows } = reportCsvRows(r);
    expect(columns[0]).toBe("muc");
    expect(rows.filter((x) => x.muc === "Theo ngày")).toHaveLength(14);
    expect(rows.find((x) => x.muc === "Tổng kỳ" && x.nen_tang === "Cả hai")).toMatchObject({ chi_vnd: 335000, lead_crm: 2 });
  });
  it("cấp nhóm quảng cáo hiện cả nhóm chưa chi; từ khóa chỉ hiện khi có số", async () => {
    const p = periodOf("tuan-truoc", now);
    const adsets = await run((c) => levelRows(c, "meta", "adgroup", p));
    expect(adsets.map((a) => [a.id, a.spend])).toEqual([["a1", 25000], ["a2", 0]]);
    expect((await run((c) => levelRows(c, "google", "keyword", p))).map((k) => k.name)).toEqual(["cáp chống cháy"]);
    expect(await run((c) => levelRows(c, "google", "keyword", periodOf("hom-qua", new Date("2026-12-02T05:00:00Z"))))).toEqual([]);
  });
  it("chưa có chi → nhận xét nói rõ, không bịa số", () => {
    const notes = reportNotes({ period: { key: "hom-nay", label: "Hôm nay", from: "2026-12-11", to: "2026-12-11", days: 1 }, campaigns: [],
      all: { totals: ZERO_TOTALS, funnel: ZERO_FUNNEL, derived: derive("all", ZERO_TOTALS, ZERO_FUNNEL) },
      platforms: { google: { totals: ZERO_TOTALS, funnel: ZERO_FUNNEL, derived: derive("google", ZERO_TOTALS, ZERO_FUNNEL), prev: { totals: ZERO_TOTALS, funnel: ZERO_FUNNEL, derived: derive("google", ZERO_TOTALS, ZERO_FUNNEL) }, caps: { day: null, month: null }, monthSpend: 0, activeCampaigns: 0 },
        meta: { totals: ZERO_TOTALS, funnel: ZERO_FUNNEL, derived: derive("meta", ZERO_TOTALS, ZERO_FUNNEL), prev: { totals: ZERO_TOTALS, funnel: ZERO_FUNNEL, derived: derive("meta", ZERO_TOTALS, ZERO_FUNNEL) }, caps: { day: null, month: 1_000_000 }, monthSpend: 900_000, activeCampaigns: 0 } } });
    expect(notes[0]).toContain("chưa có chiến dịch nào chạy");
    expect(notes.some((n) => n.startsWith("Facebook: đã chi 900.000 đ tháng này, 90%"))).toBe(true);
  });
});

describe("báo cáo định kỳ", () => {
  it("thứ Hai 08:05: lập 1 báo cáo tuần, báo CEO + Marketing, chạy lại không lập trùng", async () => {
    expect(await run((c) => runPeriodicAdsReports(c, org, now))).toBe(1);
    expect(await run((c) => runPeriodicAdsReports(c, org, now))).toBe(0);
    const rep = (await asDefiner((c) => c.query("select report_type, report_date::text d, body from kmc.reports where report_type like 'ads_%'"))).rows;
    expect(rep).toHaveLength(1);
    expect(rep[0]).toMatchObject({ report_type: "ads_weekly", d: "2026-12-14" });
    expect(rep[0].body.period).toMatchObject({ from: "2026-12-07", to: "2026-12-13", label: "Tuần 07/12/2026 – 13/12/2026" });
    const n = (await asDefiner((c) => c.query("select u.role, n.title, n.body, n.link from kmc.notifications n join kmc.users u on u.id = n.user_id where n.kind = 'ads_report' order by u.role"))).rows;
    expect(n.map((x) => x.role)).toEqual(["ceo", "marketing"]);
    expect(n[0].title).toBe("Báo cáo quảng cáo tuần 07/12/2026 – 13/12/2026");
    expect(n[0].body).toContain("Google chi 190.000 đ, 1 lead CRM");
    expect(n[0].link).toMatch(/^\/ads\/bao-cao\?bc=[0-9a-f-]{36}$/);
  });
});
