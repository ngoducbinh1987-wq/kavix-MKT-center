import type { PoolClient } from "pg";
import { z } from "zod";
import { AppError, sha256, stripAccents } from "@/lib/util";
import { can, type Role } from "@/lib/rbac";
import { normalizePhone } from "./dealer/normalize";
import { normalizeProvince } from "./dealer/provinces";
import { classifyLead, slaMinutes, SEGMENT_LABEL, PRIORITY_LABEL, LEAD_CLASSIFY_VERSION, type LeadInput } from "@/v31/leads/classify";

export const STAGES = ["new", "qualifying", "qualified", "assigned", "rfq", "quoted", "sample", "negotiating", "won", "lost", "opted_out"] as const;
export const STAGE_LABEL: Record<string, string> = {
  new: "Mới", qualifying: "Đang xác minh", qualified: "Đủ điều kiện", assigned: "Đã giao Sales", rfq: "Yêu cầu báo giá", quoted: "Đã báo giá",
  sample: "Đã gửi mẫu", negotiating: "Đàm phán", won: "Thắng", lost: "Thua", opted_out: "Từ chối liên hệ",
};
const ALLOWED: Record<string, string[]> = {
  new: ["qualifying", "qualified", "assigned", "rfq", "lost", "opted_out"],
  qualifying: ["qualified", "rfq", "lost", "opted_out"],
  qualified: ["assigned", "rfq", "quoted", "lost", "opted_out"],
  assigned: ["qualifying", "qualified", "rfq", "quoted", "lost", "opted_out"],
  rfq: ["quoted", "lost", "opted_out"],
  quoted: ["sample", "negotiating", "won", "lost", "opted_out"],
  sample: ["negotiating", "quoted", "won", "lost", "opted_out"],
  negotiating: ["won", "lost", "opted_out"],
  won: [], lost: ["qualifying"], opted_out: [],
};

export const InboundLeadSchema = z.object({
  event_id: z.string().min(6).max(120),
  form: z.enum(["rfq", "dealer_application", "project", "contact", "sample_request"]),
  company_name: z.string().max(200).optional().nullable(),
  contact_name: z.string().max(120).optional().nullable(),
  phone: z.string().max(30).optional().nullable(),
  email: z.string().email().max(160).optional().nullable(),
  province: z.string().max(80).optional().nullable(),
  need: z.string().max(2000).optional().nullable(),
  product_interest: z.string().max(300).optional().nullable(),
  consent: z.boolean(),
  // PHP's json_encode turns an empty array into [] (not {}): accept it as "no UTM".
  utm: z.preprocess((v) => (Array.isArray(v) && v.length === 0 ? {} : v), z.record(z.string(), z.string().max(200)).optional()),
  page_url: z.string().max(500).optional().nullable(),
  submitted_at: z.string().optional(),
});
export type InboundLead = z.infer<typeof InboundLeadSchema>;

export function leadDedupeKey(l: { phone?: string | null; email?: string | null; form: string }): string | null {
  const p = normalizePhone(l.phone ?? null);
  const e = l.email ? l.email.trim().toLowerCase() : null;
  if (!p && !e) return null;
  return sha256(`${l.form}|${p ?? ""}|${e ?? ""}`).slice(0, 32);
}

/** Routing v1 (spec): province/category owner → round robin in that group → fallback Sales lead. Logged with reason. */
/** Người nhận cảnh báo CRM cần cấp trên (khách chưa có Sales, quá hạn liên hệ lần 2+): trưởng phòng kinh doanh (is_sales_lead, không phải CEO),
 *  trừ chính người phụ trách. Không có ai → CEO/Quản trị (chỉ trong ứng dụng: CEO không nhận email cảnh báo CRM — D41-24, CEO 18/12/2026). */
export async function crmEscalationRecipients(c: PoolClient, exclude: string | null): Promise<string[]> {
  const leads = (await c.query(
    "select id from kmc.users where status = 'active' and is_sales_lead and role <> 'ceo' and id is distinct from $1", [exclude])).rows.map((r) => r.id as string);
  if (leads.length) return leads;
  return (await c.query("select id from kmc.users where status = 'active' and role in ('ceo','admin')")).rows.map((r) => r.id as string);
}

export async function pickSalesOwner(c: PoolClient, province: string | null, category: string | null): Promise<{ userId: string | null; reason: string }> {
  const all = (await c.query(
    `select u.id, u.provinces, u.categories, u.is_sales_lead, u.role,
            (select max(e.created_at) from kmc.lead_events e where e.event_type = 'assigned' and e.note like '%' || u.id::text || '%') as last_assigned
       from kmc.users u where (u.role = 'sales' or u.is_sales_lead) and u.status = 'active'`, // CEO may act as head of sales (is_sales_lead)
  )).rows;
  // D41-24: có Sales/trưởng phòng khác thì không giao khách cho CEO (CEO không nhận cảnh báo CRM qua email).
  const sales = all.some((s) => s.role !== "ceo") ? all.filter((s) => s.role !== "ceo") : all;
  const byLast = (a: { last_assigned: Date | null }, b: { last_assigned: Date | null }) => (a.last_assigned?.getTime() ?? 0) - (b.last_assigned?.getTime() ?? 0);
  if (province) {
    const g = sales.filter((s) => (s.provinces as string[]).includes(province)).sort(byLast);
    if (g.length) return { userId: g[0].id, reason: `Phụ trách tỉnh ${province} (round robin trong ${g.length} người)` };
  }
  if (category) {
    const g = sales.filter((s) => (s.categories as string[]).includes(category)).sort(byLast);
    if (g.length) return { userId: g[0].id, reason: `Phụ trách nhóm ${category} (round robin trong ${g.length} người)` };
  }
  const lead = sales.find((s) => s.is_sales_lead);
  if (lead) return { userId: lead.id, reason: "Không khớp tỉnh/ngành — chuyển trưởng Sales" };
  return { userId: null, reason: "Chưa cấu hình Sales — cần CEO/Admin thêm người phụ trách" };
}

const FORM_LABEL: Record<string, string> = { rfq: "Yêu cầu báo giá", dealer_application: "Đăng ký đại lý", project: "Đăng ký dự án", contact: "Liên hệ", sample_request: "Xin mẫu / hồ sơ kỹ thuật" };

/** Webhook intake (W06). Idempotent on (provider, event_id). Never replies to the customer automatically. */
export async function ingestInboundLead(c: PoolClient, orgId: string, provider: string, payloadHash: string, lead: InboundLead, ad?: LeadInput["ad"]) {
  const ev = await c.query(
    `insert into kmc.webhook_events (org_id, provider, external_event_id, payload_hash) values ($1,$2,$3,$4)
     on conflict (org_id, provider, external_event_id) do nothing returning id`,
    [orgId, provider, lead.event_id, payloadHash],
  );
  if (!ev.rowCount) {
    const prev = (await c.query("select result_ref from kmc.webhook_events where org_id = $1 and provider = $2 and external_event_id = $3", [orgId, provider, lead.event_id])).rows[0];
    return { duplicate: true, leadId: prev?.result_ref as string | null, merged: false };
  }
  const province = normalizeProvince(lead.province);
  const dk = leadDedupeKey(lead);
  const settings = (await c.query("select value from kmc.org_settings where key = 'lead_sla'")).rows[0]?.value ?? {};
  // V3.1: hạn liên hệ theo mức ưu tiên (Gấp 15 phút / Quan tâm 2 giờ / Tìm hiểu 24 giờ, chỉnh được trong lead_sla.priority_minutes).
  const cls = classifyLead({ ...lead, ad });
  const slaHours = slaMinutes(cls.priority, settings) / 60;
  let leadId: string;
  let merged = false;
  const existing = dk
    ? (await c.query("select id from kmc.leads where dedupe_key = $1 and stage not in ('won','lost','opted_out') and created_at > now() - interval '30 days' order by created_at limit 1", [dk])).rows[0]
    : null;
  if (existing) {
    leadId = existing.id;
    merged = true;
    await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,$3,$4,$5)",
      [orgId, leadId, lead.form === "rfq" ? "rfq" : "note", `webhook:${provider}`, `Gửi lại form (${lead.form}): ${(lead.need ?? "").slice(0, 300)}`]);
  } else {
    const r = await c.query(
      `insert into kmc.leads (org_id, contact_name, contact_phone, contact_email, need, product_interest, province, lead_type, stage, source, utm, consent_state, dedupe_key, external_event_id, sla_due_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'new',$9,$10,$11,$12,$13, now() + make_interval(secs => $14)) returning id`,
      [orgId, lead.contact_name ?? null, normalizePhone(lead.phone) ?? lead.phone ?? null, lead.email?.toLowerCase() ?? null, lead.need ?? null,
        lead.product_interest ?? null, province, lead.form, `${provider}${lead.page_url ? ":" + lead.page_url : ""}`, JSON.stringify(lead.utm ?? {}),
        lead.consent ? "given" : "unknown", dk, lead.event_id, Math.round(slaHours * 3600)],
    );
    leadId = r.rows[0].id;
    await c.query(
      `update kmc.leads set segment = $2, priority = $3, ad_platform = $4, ad_campaign_external_id = $5, click_ids = $6,
         campaign_id = coalesce(campaign_id, (select k.id from kmc.campaigns k where $7::text is not null and k.utm_campaign = $7 limit 1)),
         score_breakdown = coalesce(score_breakdown, '{}'::jsonb) || jsonb_build_object('classify', $8::jsonb)
       where id = $1`,
      [leadId, cls.segment, cls.priority, cls.ad_platform, cls.ad_campaign_external_id, JSON.stringify(cls.click_ids), cls.utm_campaign,
        JSON.stringify({ version: LEAD_CLASSIFY_VERSION, reasons: cls.reasons })]);
    await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, to_stage, actor, note) values ($1,$2,'created','new',$3,$4)",
      [orgId, leadId, `webhook:${provider}`, lead.company_name ? `Công ty: ${lead.company_name}` : null]);
    if (lead.form === "rfq") {
      await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'rfq',$3,$4)", [orgId, leadId, `webhook:${provider}`, (lead.need ?? "").slice(0, 500)]);
    }
    // company link by name (exact normalized) if already known; otherwise Sales verifies
    const category = lead.form === "dealer_application" ? "dai_ly_vat_tu_dien" : null;
    const owner = await pickSalesOwner(c, province, category);
    if (owner.userId) {
      await c.query("update kmc.leads set sales_owner = $2, owner_reason = $3, stage = 'assigned', handoff_at = now() where id = $1", [leadId, owner.userId, owner.reason]);
      await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, from_stage, to_stage, actor, note) values ($1,$2,'assigned','new','assigned','system:routing',$3)",
        [orgId, leadId, `${owner.userId} — ${owner.reason}`]);
      await c.query(
        `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key) values ($1,$2,'lead_assigned',$3,$4,$5,$6) on conflict do nothing`,
        [orgId, owner.userId, `[${PRIORITY_LABEL[cls.priority]}] Lead mới — ${SEGMENT_LABEL[cls.segment]}: ${FORM_LABEL[lead.form] ?? "Liên hệ"}${province ? " — " + province : ""}`,
          [`Liên hệ trước: ${new Date(Date.now() + slaHours * 3600_000).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`, (lead.need ?? "").slice(0, 300)].join("\n"), `/crm/leads/${leadId}`, `lead:${leadId}:assigned`],
      );
    } else {
      await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'note','system:routing',$3)", [orgId, leadId, owner.reason]);
      // No Sales matched: a customer request must never sit unseen → trưởng phòng KD (emailed); không có thì CEO/admin (trong ứng dụng).
      await c.query(
        `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
         select $1, u, 'lead_unassigned', $2, $3, $4, $5 || ':' || u from unnest($6::uuid[]) u on conflict do nothing`,
        [orgId, `[${PRIORITY_LABEL[cls.priority]}] Khách mới chưa có Sales phụ trách — ${SEGMENT_LABEL[cls.segment]}: ${FORM_LABEL[lead.form] ?? "Liên hệ"}${province ? " — " + province : ""}`,
          [lead.company_name, lead.contact_name, lead.product_interest, (lead.need ?? "").slice(0, 300)].filter(Boolean).join("\n"), `/crm/leads/${leadId}`, `lead:${leadId}:unassigned`, await crmEscalationRecipients(c, null)],
      );
    }
  }
  await c.query("update kmc.webhook_events set status = 'processed', result_ref = $2 where org_id = $1 and provider = $3 and external_event_id = $4", [orgId, leadId, provider, lead.event_id]);
  return { duplicate: false, leadId, merged };
}

export async function changeLeadStage(c: PoolClient, who: { userId: string; role: Role; orgId: string }, leadId: string, to: string, note: string) {
  if (!can(who.role, "lead.stage")) throw new AppError("FORBIDDEN", "Không có quyền cập nhật pipeline", 403);
  const l = (await c.query("select * from kmc.leads where id = $1 for update", [leadId])).rows[0];
  if (!l) throw new AppError("NOT_FOUND", "Không tìm thấy lead", 404);
  if (who.role === "sales" && l.sales_owner !== who.userId) throw new AppError("FORBIDDEN", "Lead này không được giao cho bạn", 403);
  if ((to === "lost" || to === "opted_out") && !note.trim()) throw new AppError("NOTE_REQUIRED", "Ghi lý do khi chuyển sang Thua / Từ chối liên hệ", 422);
  if (!ALLOWED[l.stage]?.includes(to)) throw new AppError("BAD_TRANSITION", `Không chuyển được từ "${STAGE_LABEL[l.stage]}" sang "${STAGE_LABEL[to] ?? to}"`, 422);
  // V3.1: lần đầu Sales chuyển lead khỏi "Mới/Đã giao" = đã liên hệ lần đầu (đo SLA).
  await c.query(`update kmc.leads set stage = $2, consent_state = case when $2 = 'opted_out' then 'withdrawn' else consent_state end,
                   first_contact_at = coalesce(first_contact_at, case when $2 not in ('new','assigned') then now() end) where id = $1`, [leadId, to]);
  await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, from_stage, to_stage, actor, note) values ($1,$2,$3,$4,$5,$6,$7)",
    [who.orgId, leadId, to === "opted_out" ? "opt_out" : "stage_change", l.stage, to, `user:${who.userId}`, note || null]);
  return { from: l.stage, to };
}

export function looksLikeSpam(l: InboundLead): boolean {
  const t = stripAccents(`${l.need ?? ""} ${l.company_name ?? ""}`);
  return /(https?:\/\/.*){3,}|casino|viagra|crypto|seo service|backlink/.test(t);
}
