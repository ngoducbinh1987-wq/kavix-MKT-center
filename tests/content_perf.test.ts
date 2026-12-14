/* Học từ số liệu từng bài đăng (CEO 14/12/2026): đặc điểm bài, điểm so trung vị, rút bài học, áp dụng, thu hồi, báo cáo tháng. Postgres thật, 0 lần gọi AI. */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf } from "./helpers";
import { featuresOf, scoreUnits, featureFindings, scoreAll, analyzePerformance, performanceLessons, runMonthlyContentReport, syncContentPerformance, median, type UnitInput } from "@/core/performance";
import { promoteLessons } from "@/core/engine/learning";

let orgId: string;
const db = <T,>(f: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ ...ctxOf(orgId), role: "kmc_worker" }, f);

beforeAll(async () => {
  orgId = await resetDb();
  await makeUser(orgId, "ceo@kavix.test", "ceo");
});
afterAll(async () => { vi.unstubAllGlobals(); await closePool(); });

const fbUnit = (text: string, media = "status", at = "2026-12-01T02:00:00Z"): UnitInput => ({ channel: "facebook", external_id: "x", url: null, title: "", published_at: new Date(at), text, media });

describe("Đặc điểm bài (code, không AI)", () => {
  it("web: tiêu đề có số, dạng cách, bảng, ví dụ, mã sản phẩm, độ dài", () => {
    const f = featuresOf({ channel: "website", external_id: "1", url: null, title: "Cách tính sụt áp cáp báo cháy 24V", published_at: new Date(), text: "Ví dụ 1. Cáp F120-KV15S2LZ … " + "chữ ".repeat(1600), html: "<table><tr><td>1</td></tr></table>" });
    expect(f).toMatchObject({ title_number: true, title_howto: true, title_question: false, long_article: true, has_table: true, has_example: true, mentions_product: true, news_topic: false });
  });
  it("facebook: video, mở bằng câu hỏi, hashtag, giờ đăng theo giờ Việt Nam", () => {
    const f = featuresOf(fbUnit("Cáp báo cháy đứt mạch sau 10 phút cháy? Đây là lý do. #KAVIX", "video_inline", "2026-12-01T02:00:00Z"));
    expect(f).toMatchObject({ has_video: true, has_photo: false, opens_question: true, has_hashtag: true, posted_morning: true, long_post: false });
    expect(featuresOf(fbUnit("Nhà máy KAVIX tại Hưng Yên.", "photo", "2026-12-01T12:00:00Z"))).toMatchObject({ posted_morning: false, factory_topic: true, has_photo: true });
  });
});

describe("Điểm so với trung vị", () => {
  it("100 = ngang trung vị; chỉ số thiếu không tính là 0; < 3 bài có số thì bỏ chỉ số đó", () => {
    const s = scoreUnits([
      { id: "a", metrics: { v: 10, c: 1 } }, { id: "b", metrics: { v: 10, c: 1 } }, { id: "c", metrics: { v: 10 } }, { id: "d", metrics: { v: 43 } },
    ], ["v", "c"]);
    expect(s.get("a")).toBe(100);
    expect(s.get("d")).toBe(400); // (43+1)/(10+1) = 4, chỉ số c chỉ có 2 bài → bỏ
    expect(scoreUnits([{ id: "a", metrics: { v: 1 } }], ["v"]).get("a")).toBeNull();
    expect(median([1, 3, 2, 10])).toBe(2.5);
  });
  it("bài học chỉ khi đủ 8 bài, mỗi nhóm ≥ 3, chênh ≥ 30% và nhất quán", () => {
    const mk = (n: number, video: boolean, score: number) => Array.from({ length: n }, (_x, i) => ({ id: `${video}${score}${i}`, score: score + i, features: { has_video: video } }));
    const units = [...mk(4, true, 200), ...mk(5, false, 80)];
    const f = featureFindings("facebook", units);
    expect(f.find((x) => x.key === "has_video")).toMatchObject({ direction: "positive", nWith: 4, nWithout: 5 });
    expect(featureFindings("facebook", units.slice(0, 7))).toEqual([]);
    expect(featureFindings("facebook", [...mk(4, true, 100), ...mk(5, false, 95)]).find((x) => x.key === "has_video")).toBeUndefined();
  });
});

describe("Từ số liệu đến bài học áp dụng và thu hồi (DB)", () => {
  const ins = (ch: string, ext: string, title: string, at: string, features: Record<string, boolean>) => db(async (c) =>
    (await c.query("insert into kmc.content_units (org_id, channel, external_id, url, title, published_at, features) values ($1,$2,$3,$4,$5,$6,$7) returning id", [orgId, ch, ext, `https://www.facebook.com/${ext}`, title, at, JSON.stringify(features)])).rows[0].id as string);
  const life = (unit: string, date: string, m: Record<string, number>) => db(async (c) => { for (const [k, v] of Object.entries(m)) await c.query("insert into kmc.content_metrics (org_id, unit_id, date, metric, value, kind, source_ref) values ($1,$2,$3,$4,$5,'lifetime','test')", [orgId, unit, date, k, v]); });

  it("9 bài Facebook: bài mở bằng câu hỏi tốt hơn rõ → ứng viên → A01 áp dụng → vào lệnh viết bài; bài sau kém → thu hồi", async () => {
    for (let i = 0; i < 9; i++) {
      const q1 = i < 4;
      const id = await ins("facebook", `p${i}`, `Bài ${i}`, `2026-11-${String(i + 1).padStart(2, "0")}T02:00:00Z`, { opens_question: q1, has_video: i % 2 === 0, long_post: false, has_hashtag: true, mentions_product: false, factory_topic: false, has_photo: false, posted_morning: true });
      const big = q1 ? 5 + i : 1;
      await life(id, `2026-11-${String(i + 8).padStart(2, "0")}`, { fb_post_total_media_view_unique: 100 * big, fb_post_clicks: 10 * big, fb_engagement: 5 * big });
    }
    const n = await db((c) => scoreAll(c, orgId, new Date("2026-12-14T03:00:00Z")));
    expect(n).toBeGreaterThanOrEqual(9);
    const r = await db((c) => analyzePerformance(c, orgId));
    expect(r.candidates).toBeGreaterThanOrEqual(1);
    const cand = await q<{ lesson: string; support: number; status: string; actionable: string }>(orgId, "select lesson, support, status, effect->>'actionable' actionable from kmc.lessons where source = 'performance' and effect->>'feature' = 'opens_question'");
    expect(cand[0]).toMatchObject({ status: "candidate", actionable: "true" });
    expect(cand[0].lesson).toMatch(/mở bài bằng một câu hỏi/);
    expect(await db((c) => promoteLessons(c, orgId))).toBeGreaterThanOrEqual(1);
    expect(await db((c) => performanceLessons(c, "facebook"))).toContain(cand[0].lesson);
    // Bài học chỉ báo cáo (giờ đăng, video) không vào lệnh viết bài
    expect((await db((c) => performanceLessons(c, "facebook"))).some((l) => /video|buổi sáng/.test(l))).toBe(false);

    // Sau khi áp dụng: 5 bài mới đều kém → thu hồi
    await q(orgId, "update kmc.lessons set activated_at = '2026-11-20T00:00:00Z' where source = 'performance' and status = 'active'");
    for (let i = 0; i < 5; i++) {
      const id = await ins("facebook", `n${i}`, `Bài mới ${i}`, `2026-11-${21 + i}T02:00:00Z`, { opens_question: false, has_video: false, long_post: false, has_hashtag: true, mentions_product: false, factory_topic: false, has_photo: false, posted_morning: true });
      await life(id, new Date(Date.UTC(2026, 10, 28 + i)).toISOString().slice(0, 10), { fb_post_total_media_view_unique: 10, fb_post_clicks: 0, fb_engagement: 0 });
    }
    await db((c) => scoreAll(c, orgId, new Date("2026-12-14T03:00:00Z")));
    const r2 = await db((c) => analyzePerformance(c, orgId));
    expect(r2.retired).toBeGreaterThanOrEqual(1);
    expect((await q<{ status: string }>(orgId, "select status from kmc.lessons where source = 'performance' and effect->>'feature' = 'opens_question' and lesson like '%mở bài bằng một câu hỏi%'"))[0].status).toBe("retired");
    expect(await db((c) => performanceLessons(c, "facebook"))).not.toContain(cand[0].lesson);
  });

  it("web: chưa đủ ngày hoặc trước ngày GA4 có số → để trống, không tính là 0", async () => {
    await db((c) => c.query("insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'content_perf_cover',$2,'approved','test') on conflict (org_id, key) do update set value = excluded.value", [orgId, JSON.stringify({ gsc: "2026-07-01", ga4: "2026-12-06" })]));
    const old = await ins("website", "w1", "Bài cũ", "2026-08-01T03:00:00Z", {});
    const fresh = await ins("website", "w2", "Bài mới", "2026-12-12T03:00:00Z", {});
    await db((c) => c.query("insert into kmc.content_metrics (org_id, unit_id, date, metric, value, kind, source_ref) values ($1,$2,'2026-08-03','gsc_impressions',40,'daily','t'), ($1,$2,'2026-08-03','gsc_clicks',2,'daily','t')", [orgId, old]));
    await db((c) => scoreAll(c, orgId, new Date("2026-12-14T03:00:00Z")));
    const s = await q<{ unit_id: string; window_days: number; metrics: Record<string, number> }>(orgId, "select unit_id, window_days, metrics from kmc.content_scores where unit_id = any($1)", [[old, fresh]]);
    expect(s.filter((x) => x.unit_id === fresh)).toHaveLength(0);
    const m7 = s.find((x) => x.unit_id === old && x.window_days === 7)!.metrics;
    expect(m7).toMatchObject({ gsc_impressions: 40, gsc_clicks: 2 });
    expect(m7).not.toHaveProperty("ga4_views");
  });

  it("ngày 1 hằng tháng lập báo cáo tháng trước, báo CEO; lập lại không trùng", async () => {
    expect(await db((c) => runMonthlyContentReport(c, orgId, new Date("2026-12-01T03:00:00Z")))).toBe(1);
    expect(await db((c) => runMonthlyContentReport(c, orgId, new Date("2026-12-01T05:00:00Z")))).toBe(0);
    expect(await db((c) => runMonthlyContentReport(c, orgId, new Date("2026-12-02T03:00:00Z")))).toBe(0);
    const rep = await q<{ body: { period: { from: string; to: string }; facebook: { posts: number } } }>(orgId, "select body from kmc.reports where report_type = 'content_monthly'");
    expect(rep[0].body.period).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(rep[0].body.facebook.posts).toBeGreaterThanOrEqual(14);
    expect((await q(orgId, "select 1 from kmc.notifications where kind = 'content_report'")).length).toBe(1);
  });

  it("đọc số: kavix.vn lỗi không làm hỏng phần Facebook; không có mã Facebook thì ghi rõ; ngày 1 lần", async () => {
    vi.stubGlobal("fetch", async () => new Response("lỗi", { status: 503 }));
    const prevFb = process.env.FB_ACCESS_TOKEN; delete process.env.FB_ACCESS_TOKEN;
    try {
      const r = await syncContentPerformance(orgId, { now: new Date("2026-12-14T02:00:00Z") });
      expect(r.ran).toBe(true);
      expect(r.web).toMatch(/lỗi: kavix.vn trả HTTP 503/);
      expect(r.facebook).toBe("chưa có mã truy cập Facebook");
      expect((await syncContentPerformance(orgId, { now: new Date("2026-12-14T05:00:00Z") })).ran).toBe(false);
      expect((await syncContentPerformance(orgId, { now: new Date("2026-12-13T22:00:00Z"), force: false })).ran).toBe(false);
    } finally { vi.unstubAllGlobals(); if (prevFb !== undefined) process.env.FB_ACCESS_TOKEN = prevFb; }
  });
});
