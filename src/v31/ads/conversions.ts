/* V3.1 — Chuyển đổi "Gửi form" cho Google Ads (CEO duyệt 10/12/2026 22:47).
   Cách làm: KMC gửi chuyển đổi từ lead CRM theo mã nhấp (gclid / gbraid / wbraid), KHÔNG gắn thẻ trên trình duyệt:
   - chỉ đếm lead thật đã vào CRM (bỏ lead thử, bỏ lead trùng), 1 lead = 1 chuyển đổi (orderId = mã lead);
   - không phụ thuộc LiteSpeed Cache / chặn quảng cáo trên trình duyệt; không đếm hai lần với thẻ khác.
   Lần chạy đầu tự tạo hành động chuyển đổi (loại UPLOAD_CLICKS) và bật tự động gắn thẻ (auto-tagging) nếu đang tắt.
   Chạy tối đa 30 phút/lần trong nhịp quảng cáo. */
import type { PoolClient } from "pg";
import { gadsCall, gadsMutate, gadsSearch, type GadsConfig } from "./google";

export const CONV_NAME = "KMC — Gửi form (lead CRM)";
const EVERY_MIN = 30;
const MAX_ATTEMPTS = 4;
type Fetch = typeof fetch;

/** Thời điểm theo định dạng Google Ads: "yyyy-mm-dd hh:mm:ss+07:00". */
export function gadsDateTime(d: Date): string {
  const t = new Date(d.getTime() + 7 * 3600_000).toISOString();
  return `${t.slice(0, 10)} ${t.slice(11, 19)}+07:00`;
}

export function opCreateConversionAction() {
  return [{ conversionActionOperation: { create: {
    name: CONV_NAME, type: "UPLOAD_CLICKS", category: "SUBMIT_LEAD_FORM", status: "ENABLED",
    countingType: "ONE_PER_CLICK", primaryForGoal: true, clickThroughLookbackWindowDays: 90,
  } } }];
}

/** Tìm (hoặc tạo) hành động chuyển đổi; bật auto-tagging. Trả về resource name. */
export async function ensureConversionSetup(cfg: GadsConfig, f: Fetch = fetch): Promise<{ resource: string; created: boolean; autoTagging: "on" | "turned_on" }> {
  const safe = CONV_NAME.replace(/'/g, "\\'");
  const found = await gadsSearch<{ conversionAction: { resourceName: string; status: string } }>(cfg,
    `SELECT conversion_action.resource_name, conversion_action.status FROM conversion_action WHERE conversion_action.name = '${safe}'`, f);
  let resource = found.find((r) => r.conversionAction.status !== "REMOVED")?.conversionAction.resourceName ?? "";
  let created = false;
  if (!resource) {
    const r = await gadsMutate(cfg, opCreateConversionAction(), {}, f);
    resource = Object.values(r.mutateOperationResponses?.[0] ?? {})[0]?.resourceName ?? "";
    if (!resource) throw new Error("Google Ads không trả về mã hành động chuyển đổi");
    created = true;
  }
  const acc = (await gadsSearch<{ customer: { autoTaggingEnabled?: boolean } }>(cfg, "SELECT customer.auto_tagging_enabled FROM customer LIMIT 1", f))[0];
  let autoTagging: "on" | "turned_on" = "on";
  if (!acc?.customer?.autoTaggingEnabled) {
    await gadsCall(cfg, ":mutate", { operation: { update: { resourceName: `customers/${cfg.customerId}`, autoTaggingEnabled: true }, updateMask: "auto_tagging_enabled" } }, f);
    autoTagging = "turned_on";
  }
  return { resource, created, autoTagging };
}

export type ConvLead = { id: string; created_at: Date | string; click_ids: Record<string, string> };

export function buildClickConversions(resource: string, leads: ConvLead[]) {
  return leads.map((l) => {
    const id = l.click_ids.gclid ? { gclid: l.click_ids.gclid } : l.click_ids.gbraid ? { gbraid: l.click_ids.gbraid } : { wbraid: l.click_ids.wbraid };
    return { ...id, conversionAction: resource, conversionDateTime: gadsDateTime(new Date(l.created_at)), orderId: l.id };
  });
}

type UploadResp = { results?: Record<string, unknown>[]; partialFailureError?: { message?: string; details?: { errors?: { message?: string; location?: { fieldPathElements?: { fieldName?: string; index?: number }[] } }[] }[] } };

/** Lỗi theo từng dòng (partial failure). Dòng không có lỗi = đã nhận. */
export function rowErrors(r: UploadResp, n: number): (string | null)[] {
  const out: (string | null)[] = Array(n).fill(null);
  for (const d of r.partialFailureError?.details ?? []) for (const e of d.errors ?? []) {
    const i = e.location?.fieldPathElements?.find((p) => p.fieldName === "conversions")?.index;
    if (typeof i === "number" && i < n) out[i] = (e.message ?? "lỗi").slice(0, 300);
  }
  if (r.partialFailureError && out.every((x) => x === null)) return out.map(() => (r.partialFailureError?.message ?? "lỗi").slice(0, 300));
  return out;
}

/** Một vòng: hẹn giờ 30 phút, đảm bảo đã có hành động chuyển đổi, gửi các lead Google chưa gửi. */
export async function uploadLeadConversions(c: PoolClient, orgId: string, cfg: GadsConfig, opts: { now?: Date; force?: boolean; f?: Fetch } = {}) {
  const now = opts.now ?? new Date();
  const f = opts.f ?? fetch;
  const last = (await c.query("select value from kmc.org_settings where key = 'gads_conversion'")).rows[0]?.value as { resource?: string; checked_at?: string; created_at?: string; auto_tagging?: string } | undefined;
  if (!opts.force && last?.checked_at && now.getTime() - new Date(last.checked_at).getTime() < EVERY_MIN * 60_000) return { skipped: true, sent: 0, failed: 0 };
  let resource = last?.resource ?? "";
  let setup: Record<string, unknown> = { ...(last ?? {}) };
  delete setup.last_error; delete setup.error_at;
  const save = (v: Record<string, unknown>) => c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'gads_conversion',$2,'approved','system:ads')
                 on conflict (org_id, key) do update set value = excluded.value, updated_at = now()`, [orgId, JSON.stringify(v)]);
  await save({ ...(last ?? {}), checked_at: now.toISOString() }); // hẹn giờ theo lần THỬ, kể cả khi lỗi
  if (!resource) {
    const s = await ensureConversionSetup(cfg, f);
    resource = s.resource;
    setup = { resource, created_at: now.toISOString(), created_by_kmc: s.created, auto_tagging: s.autoTagging };
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:ads','ads.conversion_setup','integration',null,$2)", [orgId, JSON.stringify(setup)]);
  }
  await save({ ...setup, checked_at: now.toISOString() });

  const leads = (await c.query(
    `select id, created_at, click_ids, coalesce((gads_conversion->>'attempts')::int, 0) attempts from kmc.leads
      where is_test = false and created_at > $1::timestamptz - interval '89 days'
        and (click_ids ? 'gclid' or click_ids ? 'gbraid' or click_ids ? 'wbraid')
        and coalesce(gads_conversion->>'status', '') not in ('uploaded', 'skipped')
        and coalesce((gads_conversion->>'attempts')::int, 0) < $2
      order by created_at limit 200`, [now, MAX_ATTEMPTS])).rows as (ConvLead & { attempts: number })[];
  if (!leads.length) return { skipped: false, sent: 0, failed: 0 };
  // Google từ chối chuyển đổi gửi trong ~6 giờ đầu sau khi tạo hành động chuyển đổi → chờ, không đốt lượt thử.
  if (setup.created_at && now.getTime() - new Date(String(setup.created_at)).getTime() < 6 * 3600_000) return { skipped: true, sent: 0, failed: 0, waiting: leads.length };

  const resp = await gadsCall<UploadResp>(cfg, ":uploadClickConversions", { conversions: buildClickConversions(resource, leads), partialFailure: true }, f);
  const errs = rowErrors(resp, leads.length);
  let sent = 0, failed = 0;
  for (let i = 0; i < leads.length; i++) {
    const e = errs[i];
    const attempts = leads[i].attempts + 1;
    const state = e ? { status: attempts >= MAX_ATTEMPTS ? "skipped" : "failed", at: now.toISOString(), attempts, error: e } : { status: "uploaded", at: now.toISOString(), attempts };
    if (e) failed++; else sent++;
    await c.query("update kmc.leads set gads_conversion = $2 where id = $1", [leads[i].id, JSON.stringify(state)]);
  }
  return { skipped: false, sent, failed };
}
