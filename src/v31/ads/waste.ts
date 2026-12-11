/* V3.1 — phát hiện chi lãng phí bằng luật (0 đồng AI), tối ưu theo lead thật trong CRM chứ không theo lượt bấm.
   Luật waste-v1: trong 14 ngày, đối tượng tiêu ≥ ngưỡng mà 0 chuyển đổi trên nền tảng VÀ 0 lead CRM gắn với nó
     - Google cụm tìm kiếm   → thêm từ khóa phủ định (khớp chính xác) ở chiến dịch
     - Google từ khóa         → đề xuất CMO xem lại (không tự dừng từ khóa đang có)
     - Meta quảng cáo         → tạm dừng quảng cáo
   Ngưỡng = max(300.000 đ, 3 × CPL mục tiêu của chiến dịch nếu có). Giảm chi nên được làm ngay; mọi lệnh đều có nhật ký. */
import type { PoolClient } from "pg";
import { proposeAdAction, ictDate } from "./guard";

export const WASTE_RULE_VERSION = "waste-v1-2026-12-10";
export interface WasteRow { platform: "google" | "meta"; level: string; id: string; name: string; campaign: string | null; spend: number; conversions: number; platformLeads: number; crmLeads: number; targetCpl: number | null }
export interface WasteFinding { row: WasteRow; threshold: number; action: "add_negative_keyword" | "pause" | "review"; reason: string }

/** Cụm tìm kiếm có chứa từ sản phẩm của mình thì không tự phủ định (để CMO xem). */
const OWN = /cap|day|kavix|pccc|bao chay|chong chay|tin hieu|chong nhieu|f120|60331/;
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").toLowerCase();

export function findWaste(rows: WasteRow[], minVnd = 300_000): WasteFinding[] {
  const out: WasteFinding[] = [];
  for (const r of rows) {
    const threshold = Math.max(minVnd, r.targetCpl ? 3 * r.targetCpl : 0);
    if (r.spend < threshold || r.conversions > 0 || r.platformLeads > 0 || r.crmLeads > 0) continue;
    const base = `${Math.round(r.spend).toLocaleString("vi-VN")} đ trong 14 ngày, 0 chuyển đổi, 0 lead CRM (ngưỡng ${threshold.toLocaleString("vi-VN")} đ)`;
    if (r.platform === "google" && r.level === "search_term") {
      out.push(OWN.test(plain(r.name))
        ? { row: r, threshold, action: "review", reason: `Cụm tìm kiếm "${r.name}" có từ sản phẩm nhưng ${base} — CMO xem lại trang đích/giá thầu` }
        : { row: r, threshold, action: "add_negative_keyword", reason: `Cụm tìm kiếm "${r.name}": ${base} — thêm phủ định` });
    } else if (r.platform === "google" && r.level === "keyword") out.push({ row: r, threshold, action: "review", reason: `Từ khóa "${r.name}": ${base} — CMO xem lại` });
    else if (r.platform === "meta" && r.level === "ad") out.push({ row: r, threshold, action: "pause", reason: `Quảng cáo Meta "${r.name}": ${base} — tạm dừng` });
  }
  return out;
}

export async function wasteRows(c: PoolClient, now = new Date()): Promise<WasteRow[]> {
  const from = ictDate(new Date(now.getTime() - 14 * 86400_000));
  return (await c.query(
    `select e.platform, e.level, e.external_id id, e.name, e.campaign_external_id campaign,
            sum(d.spend_vnd)::float spend, sum(d.conversions)::float conversions, sum(d.platform_leads)::int platform_leads,
            (select count(*) from kmc.leads l where not l.is_test and l.ad_platform = e.platform and l.ad_campaign_external_id = e.campaign_external_id
               and l.created_at >= $1::date)::int crm_campaign_leads,
            (select k.target_cpl_vnd from kmc.campaigns k where k.utm_campaign is not null and k.utm_campaign = e.campaign_external_id limit 1)::float target_cpl
       from kmc.ad_entities e join kmc.ad_daily d on d.org_id = e.org_id and d.platform = e.platform and d.level = e.level and d.external_id = e.external_id
      where d.date >= $1::date and e.level in ('search_term','keyword','ad')
      group by e.platform, e.level, e.external_id, e.name, e.campaign_external_id`, [from])).rows
    // Lead CRM chỉ gắn được tới mức chiến dịch → chỉ coi là "0 lead" khi cả chiến dịch không có lead nào.
    .map((r) => ({ platform: r.platform, level: r.level, id: r.id, name: r.name, campaign: r.campaign, spend: r.spend, conversions: r.conversions, platformLeads: r.platform_leads, crmLeads: r.crm_campaign_leads, targetCpl: r.target_cpl }));
}

/** Ghi đề xuất cho các phát hiện. Phủ định / tạm dừng là giảm chi → chạy ngay ở bước thực thi; "review" giao CMO. */
export async function proposeWaste(c: PoolClient, orgId: string, now = new Date()) {
  const found = findWaste(await wasteRows(c, now));
  let proposed = 0, review = 0;
  for (const w of found) {
    if (w.action === "review") {
      await c.query(`insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
                     select $1, u.id, 'plan_proposals', $2, $3, '/automation', $4 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('ceo','admin') on conflict do nothing`,
        [orgId, "Quảng cáo cần xem lại", w.reason, `waste:${w.row.platform}:${w.row.id}:${ictDate(now).slice(0, 7)}`]);
      review++;
      continue;
    }
    const target = w.action === "pause" ? w.row.id : w.row.campaign;
    if (!target) continue;
    await proposeAdAction(c, orgId, { platform: w.row.platform, kind: w.action, target, payload: w.action === "add_negative_keyword" ? { text: w.row.name } : {},
      reason: `${w.reason} [${WASTE_RULE_VERSION}]`, by: "agent:P7" });
    proposed++;
  }
  return { found: found.length, proposed, review };
}

/* Luật msg-v1 (CEO 11/12/2026: KMC theo dõi, đánh giá, tối ưu chi phí quảng cáo tin nhắn). Chạy 1 lần/ngày, 0 đồng AI.
   Xét mẫu quảng cáo Meta thuộc chiến dịch mục tiêu "Tin nhắn" (OUTCOME_ENGAGEMENT), 7 ngày gần nhất:
     A. tiêu ≥ 150.000 đ mà 0 cuộc trò chuyện → tạm dừng mẫu
     B. chi phí / cuộc trò chuyện > 2 × mẫu tốt nhất cùng nhóm (mẫu tốt nhất có ≥ 3 cuộc), mẫu này đã tiêu ≥ 150.000 đ → tạm dừng mẫu
   Không bao giờ dừng mẫu cuối cùng còn chạy của một nhóm. Dừng xong báo CEO để thay mẫu mới (bài viết mới). */
export const MSG_RULE_VERSION = "msg-v1-2026-12-11";
export interface MsgRow { id: string; name: string; adset: string; spend: number; conversations: number; paused: boolean }
export interface MsgFinding { row: MsgRow; reason: string }

export function findMessagingWaste(rows: MsgRow[], minVnd = 150_000): MsgFinding[] {
  const out: MsgFinding[] = [];
  const bySet = new Map<string, MsgRow[]>();
  for (const r of rows) bySet.set(r.adset, [...(bySet.get(r.adset) ?? []), r]);
  for (const ads of bySet.values()) {
    const live = ads.filter((a) => !a.paused);
    const best = live.filter((a) => a.conversations >= 3).sort((a, b) => a.spend / a.conversations - b.spend / b.conversations)[0];
    let left = live.length;
    for (const a of live.sort((x, y) => y.spend - x.spend)) {
      if (left <= 1) break;
      const vnd = (n: number) => Math.round(n).toLocaleString("vi-VN");
      if (a.spend >= minVnd && a.conversations === 0) {
        out.push({ row: a, reason: `Mẫu "${a.name}": ${vnd(a.spend)} đ trong 7 ngày, 0 cuộc trò chuyện — tạm dừng` }); left--; continue;
      }
      if (best && a !== best && a.conversations > 0 && a.spend >= minVnd) {
        const cpc = a.spend / a.conversations, ref = best.spend / best.conversations;
        if (cpc > 2 * ref) { out.push({ row: a, reason: `Mẫu "${a.name}": ${vnd(cpc)} đ/cuộc trò chuyện, gấp ${(cpc / ref).toFixed(1)} lần mẫu tốt nhất "${best.name}" (${vnd(ref)} đ) — tạm dừng` }); left--; }
      }
    }
  }
  return out;
}

export async function proposeMessagingWaste(c: PoolClient, orgId: string, now = new Date()) {
  const from = ictDate(new Date(now.getTime() - 7 * 86400_000));
  const rows: MsgRow[] = (await c.query(
    `select e.external_id id, e.name, e.parent_external_id adset, coalesce(sum(d.spend_vnd),0)::float spend, coalesce(sum(d.conversions),0)::float conversations,
            exists (select 1 from kmc.ad_actions a where a.platform = 'meta' and a.kind = 'pause' and a.target_external_id = e.external_id and a.status in ('proposed','approved','executed')) paused
       from kmc.ad_entities e
       join kmc.ad_entities k on k.platform = 'meta' and k.level = 'campaign' and k.external_id = e.campaign_external_id and k.meta->>'objective' = 'OUTCOME_ENGAGEMENT'
       left join kmc.ad_daily d on d.org_id = e.org_id and d.platform = 'meta' and d.level = 'ad' and d.external_id = e.external_id and d.date >= $1::date
      where e.platform = 'meta' and e.level = 'ad' and e.parent_external_id is not null
      group by e.external_id, e.name, e.parent_external_id`, [from])).rows;
  const found = findMessagingWaste(rows);
  for (const w of found) {
    await proposeAdAction(c, orgId, { platform: "meta", kind: "pause", target: w.row.id, reason: `${w.reason} [${MSG_RULE_VERSION}]`, by: "agent:P7" });
    await c.query(`insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
                   select $1, u.id, 'plan_proposals', 'KMC tạm dừng mẫu quảng cáo tin nhắn', $2, '/ads', $3 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('ceo','admin') on conflict do nothing`,
      [orgId, `${w.reason}. Ngân sách của nhóm tự dồn sang các mẫu còn lại; nên bổ sung mẫu mới cho nhóm này.`, `msgwaste:${w.row.id}`]);
  }
  return { checked: rows.length, paused: found.length };
}
