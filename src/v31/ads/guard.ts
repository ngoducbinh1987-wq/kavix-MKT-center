/* V3.1 — cổng an toàn cho mọi thay đổi quảng cáo. Mọi lệnh ghi lên Google Ads / Meta đi qua đây.
   - Giảm chi (tạm dừng, thêm từ khóa phủ định): làm ngay trong quyền, có nhật ký. Vẫn làm được khi kill switch "ads" bật.
   - Tăng chi (tạo chiến dịch, bật, đổi ngân sách ngày): cần CEO duyệt (approval ads_change, đúng nội dung đã duyệt),
     kill switch "ads" tắt, và không vượt TRẦN CỨNG ngân sách quảng cáo do CEO đặt:
       budgets scope ads:<google|meta>:day   = tổng ngân sách ngày tối đa của các chiến dịch đang chạy
       budgets scope ads:<google|meta>:month = chi tối đa trong tháng
     Chưa có trần = chưa được chi đồng nào. Chiến dịch mới luôn được tạo ở trạng thái tạm dừng.
   - Ngân sách quảng cáo tách riêng ngân sách AI (ai:*) và hạ tầng. */
import type { PoolClient } from "pg";
import { canonicalJson, sha256 } from "@/lib/util";
import { killSwitchActive } from "@/core/control";
import { requestApproval } from "@/core/approvals";

export type Platform = "google" | "meta";
export type AdKind = "create_campaign" | "pause" | "enable" | "set_daily_budget" | "add_negative_keyword";
const SPEND_UP: AdKind[] = ["create_campaign", "enable", "set_daily_budget"];

export interface AdCaps { day: number | null; month: number | null }
export async function adCaps(c: PoolClient, p: Platform, now = new Date()): Promise<AdCaps> {
  const get = async (scope: string) => {
    const r = (await c.query("select limit_amount from kmc.budgets where scope = $1 and period_start <= $2::date order by period_start desc limit 1", [scope, ictDate(now)])).rows[0];
    return r ? Number(r.limit_amount) : null;
  };
  return { day: await get(`ads:${p}:day`), month: await get(`ads:${p}:month`) };
}

export const ictDate = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

export async function monthSpend(c: PoolClient, p: Platform, now = new Date()): Promise<number> {
  const first = ictDate(now).slice(0, 8) + "01";
  return Number((await c.query("select coalesce(sum(spend_vnd),0) s from kmc.ad_daily where platform = $1 and level = 'campaign' and date >= $2::date", [p, first])).rows[0].s);
}

/** Tổng ngân sách ngày của các chiến dịch đang chạy (theo lần đồng bộ gần nhất), trừ chiến dịch đang được sửa. */
export async function activeDailyBudget(c: PoolClient, p: Platform, exceptCampaign: string | null): Promise<number> {
  // Meta thường đặt ngân sách ở nhóm quảng cáo (chiến dịch không có ngân sách) → lấy tổng ngân sách các nhóm đang chạy của chiến dịch đó.
  return Number((await c.query(
    `select coalesce(sum(coalesce(nullif((e.meta->>'daily_budget_vnd')::numeric, 0),
              (select sum((g.meta->>'daily_budget_vnd')::numeric) from kmc.ad_entities g
                where g.platform = e.platform and g.level = 'adgroup' and g.campaign_external_id = e.external_id and g.status in ('ENABLED','ACTIVE')), 0)),0) s
       from kmc.ad_entities e
      where e.platform = $1 and e.level = 'campaign' and e.status in ('ENABLED','ACTIVE') and e.external_id is distinct from $2`, [p, exceptCampaign])).rows[0].s);
}

/** Ngân sách ngày của một chiến dịch: của chiến dịch, hoặc tổng các nhóm (Meta đặt ngân sách ở nhóm). */
export async function campaignDailyBudget(c: PoolClient, p: Platform, campaignId: string | null): Promise<number> {
  if (!campaignId) return 0;
  const r = (await c.query(
    `select coalesce(nullif((e.meta->>'daily_budget_vnd')::numeric, 0),
            (select sum((g.meta->>'daily_budget_vnd')::numeric) from kmc.ad_entities g
              where g.platform = e.platform and g.level = 'adgroup' and g.campaign_external_id = e.external_id and g.status in ('ENABLED','ACTIVE')), 0) d
       from kmc.ad_entities e where e.platform = $1 and e.level = 'campaign' and e.external_id = $2`, [p, campaignId])).rows[0];
  return Number(r?.d ?? 0);
}

export interface Proposal { platform: Platform; kind: AdKind; target?: string | null; payload?: Record<string, unknown>; dailyBudgetVnd?: number | null; reason: string; by: string }

/** Ghi đề xuất; với thay đổi tăng chi thì tạo luôn phiếu duyệt cho CEO. Trùng nội dung → trả về đề xuất cũ. */
export async function proposeAdAction(c: PoolClient, orgId: string, a: Proposal) {
  const body = { platform: a.platform, kind: a.kind, target: a.target ?? null, payload: a.payload ?? {}, daily: a.dailyBudgetVnd ?? null };
  // canonicalJson: jsonb đổi thứ tự khóa khi lưu, nên băm theo khóa đã sắp xếp để khớp lúc kiểm tra.
  const hash = sha256(canonicalJson(body)).slice(0, 32);
  // Trùng với đề xuất CÒN MỞ → dùng lại; đề xuất cũ đã xong/hủy → được đề xuất lại (khóa mới).
  const open = (await c.query("select id, approval_id from kmc.ad_actions where org_id = $1 and idempotency_key like $2 and status in ('proposed','approved') limit 1", [orgId, `ad:${hash}%`])).rows[0];
  if (open) return { id: open.id as string, hash, approvalId: (open.approval_id as string | null) ?? null, duplicate: true };
  const n = Number((await c.query("select count(*) n from kmc.ad_actions where org_id = $1 and idempotency_key like $2", [orgId, `ad:${hash}%`])).rows[0].n);
  const ins = await c.query(
    `insert into kmc.ad_actions (org_id, platform, kind, target_external_id, payload, reason, requested_by, daily_budget_vnd, idempotency_key)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (org_id, idempotency_key) do nothing returning id`,
    [orgId, a.platform, a.kind, a.target ?? null, JSON.stringify(a.payload ?? {}), a.reason.slice(0, 1000), a.by, a.dailyBudgetVnd ?? null, `ad:${hash}:${n}`]);
  const id = ins.rows[0]?.id ?? (await c.query("select id from kmc.ad_actions where org_id = $1 and idempotency_key = $2", [orgId, `ad:${hash}:${n}`])).rows[0].id;
  let approvalId: string | null = null;
  if (ins.rowCount && SPEND_UP.includes(a.kind)) {
    const label = { create_campaign: "Tạo chiến dịch (tạm dừng)", enable: "Bật chạy", set_daily_budget: "Đổi ngân sách ngày" }[a.kind as "create_campaign" | "enable" | "set_daily_budget"];
    const ap = await requestApproval(c, {
      orgId, actionType: "ads_change", targetType: "campaign", targetId: id, hash, ttlHours: 72,
      scope: { platform: a.platform, kind: a.kind, target: a.target ?? null, daily_budget_vnd: a.dailyBudgetVnd ?? null },
      summary: `${a.platform === "google" ? "Google Ads" : "Meta Ads"} — ${label}${a.dailyBudgetVnd ? `, ${Math.round(a.dailyBudgetVnd).toLocaleString("vi-VN")} đ/ngày` : ""}: ${a.reason.slice(0, 300)}`,
      requestedByAgent: a.by.startsWith("agent:") ? a.by.slice(6) : "P1",
    });
    approvalId = ap.id;
    await c.query("update kmc.ad_actions set approval_id = $2 where id = $1", [id, approvalId]);
  }
  return { id: id as string, hash, approvalId, duplicate: !ins.rowCount };
}

export type Check = { ok: true } | { ok: false; code: string; reason: string };

/** Kiểm tra trước khi gửi lệnh lên nền tảng (khóa dòng ad_actions). Không gọi API ở đây. */
export async function checkAdAction(c: PoolClient, actionId: string, now = new Date()): Promise<Check & { action?: AdRow }> {
  const a = (await c.query("select * from kmc.ad_actions where id = $1 for update", [actionId])).rows[0] as (AdRow & { status: string }) | undefined;
  if (!a) return { ok: false, code: "NOT_FOUND", reason: "Không có đề xuất" };
  if (!["proposed", "approved"].includes(a.status)) return { ok: false, code: "DONE", reason: `Đề xuất đang ở trạng thái ${a.status}`, action: a };
  if (!SPEND_UP.includes(a.kind)) return { ok: true, action: a };
  const ks = await killSwitchActive(c, "ads");
  if (ks.active) return { ok: false, code: "KILL_SWITCH", reason: `Kill switch quảng cáo đang bật: ${ks.reason ?? ""}`, action: a };
  const ap = a.approval_id ? (await c.query("select status, artifact_hash, expires_at from kmc.approvals where id = $1", [a.approval_id])).rows[0] : null;
  const hash = sha256(canonicalJson({ platform: a.platform, kind: a.kind, target: a.target_external_id, payload: a.payload, daily: a.daily_budget_vnd === null ? null : Number(a.daily_budget_vnd) })).slice(0, 32);
  if (!ap || ap.status !== "approved") return { ok: false, code: "APPROVAL_REQUIRED", reason: "Chờ CEO duyệt", action: a };
  if (ap.artifact_hash !== hash) return { ok: false, code: "HASH_MISMATCH", reason: "Nội dung khác bản CEO đã duyệt", action: a };
  if (new Date(ap.expires_at) < now) return { ok: false, code: "APPROVAL_EXPIRED", reason: "Phiếu duyệt đã hết hạn", action: a };
  const caps = await adCaps(c, a.platform, now);
  if (caps.day === null || caps.month === null) return { ok: false, code: "NO_BUDGET", reason: `CEO chưa đặt trần ngân sách ${a.platform === "google" ? "Google" : "Meta"} (ngày và tháng)`, action: a };
  const spent = await monthSpend(c, a.platform, now);
  if (spent >= caps.month) return { ok: false, code: "MONTH_CAP", reason: `Đã chi ${Math.round(spent).toLocaleString("vi-VN")} đ / trần tháng ${caps.month.toLocaleString("vi-VN")} đ`, action: a };
  const daily = a.kind === "create_campaign" ? 0 : Number(a.daily_budget_vnd ?? (await campaignDailyBudget(c, a.platform, a.target_external_id)));
  const total = (await activeDailyBudget(c, a.platform, a.target_external_id)) + daily;
  if (total > caps.day) return { ok: false, code: "DAY_CAP", reason: `Tổng ngân sách ngày sẽ là ${Math.round(total).toLocaleString("vi-VN")} đ, vượt trần ${caps.day.toLocaleString("vi-VN")} đ`, action: a };
  return { ok: true, action: a };
}

export type AdRow = { id: string; platform: Platform; kind: AdKind; target_external_id: string | null; payload: Record<string, unknown>; daily_budget_vnd: string | number | null; approval_id: string | null; [k: string]: unknown };
export type Executor = (a: AdRow) => Promise<unknown>;

/** Kiểm tra rồi thực hiện một đề xuất. Lỗi nền tảng ghi lại, không thử lại vô hạn. */
export async function runAdAction(c: PoolClient, orgId: string, actionId: string, exec: Executor, now = new Date()) {
  const chk = await checkAdAction(c, actionId, now);
  if (!chk.ok) {
    // Chỉ đóng hẳn khi phiếu duyệt không còn dùng được; thiếu trần / chạm trần / kill switch thì chờ (phiếu tự hết hạn sau 72 giờ).
    if (["HASH_MISMATCH", "APPROVAL_EXPIRED"].includes(chk.code)) {
      await c.query("update kmc.ad_actions set status = 'blocked', error = $2, updated_at = now() where id = $1 and status in ('proposed','approved')", [actionId, chk.reason]);
    }
    return { done: false, code: chk.code, reason: chk.reason };
  }
  try {
    const result = await exec(chk.action!);
    await c.query("update kmc.ad_actions set status = 'executed', result = $2, executed_at = now(), updated_at = now() where id = $1", [actionId, JSON.stringify(result ?? {})]);
    if (chk.action!.approval_id) await c.query("update kmc.approvals set status = 'used' where id = $1 and status = 'approved'", [chk.action!.approval_id]);
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:ads','ads.execute','ad_action',$2,$3)",
      [orgId, actionId, JSON.stringify({ platform: chk.action!.platform, kind: chk.action!.kind, target: chk.action!.target_external_id })]);
    return { done: true };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    await c.query("update kmc.ad_actions set status = 'failed', error = $2, updated_at = now() where id = $1", [actionId, msg]);
    return { done: false, code: "PLATFORM_ERROR", reason: msg };
  }
}

/** Chi tháng chạm trần → tự đề xuất tạm dừng mọi chiến dịch đang chạy của nền tảng đó (giảm chi, làm ngay). */
export async function overspendPauses(c: PoolClient, orgId: string, p: Platform, now = new Date()): Promise<string[]> {
  const caps = await adCaps(c, p, now);
  const spent = await monthSpend(c, p, now);
  const cap = caps.month ?? 0;
  if (spent <= 0 || spent < cap) return [];
  const live = (await c.query("select external_id, name from kmc.ad_entities where platform = $1 and level = 'campaign' and status in ('ENABLED','ACTIVE')", [p])).rows;
  const ids: string[] = [];
  for (const r of live) ids.push((await proposeAdAction(c, orgId, { platform: p, kind: "pause", target: r.external_id, by: "system:ads-guard",
    reason: `Chi tháng ${Math.round(spent).toLocaleString("vi-VN")} đ đã chạm trần ${cap.toLocaleString("vi-VN")} đ (${ictDate(now).slice(0, 7)}) — tạm dừng "${r.name}"` })).id);
  return ids;
}
