/* V3.1 — nghiên cứu từ khóa bằng DỮ LIỆU THẬT (Google Keyword Planner qua Google Ads API, KeywordPlanIdeaService),
   rồi dựng 4 chiến dịch Search thử nghiệm theo tỷ lệ CEO: 60% mua trực tiếp, 25% sản phẩm/quy cách, 10% thương hiệu, 5% đại lý.
   Không có số liệu thật thì không chọn từ khóa (không dùng lượng tìm kiếm giả định). Chiến dịch luôn tạo ở trạng thái tạm dừng, qua phiếu CEO duyệt. */
import type { PoolClient } from "pg";
import { gadsCall, toVnd, type GadsConfig, type SearchCampaignPlan } from "./google";
import { f120SearchPlan, LANDING_F120, VIETNAM_GEO, VIETNAMESE_LANG } from "./library";

export const RESEARCH_VERSION = "kw-v1-2026-12-10";
export const SEEDS = ["cáp tín hiệu báo cháy", "cáp chống cháy chống nhiễu", "cáp chống cháy 2x1.5", "cáp tín hiệu pccc", "dây tín hiệu báo cháy",
  "cáp báo cháy", "cáp chống cháy", "giá cáp chống cháy", "đại lý cáp chống cháy", "cáp kavix"];
export type Intent = "mua" | "san_pham" | "thuong_hieu" | "dai_ly" | "khac";
export const SPLIT: Record<Exclude<Intent, "khac">, number> = { mua: 0.6, san_pham: 0.25, thuong_hieu: 0.1, dai_ly: 0.05 };

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").toLowerCase();
const OFF = /cap quang|cap mang|cap dong truc|cap dien thoai|tuyen dung|viec lam|mien phi|pdf|luan van|giao trinh|o to|xe may|sac|hdmi|usb|cap treo|camera/;
export function isRelevant(t: string): boolean {
  const p = plain(t);
  if (OFF.test(p)) return false;
  return /kavix|f120/.test(p) || (/(cap|day)/.test(p) && /(chong chay|bao chay|tin hieu|pccc|chong nhieu|60331)/.test(p));
}
export function intentOf(t: string): Intent {
  const p = plain(t);
  if (/kavix|f120/.test(p)) return "thuong_hieu";
  if (/dai ly|phan phoi|\bsi\b|ban buon|nha phan phoi/.test(p)) return "dai_ly";
  if (/gia|bao gia|mua|ban|nha cung cap|cung cap|o dau|tphcm|ha noi|cong ty/.test(p)) return "mua";
  if (/\d\s*x\s*\d|mm2|mm²|chong nhieu|tin hieu|bao chay|pccc|chong chay/.test(p)) return "san_pham";
  return "khac";
}

export interface Idea { text: string; avg: number | null; competition: string | null; ci: number | null; low: number | null; high: number | null }
export async function keywordIdeas(cfg: GadsConfig, seeds: string[], f: typeof fetch = fetch): Promise<Idea[]> {
  type R = { results?: { text: string; keywordIdeaMetrics?: { avgMonthlySearches?: string; competition?: string; competitionIndex?: string; lowTopOfPageBidMicros?: string; highTopOfPageBidMicros?: string } }[]; nextPageToken?: string };
  const out: Idea[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < 5; i++) {
    const r = await gadsCall<R>(cfg, ":generateKeywordIdeas", {
      language: VIETNAMESE_LANG, geoTargetConstants: [VIETNAM_GEO], keywordPlanNetwork: "GOOGLE_SEARCH", includeAdultKeywords: false,
      keywordSeed: { keywords: seeds.slice(0, 20) }, ...(pageToken ? { pageToken } : {}),
    }, f);
    for (const x of r.results ?? []) {
      const m = x.keywordIdeaMetrics ?? {};
      out.push({ text: x.text.trim().toLowerCase().slice(0, 120), avg: m.avgMonthlySearches != null ? Number(m.avgMonthlySearches) : null, competition: m.competition ?? null,
        ci: m.competitionIndex != null ? Number(m.competitionIndex) : null, low: m.lowTopOfPageBidMicros ? toVnd(m.lowTopOfPageBidMicros) : null, high: m.highTopOfPageBidMicros ? toVnd(m.highTopOfPageBidMicros) : null });
    }
    pageToken = r.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

export async function saveIdeas(c: PoolClient, orgId: string, ideas: Idea[]) {
  for (const k of ideas) await c.query(
    `insert into kmc.keyword_ideas (org_id, text, avg_monthly_searches, competition, competition_index, low_bid_vnd, high_bid_vnd, intent, relevant, seed, fetched_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
     on conflict (org_id, text) do update set avg_monthly_searches = excluded.avg_monthly_searches, competition = excluded.competition, competition_index = excluded.competition_index,
       low_bid_vnd = excluded.low_bid_vnd, high_bid_vnd = excluded.high_bid_vnd, intent = excluded.intent, relevant = excluded.relevant, fetched_at = now()`,
    [orgId, k.text, k.avg, k.competition, k.ci, k.low, k.high, intentOf(k.text), isRelevant(k.text), RESEARCH_VERSION]);
  return ideas.length;
}

const NAMES: Record<Exclude<Intent, "khac">, string> = { mua: "Mua trực tiếp", san_pham: "Sản phẩm & quy cách", thuong_hieu: "Thương hiệu KAVIX", dai_ly: "Phát triển đại lý" };
const CODE: Record<Exclude<Intent, "khac">, string> = { mua: "mua", san_pham: "sanpham", thuong_hieu: "thuonghieu", dai_ly: "daily" };

/** Dựng 4 chiến dịch từ từ khóa thật (≥ 10 lượt tìm/tháng; thương hiệu nhận cả khi ít). Giá thầu tối đa = trung vị "giá đầu trang cao" của nhóm, kẹp 2.000–15.000 đ. */
export function trialPlans(rows: { text: string; avg: number | null; high: number | null; intent: Intent; relevant: boolean }[], dailyTotal = 100_000) {
  const base = f120SearchPlan();
  const copy = base.adGroups[0];
  const plans: { intent: Exclude<Intent, "khac">; plan: SearchCampaignPlan; volume: number; skipped?: string }[] = [];
  for (const intent of Object.keys(SPLIT) as Exclude<Intent, "khac">[]) {
    const kws = rows.filter((r) => r.relevant && r.intent === intent && (intent === "thuong_hieu" || (r.avg ?? 0) >= 10))
      .sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0)).slice(0, 15);
    const budget = Math.round(dailyTotal * SPLIT[intent] / 1000) * 1000;
    if (!kws.length) { plans.push({ intent, plan: { ...base, name: `KAVIX — ${NAMES[intent]} — Search`, dailyBudgetVnd: budget, adGroups: [] }, volume: 0, skipped: "Không có từ khóa đủ dữ liệu thật" }); continue; }
    const bids = kws.map((k) => k.high).filter((x): x is number => x != null).sort((a, b) => a - b);
    const cpc = Math.min(15_000, Math.max(2_000, Math.round((bids.length ? bids[Math.floor(bids.length / 2)] : 6_000) / 500) * 500));
    plans.push({
      intent, volume: kws.reduce((s, k) => s + (k.avg ?? 0), 0),
      plan: {
        ...base, name: `KAVIX — ${NAMES[intent]} — Search`, dailyBudgetVnd: budget, maxCpcVnd: cpc,
        finalUrl: LANDING_F120,
        finalUrlSuffix: `utm_source=google&utm_medium=cpc&utm_campaign=kavix-${CODE[intent]}&utm_id={campaignid}`,
        adGroups: [{ ...copy, name: NAMES[intent], keywords: kws.map((k) => ({ text: k.text, match: "PHRASE" as const })) }],
      },
    });
  }
  return plans;
}

/** Chạy mỗi 7 ngày khi Google Ads API đã kết nối: lấy ý tưởng từ khóa thật, lưu, rồi chuẩn bị 4 phiếu tạo chiến dịch (chỉ 1 lần, khi chưa có). */
export async function researchAndPrepare(c: PoolClient, orgId: string, cfg: GadsConfig, deps: { ideas?: typeof keywordIdeas; propose: (plan: SearchCampaignPlan, reason: string) => Promise<unknown> }, now = new Date()) {
  const last = (await c.query("select value from kmc.org_settings where key = 'kw_research_last'")).rows[0]?.value as { at?: string; error?: string | null } | undefined;
  // Thành công: 7 ngày/lần. Lỗi (vd. Google chưa cấp quyền Basic): thử lại sau 6 giờ.
  if (last?.at && now.getTime() - new Date(last.at).getTime() < (last.error ? 6 * 3600_000 : 7 * 86400_000)) return { ran: false };
  let ideas: Idea[] = [], error: string | null = null;
  try { ideas = await (deps.ideas ?? keywordIdeas)(cfg, SEEDS); await saveIdeas(c, orgId, ideas); } catch (e) { error = (e as Error).message.slice(0, 300); }
  const rows = (await c.query("select text, avg_monthly_searches avg, high_bid_vnd::float high, intent, relevant from kmc.keyword_ideas")).rows;
  const plans = error ? [] : trialPlans(rows);
  let proposed = 0;
  const exists = (await c.query("select 1 from kmc.ad_actions where kind = 'create_campaign' and payload->>'name' like 'KAVIX — Mua trực tiếp%' and status in ('proposed','approved','executed') limit 1")).rowCount;
  if (!exists) for (const p of plans) {
    if (p.skipped) continue;
    await deps.propose(p.plan, `Thử nghiệm 7 ngày, 100.000 đ/ngày chia 60/25/10/5 — "${p.plan.name}": ${p.plan.dailyBudgetVnd.toLocaleString("vi-VN")} đ/ngày, ${p.plan.adGroups[0].keywords.length} từ khóa thật (Keyword Planner, tổng ${p.volume.toLocaleString("vi-VN")} lượt tìm/tháng), giá tối đa ${p.plan.maxCpcVnd.toLocaleString("vi-VN")} đ. Tạo ở trạng thái tạm dừng. Bật chạy cần duyệt lần 2 và nâng trần Google ngày lên 100.000 đ.`);
    proposed++;
  }
  await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'kw_research_last',$2,'approved','system:ads-research')
                 on conflict (org_id, key) do update set value = excluded.value, updated_at = now()`,
    [orgId, JSON.stringify({ at: now.toISOString(), ideas: ideas.length, relevant: rows.filter((r) => r.relevant).length, proposed, skipped: plans.filter((p) => p.skipped).map((p) => p.intent), error, version: RESEARCH_VERSION })]);
  return { ran: true, ideas: ideas.length, proposed, error };
}
