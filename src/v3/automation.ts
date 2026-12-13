/* KMC V3 — cửa vào cho n8n. n8n chỉ thu thập và gọi; LUẬT quyết định nằm ở đây (kiểm thử được, 0 đồng AI).
   Mọi lần chạy ghi kmc.automation_runs, chống trùng theo (workflow, execution_id). Không có thao tác nào gửi khách, đăng bài hay chi tiền. */
import { z } from "zod";
import type { PoolClient } from "pg";
import { AppError, sha256, stripAccents } from "@/lib/util";
import { createWorkflowRun } from "@/core/workflows";
import { importCompanies, getScoreTargets } from "@/core/dealer/import";
import { normalizeName, nameSimilarity, type RawCompany } from "@/core/dealer/normalize";

import { applyDecisions, type Decision } from "@/agents/verify";
import { saveSignals, type SignalKind } from "@/agents/market_scan";
import { ictDate, weekStart } from "@/core/engine/goals";
import { unitCosts, weeklyKpi } from "./ceo";
import { pendingSopEvents, ackSopEvents } from "@/v4/events";

export const WORKFLOW_LABEL: Record<string, string> = {
  N00: "Bắt lỗi workflow", N01: "Canh lead và sức khỏe hệ thống", N02: "Theo dõi đối thủ & quy chuẩn", N03: "Xác minh doanh nghiệp theo MST",
  N04: "Tin dự án, gói thầu (RSS)", N05: "Kiểm tra SEO kavix.vn", N06: "Báo cáo thị trường & hiệu quả tuần", N07: "Nhập danh sách doanh nghiệp",
};
const Meta = { workflow: z.string().regex(/^N\d{2}$/), execution_id: z.string().min(1).max(80) };
const run = async (c: PoolClient, orgId: string, m: { workflow: string; execution_id: string }, r: { status: "success" | "partial" | "error"; in?: number; fresh?: number; dup?: number; rejected?: number; error?: string | null; detail?: unknown }) =>
  c.query(`insert into kmc.automation_runs (org_id, workflow_key, execution_id, status, items_in, items_new, items_dup, items_rejected, error, detail) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           on conflict (org_id, workflow_key, execution_id) do nothing`,
    [orgId, m.workflow, m.execution_id, r.status, r.in ?? 0, r.fresh ?? 0, r.dup ?? 0, r.rejected ?? 0, r.error?.slice(0, 500) ?? null, JSON.stringify(r.detail ?? {})]);
const seen = async (c: PoolClient, m: { workflow: string; execution_id: string }) => (await c.query("select detail from kmc.automation_runs where workflow_key = $1 and execution_id = $2", [m.workflow, m.execution_id])).rows[0];

type Action = (c: PoolClient, orgId: string, body: unknown) => Promise<unknown>;
const action = <T>(schema: z.ZodType<T>, fn: (c: PoolClient, orgId: string, b: T) => Promise<unknown>): Action => async (c, orgId, body) => {
  const p = schema.safeParse(body);
  if (!p.success) throw new AppError("VALIDATION", p.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), 422);
  const m = p.data as unknown as { workflow?: string; execution_id?: string };
  if (m.workflow && m.execution_id) {
    const d = await seen(c, m as { workflow: string; execution_id: string });
    if (d) return { ok: true, duplicate: true };
  }
  return fn(c, orgId, p.data);
};

// ------------------------------------------------------------------ Luật

/** Gói chữ trang web: bỏ thẻ, số đếm, ngày giờ (đổi mỗi lần tải) để chỉ báo khi nội dung thật sự đổi. */
export function pageText(html: string): string {
  return html.replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<\/(p|div|li|h\d|tr|td|br|section|article)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#?\w+;/g, " ").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l.length >= 25).join("\n").slice(0, 20_000);
}
const stableLine = (l: string) => stripAccents(l).replace(/\d{1,2}:\d{2}(:\d{2})?|\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?|\b\d+ (luot xem|views?|binh luan|ngay truoc|gio truoc|phut truoc)/g, "").replace(/\s+/g, " ").trim();
export function newLines(before: string, after: string): string[] {
  const old = new Set(before.split("\n").map(stableLine));
  return after.split("\n").filter((l) => !old.has(stableLine(l)));
}

const TOPIC: { kind: SignalKind; re: RegExp; line: "F120" | "CTRL" | null; cat: string }[] = [
  { kind: "tender", re: /(goi thau|moi thau|dau thau|trung thau|e-hsmt|chao hang canh tranh)/, line: "F120", cat: "nha_thau_pccc" },
  { kind: "regulation", re: /(quy chuan|tieu chuan|qcvn|tcvn|nghi dinh|thong tu).{0,60}(pccc|phong chay|chong chay|cap dien|day dien|bao chay)/, line: "F120", cat: "nha_thau_pccc" },
  { kind: "project", re: /(khoi cong|chu truong dau tu|dong tho|xay dung (moi|nha may|benh vien|truong)|khu cong nghiep|cum cong nghiep|nha xuong|to hop|toa nha|chung cu|benh vien)/, line: "F120", cat: "nha_thau_me" },
];
const NEEDED = /(pccc|phong chay|bao chay|co dien|dien nhe|bms|m&e|he thong dien|nha xuong|nha may|khu cong nghiep|cum cong nghiep|benh vien|truong hoc|chung cu|toa nha|trung tam thuong mai|cap dien|chong chay)/;

/** Tin RSS → cơ hội? Cần đúng tỉnh mục tiêu (trừ quy chuẩn) VÀ đúng loại việc có dùng cáp. */
export function classifyNews(title: string, summary: string, provinces: string[]): { kind: SignalKind; province: string | null; line: "F120" | "CTRL" | null; cat: string } | null {
  const t = stripAccents(`${title} ${summary}`).toLowerCase();
  const prov = provinces.find((p) => new RegExp(`(^|[^a-z])${stripAccents(p).toLowerCase()}([^a-z]|$)`).test(t)) ?? null;
  const hit = TOPIC.find((x) => x.re.test(t));
  if (!hit) return null;
  if (hit.kind !== "regulation" && (!prov || !NEEDED.test(t))) return null;
  return { kind: hit.kind, province: hit.kind === "regulation" ? prov : prov, line: /(bms|dien nhe|dieu khien)/.test(t) ? "CTRL" : hit.line, cat: hit.cat };
}
const NEWS_ACTION: Partial<Record<SignalKind, string>> = {
  tender: "Tìm nhà thầu tham gia gói thầu, chuẩn bị hồ sơ F120 cho Sales (không tự liên hệ).",
  project: "Tìm tổng thầu và nhà thầu cơ điện/PCCC của dự án, lập hồ sơ doanh nghiệp.",
  regulation: "Đối chiếu văn bản gốc rồi đề xuất bài hướng dẫn cho nhà thầu.",
};

/** Xác minh bằng tên đăng ký theo MST (API tra cứu công khai). Tên không khớp → không xác minh, gắn cờ. */
export function decideByRegistry(co: { id: string; legal_name: string; tax_code: string | null }, r: { tax_code: string; name: string | null; url: string }): Decision {
  const base = { company_id: co.id, verified: false, tax_code: null, registry_url: r.url, title: r.name };
  if (!co.tax_code || co.tax_code.replace(/\s/g, "") !== r.tax_code) return { ...base, reason: "MST không trùng hồ sơ" };
  if (!r.name) return { ...base, reason: "Không có dữ liệu đăng ký cho MST này", flag: "MST không tra được" };
  const a = normalizeName(co.legal_name), b = normalizeName(r.name), sim = nameSimilarity(a, b);
  if (sim < 0.6 && !(a.length >= 4 && b.includes(a))) return { ...base, reason: `Tên đăng ký "${r.name}" không khớp hồ sơ (độ giống ${sim.toFixed(2)})`, flag: "Tên không khớp đăng ký MST" };
  return { company_id: co.id, verified: true, tax_code: r.tax_code, registry_url: r.url, title: `${r.tax_code} - ${r.name}`, reason: `Khớp MST ${r.tax_code} và tên đăng ký (độ giống ${sim.toFixed(2)})` };
}

export interface SeoIssue { url: string; code: string; level: "cao" | "vừa" | "thấp"; text: string }
export function auditPage(url: string, status: number, html: string): SeoIssue[] {
  const out: SeoIssue[] = [];
  const add = (code: string, level: SeoIssue["level"], text: string) => out.push({ url, code, level, text });
  if (!status) { add("unreachable", "vừa", "Không tải được trang lúc kiểm tra (mạng hoặc tường lửa)"); return out; }
  if (status !== 200) { add("status", "cao", `Trang trả mã ${status}`); return out; }
  const pick = (re: RegExp) => re.exec(html)?.[1]?.replace(/\s+/g, " ").trim() ?? "";
  const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const desc = pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) || pick(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const h1 = (html.match(/<h1[\s>]/gi) ?? []).length;
  if (/<meta[^>]+name=["']robots["'][^>]+noindex/i.test(html)) add("noindex", "cao", "Trang đang chặn Google (noindex)");
  if (!title) add("title_missing", "cao", "Thiếu tiêu đề trang"); else if (title.length > 70) add("title_long", "thấp", `Tiêu đề dài ${title.length} ký tự (nên ≤ 60)`);
  if (!desc) add("desc_missing", "vừa", "Thiếu mô tả trang"); else if (desc.length > 170) add("desc_long", "thấp", `Mô tả dài ${desc.length} ký tự (nên ≤ 155)`);
  if (h1 === 0) add("h1_missing", "vừa", "Thiếu H1"); else if (h1 > 1) add("h1_many", "thấp", `Có ${h1} thẻ H1`);
  if (!/rel=["']canonical["']/i.test(html)) add("canonical", "vừa", "Thiếu canonical");
  const noAlt = (html.match(/<img\b(?![^>]*\balt=["'][^"']+["'])[^>]*>/gi) ?? []).length;
  if (noAlt > 3) add("alt", "thấp", `${noAlt} ảnh chưa có mô tả (alt)`);
  if (!/(báo giá|bao-gia|đăng ký đại lý|liên hệ|tel:|wpcf7|<form)/i.test(html)) add("cta", "vừa", "Trang không có lời kêu gọi / form liên hệ");
  if (!/application\/ld\+json/i.test(html)) add("schema", "thấp", "Chưa có dữ liệu cấu trúc (schema)");
  return out;
}

// ------------------------------------------------------------------ Hành động n8n gọi được

export const GET_ACTIONS: Record<string, (c: PoolClient, orgId: string) => Promise<unknown>> = {
  // V4: sự kiện SOP chờ n8n N08 gửi tới Paperclip (đánh thức A01).
  "sop-events": (c, orgId) => pendingSopEvents(c, orgId),
  "watch-list": async (c) => ({ pages: (await c.query("select id, url, label, kind from kmc.watched_pages where enabled and kind in ('competitor','regulation') and fail_count < 10 order by last_checked_at nulls first limit 30")).rows }),
  "feed-list": async (c) => ({ feeds: (await c.query("select id, url, label from kmc.watched_pages where enabled and kind = 'feed' and fail_count < 10 order by last_checked_at nulls first limit 30")).rows }),
  "verify-queue": async (c) => ({ companies: (await c.query(
    `select id, tax_code from kmc.companies where verified_at is null and status not in ('rejected','merged') and tax_code ~ '^\\d{10}(-\\d{3})?$' and verify_attempts < 3
        and (verify_last_at is null or verify_last_at < now() - interval '3 days') order by (tier = 'A') desc, fit_score desc nulls last limit 20`)).rows }),
  "site-pages": async (c) => {
    const inv = (await c.query("select value from kmc.org_settings where key = 'site_inventory'")).rows[0]?.value as { urls?: string[] } | undefined;
    const pub = (await c.query("select distinct url from kmc.publications where environment = 'production' and status = 'published' and url ~ '^https://'")).rows.map((r) => r.url as string);
    return { pages: [...new Set([...(inv?.urls ?? []), ...pub])].filter((u) => u.startsWith(process.env.V3_SITE_BASE ?? "https://kavix.vn/")).slice(0, 60).map((url) => ({ url })) };
  },
  status: async (c) => {
    const one = async (sql: string) => Number((await c.query(sql)).rows[0].n);
    const s = {
      engine_min_ago: (await c.query("select round(extract(epoch from now() - max(started_at))/60)::int n from kmc.engine_runs")).rows[0].n as number | null,
      leads_overdue: await one("select count(*) n from kmc.leads where stage in ('new','qualifying') and sla_due_at < now() and not is_test"),
      leads_new_24h: await one("select count(*) n from kmc.leads where created_at > now() - interval '24 hours' and not is_test"),
      tasks_stuck: await one("select count(*) n from kmc.tasks where status in ('blocked','failed') and updated_at > now() - interval '24 hours'"),
      dead_letters: await one("select count(*) n from kmc.dead_letters where replayed_at is null"),
      approvals_pending: await one("select count(*) n from kmc.approvals where status = 'pending' and expires_at > now()"),
      cost_unknown: await one("select count(*) n from kmc.cost_reservations where status = 'unknown'"),
      kill_switch: await one("select count(*) n from kmc.control_flags where scope = 'all' and active"),
      engine_limit_min: engineLimitMin((await c.query("select value->>'orchestrator' o, (value->>'enabled')::boolean e from kmc.org_settings where key = 'v3'")).rows.some((r) => r.e && r.o === "paperclip")),
    };
    const alerts = [
      ...(s.engine_min_ago !== null && s.engine_min_ago > s.engine_limit_min ? [`Vòng tự chủ ngừng ${s.engine_min_ago} phút`] : []),
      ...(s.leads_overdue ? [`${s.leads_overdue} lead quá hạn liên hệ`] : []),
      ...(s.dead_letters ? [`${s.dead_letters} mục lỗi hẳn chờ xử lý`] : []),
      ...(s.cost_unknown ? ["Có lượt gọi AI chưa rõ chi phí — AI đang tạm dừng"] : []),
    ];
    return { ...s, ok: alerts.length === 0, alerts };
  },
};

/** Ngưỡng báo "vòng tự chủ ngừng" (phút). KMC tự điều phối: vòng chạy 15 phút/lần → báo sau 60 phút.
    Paperclip điều phối: vòng mở theo nhịp CMO "5 6-22/2" giờ Việt Nam (integrations/paperclip/provision.mjs) → chỉ báo khi
    nhịp gần nhất đã qua 30 phút mà vòng chưa chạy từ lúc đó; ban đêm không báo. */
export function engineLimitMin(paperclip: boolean, now = new Date()): number {
  if (!paperclip) return 60;
  const vn = new Date(now.getTime() + 7 * 3600_000);
  const mins = vn.getUTCHours() * 60 + vn.getUTCMinutes();
  const beats = [6, 8, 10, 12, 14, 16, 18, 20, 22].map((h) => h * 60 + 5);
  const last = beats.filter((b) => b <= mins).pop();
  const since = last === undefined ? mins + 24 * 60 - beats[beats.length - 1] : mins - last;
  return since + (since >= 30 ? 10 : 130);
}

/** Quy trình n8n được phép kích hoạt theo sự kiện (không quy trình nào liên hệ khách / đăng bài) + trần lần/ngày. */
const TRIGGERABLE: Record<string, number> = { W15: 3, W19: 2, W21: 3, W17: 6 };

export const POST_ACTIONS: Record<string, Action> = {
  "sop-events-ack": action(z.object({ ids: z.array(z.string().uuid()).max(20), ok: z.boolean(), error: z.string().max(500).nullish() }), (c, _o, b) => ackSopEvents(c, b.ids, b.ok, b.error)),
  run: action(z.object({ ...Meta, status: z.enum(["success", "partial", "error"]), error: z.string().max(2000).nullish(), detail: z.record(z.string(), z.unknown()).optional() }), async (c, orgId, b) => {
    await run(c, orgId, b, { status: b.status, error: b.error, detail: b.detail });
    if (b.status === "error") await c.query(
      `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key) select $1, u.id, 'automation_error', $2, $3, '/automation', $4 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('admin','ceo') on conflict do nothing`,
      [orgId, `Workflow ${b.workflow} lỗi: ${WORKFLOW_LABEL[b.workflow] ?? ""}`.slice(0, 200), (b.error ?? "Không rõ lỗi").slice(0, 1000), `n8n:${b.workflow}:${ictDate()}`]);
    return { ok: true };
  }),
  alert: action(z.object({ ...Meta, alerts: z.array(z.string().max(300)).max(20) }), async (c, orgId, b) => {
    for (const a of b.alerts) await c.query(
      `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key) select $1, u.id, 'automation_alert', $2, $2, '/automation', $3 || ':' || u.id from kmc.users u where u.status = 'active' and u.role in ('admin','ceo') on conflict do nothing`,
      [orgId, a.slice(0, 200), `alert:${ictDate()}:${sha256(a.replace(/\d+/g, "#")).slice(0, 16)}`]);
    await run(c, orgId, b, { status: "success", in: b.alerts.length, fresh: b.alerts.length, detail: { alerts: b.alerts } });
    return { ok: true, alerts: b.alerts.length };
  }),
  companies: action(z.object({ ...Meta, companies: z.array(z.record(z.string(), z.unknown())).max(200) }), async (c, orgId, b) => {
    const rows = b.companies.map((x) => ({ ...x, legal_name: String(x.legal_name ?? ""), source_url: String(x.source_url ?? "") })) as RawCompany[];
    const st = await importCompanies(c, orgId, rows, `n8n:${b.workflow}`);
    await run(c, orgId, b, { status: st.rejected.length ? "partial" : "success", in: st.received, fresh: st.created, dup: st.merged_exact + st.sent_to_review, rejected: st.rejected.length, detail: { rejected: st.rejected.slice(0, 10) } });
    return { ok: true, created: st.created, merged: st.merged_exact, review: st.sent_to_review, rejected: st.rejected.length };
  }),
  verifications: action(z.object({ ...Meta, results: z.array(z.object({ company_id: z.string().uuid(), tax_code: z.string().max(20), name: z.string().max(300).nullish(), url: z.string().url().max(300) })).max(50) }), async (c, orgId, b) => {
    const ds: Decision[] = [];
    for (const r of b.results) {
      const co = (await c.query("select id, legal_name, tax_code from kmc.companies where id = $1 and verified_at is null", [r.company_id])).rows[0];
      if (co) ds.push(decideByRegistry(co, { tax_code: r.tax_code, name: r.name ?? null, url: r.url }));
    }
    const res = await applyDecisions(c, orgId, ds, "registry_api");
    await run(c, orgId, b, { status: "success", in: b.results.length, fresh: res.verified, rejected: res.flagged + res.failed, detail: { reasons: ds.filter((d) => !d.verified).map((d) => d.reason).slice(0, 10) } });
    return { ok: true, ...res };
  }),
  pages: action(z.object({ ...Meta, pages: z.array(z.object({ id: z.string().uuid(), status: z.number().int(), html: z.string().max(2_000_000).nullish(), error: z.string().max(300).nullish() })).max(40) }), async (c, orgId, b) => {
    let changed = 0, failed = 0;
    for (const p of b.pages) {
      const w = (await c.query("select * from kmc.watched_pages where id = $1 for update", [p.id])).rows[0];
      if (!w) continue;
      const text = p.status === 200 ? pageText(p.html ?? "") : "";
      if (!text) { failed++; await c.query("update kmc.watched_pages set last_checked_at = now(), fail_count = fail_count + 1, last_error = $2, updated_at = now() where id = $1", [w.id, p.error ?? `HTTP ${p.status}`]); continue; }
      const add = w.last_text ? newLines(w.last_text, text) : [];
      const real = w.last_text && add.join(" ").length >= 60;   // lần đầu chỉ lưu mốc; thay đổi vụn (< 60 ký tự) không báo
      if (real) {
        changed++;
        await saveSignals(c, orgId, null, [{ type: w.kind === "regulation" ? "regulation" : "competitor", title: `${w.label}: trang có nội dung mới`, summary: add.slice(0, 4).join(" · ").slice(0, 480), source_url: w.url, date: ictDate(), province: null,
          action: w.kind === "regulation" ? "Đọc văn bản gốc, xác nhận hiệu lực rồi mới dùng trong nội dung." : "Đọc thay đổi, đánh giá ảnh hưởng tới KAVIX; không so sánh công khai." }], `${ictDate()}:${sha256(text).slice(0, 8)}`);
      }
      await c.query("update kmc.watched_pages set last_checked_at = now(), last_hash = $2, last_text = $3, last_changed_at = case when $4 then now() else last_changed_at end, last_error = null, fail_count = 0, updated_at = now() where id = $1", [w.id, sha256(text), text, real]);
    }
    await run(c, orgId, b, { status: failed ? "partial" : "success", in: b.pages.length, fresh: changed, rejected: failed });
    return { ok: true, changed, failed };
  }),
  news: action(z.object({ ...Meta, items: z.array(z.object({ title: z.string().max(400), link: z.string().url().max(500), date: z.string().max(40).nullish(), summary: z.string().max(4000).nullish() })).max(300) }), async (c, orgId, b) => {
    const provinces = (await getScoreTargets(c)).primary;
    let fresh = 0, dup = 0, off = 0;
    for (const x of b.items) {
      const k = classifyNews(x.title, x.summary ?? "", provinces);
      if (!k) { off++; continue; }
      if ((await c.query("select 1 from kmc.market_signals where source_url = $1 limit 1", [x.link])).rowCount) { dup++; continue; }
      const d = x.date ? new Date(x.date) : null;
      const date = d && !isNaN(d.getTime()) ? ictDate(d) : null;
      const sum = pageText(`<p>${x.summary ?? ""}</p>`) || (x.summary ?? "").replace(/<[^>]+>/g, " ").trim() || x.title;
      const r = await saveSignals(c, orgId, null, [{ type: k.kind, title: x.title.slice(0, 200), summary: sum.slice(0, 480), source_url: x.link, date, province: k.province, product_line: k.line, customer_category: k.cat as never, action: NEWS_ACTION[k.kind] ?? "Xem và đánh giá." }], ictDate());
      if (r.signals) fresh++; else dup++;
    }
    await c.query("update kmc.watched_pages set last_checked_at = now(), updated_at = now() where kind = 'feed' and enabled");
    await run(c, orgId, b, { status: "success", in: b.items.length, fresh, dup, rejected: off });
    return { ok: true, fresh, dup, off_topic: off };
  }),
  seo: action(z.object({ ...Meta, pages: z.array(z.object({ url: z.string().url(), status: z.number().int(), html: z.string().max(2_000_000).nullish() })).max(60) }), async (c, orgId, b) => {
    const issues = b.pages.flatMap((p) => auditPage(p.url, p.status, p.html ?? ""));
    for (const [name, value] of [["seo_pages_checked", b.pages.length], ["seo_issues_high", issues.filter((i) => i.level === "cao").length], ["seo_issues_all", issues.length]] as const) await c.query(
      `insert into kmc.metrics_daily (org_id, date, channel, metric_name, dimension, value, source_ref, synced_at) values ($1,$2,'site_audit',$3,'',$4,'n8n:N05',now())
       on conflict (org_id, date, channel, coalesce(campaign_id, '00000000-0000-0000-0000-000000000000'::uuid), metric_name, dimension) do update set value = excluded.value, synced_at = now()`, [orgId, ictDate(), name, value]);
    await run(c, orgId, b, { status: "success", in: b.pages.length, fresh: issues.length, detail: { issues: issues.sort((a, z2) => ["cao", "vừa", "thấp"].indexOf(a.level) - ["cao", "vừa", "thấp"].indexOf(z2.level)).slice(0, 60) } });
    return { ok: true, pages: b.pages.length, issues: issues.length };
  }),
  "weekly-report": action(z.object({ ...Meta }), async (c, orgId, b) => {
    const body = await weeklyReport(c);
    const wk = weekStart(ictDate());
    await c.query("insert into kmc.reports (org_id, report_type, report_date, data_as_of, body) values ($1,'market',$2,now(),$3) on conflict (org_id, report_type, report_date) do update set data_as_of = now(), body = excluded.body", [orgId, wk, JSON.stringify(body)]);
    await run(c, orgId, b, { status: "success", fresh: 1, detail: { week: wk } });
    return { ok: true, week: wk };
  }),
  trigger: action(z.object({ ...Meta, kmc_workflow: z.string(), params: z.record(z.string(), z.unknown()).default({}), key: z.string().min(3).max(120) }), async (c, orgId, b) => {
    const cap = TRIGGERABLE[b.kmc_workflow];
    if (!cap) throw new AppError("FORBIDDEN", `n8n không được mở ${b.kmc_workflow}`, 403);
    const today = Number((await c.query("select count(*) n from kmc.tasks where created_by = 'n8n' and workflow_id = $1 and id = root_id and created_at > now() - interval '24 hours'", [b.kmc_workflow])).rows[0].n);
    if (today >= cap) { await run(c, orgId, b, { status: "success", dup: 1, detail: { skipped: "đủ lần/ngày" } }); return { ok: true, skipped: `đủ ${cap} lần/ngày` }; }
    const r = await createWorkflowRun(c, { orgId, workflowId: b.kmc_workflow, params: b.params, createdBy: "n8n", runKey: `n8n:${b.key}` });
    await run(c, orgId, b, { status: "success", in: 1, fresh: r.duplicate ? 0 : 1, dup: r.duplicate ? 1 : 0, detail: { root: r.rootId } });
    return { ok: true, root_id: r.rootId, duplicate: r.duplicate };
  }),
};

/** Báo cáo tuần: thị trường + hiệu quả marketing. Toàn bộ bằng SQL (0 đồng AI); thiếu dữ liệu ghi null, không điền số 0 thay thế. */
export async function weeklyReport(c: PoolClient) {
  const q = async (sql: string) => (await c.query(sql)).rows;
  return {
    kpi: await weeklyKpi(c), unit_costs: await unitCosts(c, 7),
    opportunities: await q("select kind, title, province, source_url, confidence::float, action, route_agent, due_at from kmc.market_signals where created_at > now() - interval '7 days' and status in ('new','in_progress') and confidence >= 0.5 order by confidence desc, created_at desc limit 10"),
    competitors: await q("select title, summary, source_url from kmc.market_signals where created_at > now() - interval '7 days' and kind in ('competitor','price') order by created_at desc limit 8"),
    regulations: await q("select title, summary, source_url, confidence::float from kmc.market_signals where created_at > now() - interval '7 days' and kind = 'regulation' order by created_at desc limit 5"),
    search: (await q("select sum(value) filter (where metric_name = 'clicks')::float clicks, sum(value) filter (where metric_name = 'impressions')::float impressions from kmc.metrics_daily where channel = 'gsc' and dimension = '' and date > current_date - 8"))[0],
    automation: await q("select workflow_key, count(*)::int runs, count(*) filter (where status = 'error')::int errors, sum(items_new)::int fresh from kmc.automation_runs where created_at > now() - interval '7 days' group by 1 order by 1"),
  };
}
