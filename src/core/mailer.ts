/** Emails selected in-app notifications to the recipient's own company address (internal only).
 *  At-most-once per notification: a row is claimed (email_status = 'sending') before the SMTP call.
 *  Kill switch "channel:email" stops sending. Kinds to email: org_settings.email_kinds (array) or DEFAULT_KINDS.
 *  Người không nhận email: org_settings.email_opt_out (mảng địa chỉ email) — vẫn nhận thông báo trong ứng dụng. */
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { killSwitchActive } from "./control";
import { sendMail, smtpConfigFromEnv } from "./adapters/email";
import type { Kpi, ReportItem } from "./reports";
import { morningSalesSection } from "@/v41/digest";

export const DEFAULT_KINDS = ["escalation_assigned", "a01_assigned", "lead_assigned", "approval_pending", "budget_alert", "task_blocked", "task_failed", "prospects_unassigned", "lead_unassigned", "care_due"];
/** CEO (06/12/2026): "chỉ gửi email các việc quan trọng". CEO chỉ nhận: báo cáo ngày/tuần, phương án chờ CEO duyệt,
 *  việc chỉ CEO quyết được (ngân sách/giá/kỹ thuật ngoài MES), cảnh báo ngân sách, lead khách hàng giao cho CEO
 *  (CEO tạm phụ trách kinh doanh 06/12/2026) và khách mới chưa có người nhận. Mọi việc khác xem trong ứng dụng và báo cáo ngày. */
/** CEO 18/12/2026 (D41-24): cảnh báo CRM (quá hạn liên hệ, khách mới, chăm sóc...) KHÔNG email CEO nữa — gửi Sales phụ trách / trưởng phòng.
 *  CEO nhận 1 email tổng hợp kinh doanh + chăm sóc khách lúc 06:30 (ceo_report có phần Sales). */
export const CEO_KINDS = ["ceo_report", "ceo_task_report", "plan_proposals", "ceo_decision", "budget_alert"];
const MAX_PER_TICK = 20;
const MAX_AGE_H = 24; // never email stale notifications (e.g. a backlog from before email was turned on)

export function appUrl() {
  return (process.env.APP_URL || "https://kavix-mkt-center.vercel.app").replace(/\/+$/, "");
}

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
/** Plain-text notification body → HTML: keeps line breaks, turns links to this app into clickable links. */
export function bodyHtml(body: string): string {
  const base = appUrl();
  return esc(body)
    .replace(/https?:\/\/[^\s<]+/g, (u) => (u.startsWith(base) ? `<a href="${u}">${u.slice(base.length) || "/"}</a>` : u))
    .replace(/\n/g, "<br>");
}

const fmt = (k: Kpi) => (k.value === null ? "N/A" : k.unit === "vnd" ? `${Math.round(k.value).toLocaleString("vi-VN")} đ` : k.value.toLocaleString("vi-VN"));

/** Text + HTML for one notification. CEO reports include the KPI table from kmc.reports. */
export async function renderEmail(c: PoolClient, n: { kind: string; title: string; body: string | null; link: string | null; dedupe_key: string | null }) {
  const link = n.link ? appUrl() + (n.link.startsWith("/") ? n.link : `/${n.link}`) : appUrl();
  const lines: string[] = [n.title, "", n.body ?? ""];
  let html = `<p style="font:15px/1.5 Arial,sans-serif"><b>${esc(n.title)}</b></p>${n.body ? `<p style="font:14px/1.5 Arial,sans-serif">${bodyHtml(n.body)}</p>` : ""}`;
  const date = n.kind === "ceo_report" ? n.dedupe_key?.match(/^report:(\d{4}-\d{2}-\d{2})/)?.[1] : undefined;
  if (date) {
    const r = (await c.query("select body from kmc.reports where report_type = 'ceo_daily' and report_date = $1", [date])).rows[0];
    const kpis: Kpi[] = r?.body?.kpis ?? [];
    const risks: ReportItem[] = r?.body?.risks ?? [];
    if (kpis.length) {
      lines.push("", ...kpis.map((k) => `- ${k.label}: ${fmt(k)} (${k.source})`));
      html += `<table style="border-collapse:collapse;font:13px Arial,sans-serif">${kpis.map((k) => `<tr><td style="padding:4px 10px;border-bottom:1px solid #ddd">${esc(k.label)}</td><td style="padding:4px 10px;border-bottom:1px solid #ddd;text-align:right"><b>${esc(fmt(k))}</b></td><td style="padding:4px 10px;border-bottom:1px solid #ddd;color:#777">${esc(k.source)}</td></tr>`).join("")}</table>`;
    }
    if (risks.length) {
      lines.push("", "Rủi ro:", ...risks.map((x) => `- ${x.text}`));
      html += `<p style="font:14px Arial,sans-serif;margin-top:14px"><b>Rủi ro</b></p><ul style="font:13px Arial,sans-serif">${risks.map((x) => `<li>${esc(x.text)}</li>`).join("")}</ul>`;
    }
    if (r?.body?.data_as_of) lines.push("", `Số liệu đến: ${r.body.data_as_of}`);
    // D41-24: email 06:30 là email tổng hợp duy nhất của CEO → gộp phần kinh doanh + chăm sóc khách.
    await c.query("savepoint sales_section");
    try {
      const s = await morningSalesSection(c);
      lines.push(...s.text);
      html += s.html;
      await c.query("release savepoint sales_section");
    } catch (e) { await c.query("rollback to savepoint sales_section"); console.error("[mailer] sales section", (e as Error).message); }
  }
  lines.push("", `Mở: ${link}`, "", "Email tự động từ KAVIX AI Marketing Center (nội bộ).");
  html += `<p style="font:14px Arial,sans-serif;margin-top:16px"><a href="${esc(link)}">Mở trong hệ thống</a></p><p style="font:12px Arial,sans-serif;color:#888">Email tự động từ KAVIX AI Marketing Center (nội bộ).</p>`;
  return { subject: `[KAVIX] ${n.title}`.slice(0, 200), text: lines.join("\n"), html };
}

export async function emailNotifications(orgId: string): Promise<number> {
  const cfg = smtpConfigFromEnv();
  if (!cfg) return 0;
  const ctx = { orgId, actor: "system:mailer", role: "kmc_worker" as const };
  const claimed = await withOrg(ctx, async (c) => {
    const ks = await killSwitchActive(c, "channel:email");
    if (ks.active) return [];
    await c.query("update kmc.integrations set mode = case when mode = 'disabled' then 'read' else mode end where provider = 'email_internal'");
    const kinds = (await c.query("select value from kmc.org_settings where key = 'email_kinds'")).rows[0]?.value;
    const list: string[] = Array.isArray(kinds) ? kinds : DEFAULT_KINDS;
    const ceoKinds = (await c.query("select value from kmc.org_settings where key = 'email_kinds_ceo'")).rows[0]?.value;
    const ceoList: string[] = Array.isArray(ceoKinds) ? ceoKinds : CEO_KINDS;
    const off = (await c.query("select value from kmc.org_settings where key = 'email_opt_out'")).rows[0]?.value;
    const optOut: string[] = Array.isArray(off) ? off.map((x) => String(x).trim().toLowerCase()) : [];
    return (await c.query(
      `update kmc.notifications n set email_status = 'sending', email_attempts = email_attempts + 1
        where n.id in (select n2.id from kmc.notifications n2 join kmc.users u on u.id = n2.user_id
                        where u.status = 'active' and n2.kind = any(case when u.role = 'ceo' then $4::text[] else $1::text[] end)
                          and lower(u.email) <> all($5::text[])
                          and n2.created_at > now() - make_interval(hours => $2)
                          and (n2.email_status is null or (n2.email_status = 'failed' and n2.email_attempts < 3))
                        order by n2.created_at limit $3 for update of n2 skip locked)
        returning n.id, n.kind, n.title, n.body, n.link, n.dedupe_key, (select email from kmc.users where id = n.user_id) as email`,
      [list, MAX_AGE_H, MAX_PER_TICK, ceoList, optOut],
    )).rows as { id: string; kind: string; title: string; body: string | null; link: string | null; dedupe_key: string | null; email: string }[];
  });
  let sent = 0;
  for (const n of claimed) {
    try {
      const m = await withOrg(ctx, (c) => renderEmail(c, n));
      await sendMail(cfg, { to: n.email, ...m });
      await withOrg(ctx, (c) => c.query("update kmc.notifications set email_status = 'sent', emailed_at = now(), email_error = null where id = $1", [n.id]));
      sent++;
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      await withOrg(ctx, async (c) => {
        await c.query("update kmc.notifications set email_status = 'failed', email_error = $2 where id = $1", [n.id, msg]);
        await c.query("update kmc.integrations set health = 'error', last_error = $1, updated_at = now() where provider = 'email_internal'", [msg]);
      }).catch(() => undefined);
    }
  }
  if (sent) {
    await withOrg(ctx, (c) => c.query("update kmc.integrations set health = 'ok', last_sync_at = now(), last_error = $1, updated_at = now() where provider = 'email_internal'",
      [`Gửi qua ${cfg.host} từ ${cfg.from}`])).catch(() => undefined);
  }
  return sent;
}
