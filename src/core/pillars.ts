/* Hàng rào trụ cột nội dung KAVIX (CEO duyệt 14/12/2026 13:22: "Làm theo hướng này, tỉ lệ là 60/20/20").
   - Mỗi bài web phải gắn đúng 1 dòng sản phẩm và 1 nhóm người đọc. Không gắn được → không viết (trừ chủ đề CEO tự giao).
   - Tỷ lệ chủ đề: 60% F120 + hệ PCCC / 20% CTRL + BMS / 20% HOMESAFE hoặc nhà máy. Tự chọn chủ đề theo trụ cột đang thiếu nhất.
   - Danh sách chủ đề tháng do A01 lập, CEO duyệt. Có danh sách đã duyệt thì lịch viết bài lấy từ đó trước.
   - Nghiên cứu bên ngoài (top Google, đối thủ) chỉ giúp CÁCH viết trong khung đã chọn, không chọn chủ đề mới.
   Chỉ có code, 0 đ AI. */
import type { PoolClient } from "pg";
import { stripAccents, sha256, ictDate } from "@/lib/util";

export type Pillar = "f120" | "ctrl" | "homesafe";
/** Mã bài gắn vào link CTA (utm_content) để lead từ form tính về đúng bài. */
export const articleTag = (keyword: string) => `bai-${stripAccents(keyword).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)}`;
export const PILLARS: Record<Pillar, { label: string; share: number; line: string }> = {
  f120: { label: "F120 — cáp tín hiệu chống cháy, hệ PCCC", share: 0.6, line: "KAVIX F120" },
  ctrl: { label: "CTRL — cáp điều khiển, chống nhiễu, BMS", share: 0.2, line: "KAVIX CTRL" },
  homesafe: { label: "HOMESAFE — dây điện dân dụng chống cháy, hoặc nhà máy", share: 0.2, line: "KAVIX HOMESAFE" },
};
export const PILLAR_ORDER: Pillar[] = ["f120", "ctrl", "homesafe"];

/** Nhóm người đọc được phép (CEO 14/12): nhà thầu PCCC, cơ điện / điện nhẹ / BMS, đại lý. Chủ nhà không phải khách mục tiêu. */
export type ReaderGroup = "nha_thau_pccc" | "co_dien_elv_bms" | "dai_ly";
export const READER_LABEL: Record<ReaderGroup, string> = { nha_thau_pccc: "nhà thầu PCCC", co_dien_elv_bms: "nhà thầu cơ điện / điện nhẹ / BMS", dai_ly: "đại lý, nhà phân phối" };

// Thứ tự quan trọng: dân dụng / nhà máy trước (vì "dây điện chống cháy cho nhà ở" cũng có chữ "chống cháy"), rồi điều khiển, rồi F120/PCCC.
const HOMESAFE_RE = /homesafe|dan dung|nha o|nha pho|can ho|xay nha|chu nha|day dien (chong chay|cho|an toan|silicone)|day dien$|nha may|xuong san xuat|day chuyen|san xuat tai/;
const CTRL_RE = /\bctrl\b|dieu khien|chong nhieu|\bbms\b|rs-?485|\bawg\b|modbus|bacnet|knx|dien nhe|\belv\b|tin hieu dieu khien|cap tin hieu (cho )?bms/;
const F120_RE = /f120|cap tin hieu|day tin hieu|chong chay|chay lan|bao chay|pccc|\bph ?(30|60|90|120)\b|iec 6033[12]|duy tri mach|halogen|lszh|it khoi|loa thong bao|pa\/?va|chiu lua|thoat nan|den exit|su co chay/;

/** Trụ cột của một chủ đề (từ khóa + tiêu đề). null = lệch trụ cột. */
export function classifyPillar(text: string): Pillar | null {
  const s = stripAccents(text.toLowerCase());
  if (HOMESAFE_RE.test(s)) return "homesafe";
  if (CTRL_RE.test(s)) return "ctrl";
  if (F120_RE.test(s)) return "f120";
  return null;
}

/** Nhóm người đọc từ audience của brief + trụ cột. "chu_nha" (chủ nhà) không còn là nhóm mục tiêu → bài HOMESAFE viết cho nhà thầu / đại lý. */
export function readerGroup(audience: string | null | undefined, pillar: Pillar): ReaderGroup {
  if (audience === "dai_ly") return "dai_ly";
  return pillar === "ctrl" ? "co_dien_elv_bms" : pillar === "f120" ? "nha_thau_pccc" : "co_dien_elv_bms";
}

/** Bài web trong 30 ngày (đã viết hoặc đang viết, không tính bài thi / bài hủy) theo trụ cột. */
export async function recentMix(c: PoolClient, days = 30): Promise<Record<Pillar | "off", number>> {
  const rows = (await c.query(
    `select coalesce(i.keyword, '') || ' ' || coalesce(i.title, '') t from kmc.content_items i
      where i.channel = 'website' and i.content_type = 'seo_article' and i.status not in ('cancelled') and i.created_at > now() - make_interval(days => $1)`, [days])).rows as { t: string }[];
  const out: Record<Pillar | "off", number> = { f120: 0, ctrl: 0, homesafe: 0, off: 0 };
  for (const r of rows) out[classifyPillar(r.t) ?? "off"]++;
  return out;
}

/** Trụ cột theo thứ tự cần viết tiếp: thiếu nhiều nhất so với 60/20/20 (tính cả bài sắp viết). */
export function pillarsByDeficit(mix: Record<Pillar | "off", number>): Pillar[] {
  const total = PILLAR_ORDER.reduce((s, p) => s + mix[p], 0) + 1;
  return [...PILLAR_ORDER].sort((a, b) => (mix[a] - PILLARS[a].share * total) - (mix[b] - PILLARS[b].share * total) || PILLARS[b].share - PILLARS[a].share);
}

/* ------------------------------------------------------------------ ngân hàng chủ đề theo trụ cột */
/** Chủ đề kỹ thuật gắn sản phẩm thật, dùng khi Search Console chưa có từ khóa phù hợp. Không có giá, không có chứng nhận chưa có. */
export const TOPIC_BANK: { keyword: string; pillar: Pillar; audience: "nha_thau" | "dai_ly" }[] = [
  { keyword: "cáp tín hiệu chống cháy cho tủ báo cháy địa chỉ", pillar: "f120", audience: "nha_thau" },
  { keyword: "cáp chống cháy cho loa thông báo khẩn PA/VA", pillar: "f120", audience: "nha_thau" },
  { keyword: "IEC 60331-21 là gì: đọc phiếu thử nghiệm cáp chống cháy", pillar: "f120", audience: "nha_thau" },
  { keyword: "cáp chống cháy PH120 và F120 khác nhau thế nào", pillar: "f120", audience: "nha_thau" },
  { keyword: "đi dây cáp báo cháy trong ống và máng: khoảng cách, cách ly", pillar: "f120", audience: "nha_thau" },
  { keyword: "nghiệm thu cáp tín hiệu báo cháy tại công trình", pillar: "f120", audience: "nha_thau" },
  { keyword: "cáp chống cháy cho đèn exit, đèn sự cố", pillar: "f120", audience: "nha_thau" },
  { keyword: "cáp chống cháy cho hệ thống hút khói, tăng áp cầu thang", pillar: "f120", audience: "nha_thau" },
  { keyword: "cách chọn tiết diện cáp tín hiệu báo cháy theo chiều dài tuyến", pillar: "f120", audience: "nha_thau" },
  { keyword: "nhập cáp tín hiệu chống cháy cho đại lý vật tư PCCC", pillar: "f120", audience: "dai_ly" },
  { keyword: "cáp RS-485 cho BMS: chọn cáp xoắn đôi chống nhiễu", pillar: "ctrl", audience: "nha_thau" },
  { keyword: "nối đất lớp chống nhiễu cáp điều khiển: một đầu hay hai đầu", pillar: "ctrl", audience: "nha_thau" },
  { keyword: "cáp điều khiển AWG cho tủ DDC và cảm biến", pillar: "ctrl", audience: "nha_thau" },
  { keyword: "nhiễu tín hiệu BMS do đi chung máng cáp động lực", pillar: "ctrl", audience: "nha_thau" },
  { keyword: "dây điện chống cháy cho căn hộ chung cư: nhà thầu điện cần biết", pillar: "homesafe", audience: "nha_thau" },
  { keyword: "dây điện cách điện silicone chịu nhiệt cho nhà ở", pillar: "homesafe", audience: "nha_thau" },
  { keyword: "kinh doanh dây điện dân dụng chống cháy cho đại lý tỉnh", pillar: "homesafe", audience: "dai_ly" },
  { keyword: "nhà máy cáp KAVIX tại Hưng Yên: quy trình sản xuất cáp chống cháy", pillar: "homesafe", audience: "dai_ly" },
];

/* ------------------------------------------------------------------ kế hoạch chủ đề tháng */
export interface PlanItem { keyword: string; pillar: Pillar; audience: "nha_thau" | "dai_ly"; source: string; used_root?: string | null; used_at?: string | null }
export interface ContentPlan { month: string; status: "pending" | "approved" | "rejected"; approval_id: string | null; items: PlanItem[]; built_at: string; tries: number; rejected_keywords?: string[] }
export const ARTICLES_PER_MONTH = 9; // 2 bài/tuần (thứ Ba, thứ Sáu)

/** Số bài theo trụ cột cho tháng: 60/20/20 của 9 bài → 5/2/2. */
export function planQuota(n = ARTICLES_PER_MONTH): Record<Pillar, number> {
  const q = { f120: Math.round(n * 0.6), ctrl: Math.round(n * 0.2), homesafe: 0 } as Record<Pillar, number>;
  q.homesafe = n - q.f120 - q.ctrl;
  return q;
}

const similar = (a: string, b: string) => {
  const t = (x: string) => new Set(stripAccents(x.toLowerCase()).split(/[^a-z0-9]+/).filter((w) => w.length > 2));
  const A = t(a), B = t(b);
  const inter = [...A].filter((w) => B.has(w)).length;
  return inter / Math.max(1, Math.min(A.size, B.size)) >= 0.7;
};

/** Lập danh sách chủ đề tháng từ dữ liệu thật: từ khóa Search Console đúng trụ cột trước, rồi ngân hàng chủ đề. Không trùng bài đã có. */
export function buildPlanItems(opts: { gscQueries: { query: string; impressions: number; clicks: number; position: number }[]; existing: string[]; rejected?: string[]; quota?: Record<Pillar, number> }): PlanItem[] {
  const quota = opts.quota ?? planQuota();
  const taken = [...opts.existing, ...(opts.rejected ?? [])];
  const items: PlanItem[] = [];
  const free = (k: string) => !taken.some((x) => similar(x, k)) && !items.some((x) => similar(x.keyword, k));
  for (const p of PILLAR_ORDER) {
    const gsc = opts.gscQueries.filter((q) => q.query.trim().split(/\s+/).length >= 2 && !/kavix|heizka|bmt/i.test(q.query) && classifyPillar(q.query) === p)
      .sort((a, b) => b.impressions + b.clicks * 5 - (a.impressions + a.clicks * 5));
    for (const q of gsc) {
      if (items.filter((x) => x.pillar === p).length >= quota[p]) break;
      if (free(q.query)) items.push({ keyword: q.query.trim(), pillar: p, audience: "nha_thau", source: `Search Console: ${q.impressions} lượt hiện, ${q.clicks} lượt bấm, vị trí ${q.position}` });
    }
    for (const t of TOPIC_BANK.filter((x) => x.pillar === p)) {
      if (items.filter((x) => x.pillar === p).length >= quota[p]) break;
      if (free(t.keyword)) items.push({ keyword: t.keyword, pillar: p, audience: t.audience, source: "Ngân hàng chủ đề theo dòng sản phẩm" });
    }
  }
  return items;
}

const monthOf = (d: Date) => ictDate(d).slice(0, 7);
const nextMonth = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`; };

export async function loadPlan(c: PoolClient, month: string): Promise<ContentPlan | null> {
  return ((await c.query("select value from kmc.org_settings where key = $1", [`content_plan:${month}`])).rows[0]?.value ?? null) as ContentPlan | null;
}
async function savePlan(c: PoolClient, orgId: string, p: ContentPlan) {
  await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,$2,$3,'approved','agent:A01')
    on conflict (org_id, key) do update set value = excluded.value, updated_at = now()`, [orgId, `content_plan:${p.month}`, JSON.stringify(p)]);
}

/** A01 lập danh sách chủ đề và gửi CEO duyệt: tháng hiện tại nếu chưa có, tháng sau từ ngày 25. Bị từ chối → lập lại, bỏ chủ đề đã bị từ chối (tối đa 3 lần/tháng). */
export async function ensureContentPlan(c: PoolClient, orgId: string, now = new Date()): Promise<string | null> {
  const cur = monthOf(now);
  const day = Number(ictDate(now).slice(8, 10));
  for (const month of day >= 25 ? [cur, nextMonth(cur)] : [cur]) {
    const plan = await loadPlan(c, month);
    if (plan && (plan.status !== "rejected" || plan.tries >= 3)) continue;
    const gsc = (await c.query("select value from kmc.org_settings where key = 'gsc_top_queries'")).rows[0]?.value as { rows?: { query: string; impressions: number; clicks: number; position: number }[] } | null;
    const existing = (await c.query("select keyword from kmc.content_items where keyword is not null and status <> 'cancelled' and channel = 'website'")).rows.map((r) => r.keyword as string);
    const rejected = [...(plan?.rejected_keywords ?? []), ...(plan?.status === "rejected" ? plan.items.map((x) => x.keyword) : [])];
    // Tháng hiện tại lập giữa chừng: chỉ số bài còn lại (2 bài/tuần).
    const left = month === cur ? Math.max(2, Math.round(((daysIn(month) - day + 1) / 7) * 2)) : ARTICLES_PER_MONTH;
    const items = buildPlanItems({ gscQueries: gsc?.rows ?? [], existing, rejected, quota: planQuota(left) });
    if (!items.length) continue;
    const targetId = uuidFrom(`content_plan:${orgId}:${month}:${(plan?.tries ?? 0) + 1}`);
    const hash = sha256(JSON.stringify(items)).slice(0, 64);
    const summary = `Kế hoạch chủ đề web tháng ${month.slice(5)}/${month.slice(0, 4)}: ${items.length} bài (F120/PCCC ${items.filter((x) => x.pillar === "f120").length}, CTRL/BMS ${items.filter((x) => x.pillar === "ctrl").length}, HOMESAFE/nhà máy ${items.filter((x) => x.pillar === "homesafe").length}) — ${items.map((x) => x.keyword).join("; ")}`;
    const ap = await c.query(
      `insert into kmc.approvals (org_id, action_type, target_type, target_id, artifact_hash, scope, summary, requested_by_agent, expires_at)
       values ($1,'content_plan','campaign',$2,$3,$4,$5,'A01', now() + interval '10 days') returning id`,
      [orgId, targetId, hash, JSON.stringify({ month, items }), summary.slice(0, 2000)]);
    await savePlan(c, orgId, { month, status: "pending", approval_id: ap.rows[0].id, items, built_at: now.toISOString(), tries: (plan?.tries ?? 0) + 1, rejected_keywords: rejected });
    await c.query(`insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
      select $1, u.id, 'approval', $2, $3, '/approvals', $4 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = 'ceo' on conflict do nothing`,
      [orgId, `Duyệt kế hoạch chủ đề web tháng ${month.slice(5)}/${month.slice(0, 4)}`, summary.slice(0, 500), `content_plan:${ap.rows[0].id}`]);
    return ap.rows[0].id as string;
  }
  return null;
}
const daysIn = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); };
const uuidFrom = (s: string) => { const h = sha256(s); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

/** Gọi khi CEO duyệt / từ chối phiếu content_plan. */
export async function onPlanDecision(c: PoolClient, orgId: string, approvalId: string, decision: "approved" | "rejected", note: string) {
  const ap = (await c.query("select scope from kmc.approvals where id = $1", [approvalId])).rows[0];
  const month = String(ap?.scope?.month ?? "");
  const plan = await loadPlan(c, month);
  if (!plan || plan.approval_id !== approvalId) return;
  plan.status = decision;
  if (decision === "rejected") plan.rejected_keywords = [...(plan.rejected_keywords ?? []), ...plan.items.map((x) => x.keyword)];
  await savePlan(c, orgId, { ...plan, ...(note ? { ceo_note: note } : {}) } as ContentPlan);
}

/** Chủ đề kế tiếp cho lịch viết bài: lấy từ danh sách đã duyệt, ưu tiên trụ cột đang thiếu. */
export async function takePlanItem(c: PoolClient, orgId: string, rootId: string, now = new Date()): Promise<PlanItem | null> {
  const plan = await loadPlan(c, monthOf(now));
  if (!plan || plan.status !== "approved") return null;
  const order = pillarsByDeficit(await recentMix(c));
  const free = plan.items.filter((x) => !x.used_root);
  const item = order.map((p) => free.find((x) => x.pillar === p)).find(Boolean) ?? null;
  if (!item) return null;
  item.used_root = rootId; item.used_at = now.toISOString();
  await savePlan(c, orgId, plan);
  return item;
}
