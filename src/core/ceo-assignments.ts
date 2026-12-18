/** CEO 07/12/2026: mọi việc CEO giao cho A01 (W10) phải có báo cáo trả lời.
 *  1) Nhận việc: phương án, hành động đã làm, tình trạng, dự kiến xong, giờ hẹn báo cáo.
 *  2) Chưa xong khi tới hẹn: báo tiến độ + giờ xong mới (và báo ngay khi việc anh duyệt bắt đầu chạy).
 *  3) Xong: báo cáo tổng hợp kết quả từng việc + số liệu (bước việc, nội dung, chi phí AI, số liệu kênh 7 ngày).
 *  Chỉ dùng SQL + mẫu câu cố định: không gọi AI, không tốn tiền, không bịa số. */
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { WORKFLOWS, createWorkflowRun } from "./workflows";
import { appUrl } from "./mailer";
import { fmtDateTime, fmtVnd, ictDate, stripAccents } from "@/lib/util";
import { CHARTERS } from "@/agents/charter";
import { postMessage, threadForAssignment } from "./threads";

/** Kết quả CEO nhận được (khác với "các bước đã chạy xong"). */
export type Outcome = "full" | "partial" | "none";
export const REPORT_KIND = "ceo_task_report";
const H = 3600_000;
const MAX_REPORTS = 8;          // sau 8 lần báo mà vẫn chưa xong → đóng bằng báo cáo tổng hợp, nêu rõ việc còn dở
const MIN_GAP_H = 4;            // không báo tiến độ dày hơn 4 giờ/lần (trừ khi có việc mới bắt đầu)
const WAIT_CEO_H = 24;
const ANSWER_WAIT_MIN = 30;     // chờ A01 viết câu trả lời chuyên gia tối đa 30 phút, quá thì gửi bản số liệu          // việc chờ anh duyệt/bổ sung: nhắc lại sau 24 giờ

/** Sản phẩm CEO hay yêu cầu mà đội AI CHƯA có quy trình tự làm ra (không file nào được tạo). Trả về tên sản phẩm, hoặc null.
 *  Lỗi thật 07/12/2026: CEO giao "chuẩn bị bộ catalog hoàn thiện", hệ thống chạy báo cáo số liệu rồi ghi "Hoàn thành". */
const MAKE = "(chuan bi|thiet ke|soan|tao|xay dung|dung|hoan thien|quay|in an|san xuat|lam)";
const CANNOT_MAKE: [RegExp, string][] = [
  [/catalog(ue)?/, "catalog"], [/brochure|to gap|to roi/, "tờ gấp"], [/ho so nang luc|profile cong ty/, "hồ sơ năng lực"], [/banner|poster|standee/, "banner/poster"],
  [/video|clip/, "video"], [/slide|powerpoint/, "bộ slide"], [/logo|bo nhan dien/, "bộ nhận diện"], [/\bfile pdf\b/, "file PDF"],
];
export function unsupportedDeliverable(request: string): string | null {
  const s = stripAccents(request).toLowerCase();
  for (const [re, name] of CANNOT_MAKE) {
    const m = new RegExp(`\\b${MAKE}\\b[^.?!]{0,40}(${re.source})`).exec(s);
    if (m && !/(noi dung|kich ban|de cuong|y tuong)/.test(m[0])) return name; // "soạn nội dung catalog" là việc chữ, đội AI làm được
  }
  return null;
}

const TERMINAL = new Set(["succeeded", "failed", "cancelled", "needs_review"]);

export interface ReceiptInput {
  request: string;
  runs: { rootId: string; workflowId: string; params: Record<string, unknown> }[];
  approvals: { id: string; description: string; workflowId?: string }[];
  clarifications: string[];
  notes: string[];
  warnings: string[];
  /** A01's expert section (understanding, assessment, plan) — rendered on top when AI was available. */
  expert?: string[];
}

const q = (s: string, n = 300) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const steps = (wf: string) => (WORKFLOWS[wf]?.steps ?? []).map((s) => `${s.title} (${s.agent})`).join(" → ");
const ROLE = Object.fromEntries(CHARTERS.map((x) => [x.id, x.role]));
const runName = (wf: string, p: Record<string, unknown>) => `${WORKFLOWS[wf]?.name ?? wf}${p.keyword ? ` "${p.keyword}"` : ""}${Array.isArray(p.provinces) && p.provinces.length ? ` (${(p.provinces as string[]).join(", ")})` : ""}`;

async function send(c: PoolClient, orgId: string, taskId: string, n: number, kind: "receipt" | "progress" | "update" | "final", title: string, text: string, notify = true, outcome?: Outcome) {
  if (notify) await c.query(
    `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
     select $1, u.id, $2, $3, $4, $5, $6 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = 'ceo'
     on conflict do nothing`,
    [orgId, REPORT_KIND, title.slice(0, 200), text.slice(0, 6000), `/tasks/${taskId}`, `assign:${taskId}:${n}`],
  );
  await c.query("update kmc.ceo_assignments set reports = reports || $2::jsonb, report_count = report_count + 1 where task_id = $1",
    [taskId, JSON.stringify([{ kind, at: new Date().toISOString(), title, text, ...(outcome ? { outcome } : {}) }])]);
  // Same report in the assignment's conversation, so the CEO can answer right below it.
  const a = (await c.query("select request, thread_id from kmc.ceo_assignments where task_id = $1", [taskId])).rows[0] as { request: string; thread_id: string | null } | undefined;
  if (a) {
    const threadId = a.thread_id ?? await threadForAssignment(c, orgId, taskId, a.request, "agent:A01");
    if (!a.thread_id) await c.query("update kmc.ceo_assignments set thread_id = $2 where task_id = $1", [taskId, threadId]);
    await postMessage(c, { orgId, threadId, author: "agent:A01", kind: "report", body: `${title}\n\n${text}`, refTaskId: taskId, meta: { report_kind: kind }, unread: notify });
  }
}

/** Báo cáo nhận việc — gọi ngay khi A01 lập xong kế hoạch W10 (cùng transaction). Trả về nội dung báo cáo. */
export async function openAssignment(c: PoolClient, orgId: string, taskId: string, inp: ReceiptInput, now = new Date()): Promise<string> {
  const base = appUrl();
  const rootIds = inp.runs.map((r) => r.rootId);
  const eta: Date | null = rootIds.length
    ? (await c.query("select max(due_at) m from kmc.tasks where root_id = any($1)", [rootIds])).rows[0]?.m ?? null
    : null;
  const waitHours = inp.approvals.map((a) => Math.max(0, ...(WORKFLOWS[a.workflowId ?? ""]?.steps ?? []).map((s) => s.dueHours)));
  const state = rootIds.length ? "Đang thực hiện" : inp.approvals.length ? "Chờ anh duyệt đề xuất" : inp.clarifications.length ? "Chờ anh bổ sung thông tin" : "Chưa có việc nào chạy được";
  const next = eta ? new Date(Math.max(eta.getTime(), now.getTime() + H)) : new Date(now.getTime() + WAIT_CEO_H * H);

  const L: string[] = [`Giám đốc AI (A01) đã nhận việc lúc ${fmtDateTime(now)}.`, `Yêu cầu của anh: "${q(inp.request, 400)}"`, ""];
  if (inp.expert?.length) {
    L.push(...inp.expert, "");
  } else {
    L.push("PHƯƠNG ÁN");
    for (const r of inp.runs) L.push(`- ${runName(r.workflowId, r.params)}: ${steps(r.workflowId)}.`);
    for (const a of inp.approvals) L.push(`- Đề xuất (cần anh duyệt): ${q(a.description.replace(/\s*→ Duyệt để chạy:.*$/, ""), 300)}`);
    for (const n of inp.notes) L.push(`- ${q(n, 400)}`);
    if (!inp.runs.length && !inp.approvals.length && !inp.notes.length) L.push("- Chưa lập được phương án tự động cho yêu cầu này (xem phần cần anh bổ sung).");
    L.push("");
  }
  L.push("HÀNH ĐỘNG ĐÃ LÀM");
  if (inp.runs.length) L.push(`- Đã giao ${inp.runs.length} chuỗi việc cho các Agent:`, ...inp.runs.map((r) => `  • ${runName(r.workflowId, r.params)} — ${base}/tasks/${r.rootId}`));
  if (inp.approvals.length) L.push(`- Đã gửi ${inp.approvals.length} đề xuất vào Phê duyệt:`, ...inp.approvals.map((a) => `  • ${q(a.description.replace(/\s*→ Duyệt để chạy:.*$/, ""), 160)} — ${base}/approvals/${a.id}`));
  if (!inp.runs.length && !inp.approvals.length) L.push("- Chưa giao việc nào (đang chờ thông tin từ anh).");
  for (const w of inp.warnings.filter((w) => !/^Lập kế hoạch bằng luật/.test(w))) L.push(`- Lưu ý: ${q(w, 200)}`);
  if (inp.clarifications.length) L.push("", "CẦN ANH BỔ SUNG", ...inp.clarifications.map((m) => `- ${q(m, 300)}`));
  L.push("", `TÌNH TRẠNG: ${state}`);
  if (eta) L.push(`DỰ KIẾN XONG: ${fmtDateTime(eta)}`);
  else if (inp.approvals.length) L.push(`DỰ KIẾN XONG: khoảng ${Math.max(...waitHours, 1)} giờ sau khi anh duyệt`);
  L.push(`A01 sẽ tự gửi ${eta ? "báo cáo kết quả kèm số liệu" : "báo cáo tình hình"} lúc ${fmtDateTime(next)}${eta ? "; nếu chưa xong sẽ báo rõ lý do và giờ xong mới" : ""}.`);
  const text = L.join("\n");

  await c.query(
    `insert into kmc.ceo_assignments (task_id, org_id, request, eta, next_report_at, known_runs) values ($1,$2,$3,$4,$5,$6)
     on conflict (task_id) do nothing`,
    [taskId, orgId, inp.request.slice(0, 2000), eta, next, rootIds.length],
  );
  // Conversation for this assignment: started from the chat (thread exists) or from "Giao việc" (create it with the CEO's request).
  const tk = (await c.query("select created_by, input_json->>'thread_id' thread_id from kmc.tasks where id = $1", [taskId])).rows[0] as { created_by?: string; thread_id?: string | null } | undefined;
  const owner = tk?.created_by;
  // Started from the chat (thread created with it) or asked for inside a conversation (params.thread_id) → report there.
  const existing = ((await c.query("select id from kmc.threads where task_id = $1", [taskId])).rows[0]?.id as string | undefined)
    ?? ((tk?.thread_id && (await c.query("select id from kmc.threads where id = $1", [tk.thread_id])).rows[0]?.id) as string | undefined);
  const threadId = existing ?? await threadForAssignment(c, orgId, taskId, inp.request, owner?.startsWith("user:") ? owner : "agent:A01");
  if (!existing) await postMessage(c, { orgId, threadId, author: owner?.startsWith("user:") ? owner : "agent:A01", body: inp.request.slice(0, 4000) });
  await c.query("update kmc.ceo_assignments set thread_id = $2 where task_id = $1", [taskId, threadId]);
  await send(c, orgId, taskId, 0, "receipt", `A01 nhận việc: ${q(inp.request, 70)}`, text);
  return text;
}

interface Row { task_id: string; org_id: string; request: string; eta: Date | null; next_report_at: Date; known_runs: number; report_count: number; created_at: Date; runs: number; last_at: string | null }
interface T { id: string; root_id: string; agent_id: string; title: string; status: string; due_at: Date; finished_at: Date | null; last_error: string | null; summary: string | null; missing: string[] | null; created_at: Date }

/** Gom dữ liệu thật của một việc CEO giao. */
async function gather(c: PoolClient, a: Row) {
  const roots = (await c.query("select id, workflow_id, title, input_json from kmc.tasks where parent_id = $1 and id = root_id order by created_at", [a.task_id])).rows as { id: string; workflow_id: string; title: string; input_json: Record<string, unknown> }[];
  const rootIds = roots.map((r) => r.id);
  const tasks = (await c.query(
    `select id, root_id, agent_id, title, status, due_at, finished_at, last_error, output_json->>'summary' summary, output_json->'missing_inputs' missing, created_at
       from kmc.tasks where root_id = any($1) order by created_at`, [rootIds])).rows as T[];
  const ids = [a.task_id, ...tasks.map((t) => t.id)];
  const cost = Number((await c.query("select coalesce(sum(cost_vnd),0) s from kmc.agent_runs where task_id = any($1)", [ids])).rows[0].s);
  const content = (await c.query(
    `select ci.id, ci.title, ci.status, (select p.url from kmc.publications p where p.content_item_id = ci.id and p.status = 'published' and p.url is not null order by p.created_at desc limit 1) url
       from kmc.content_items ci where ci.task_id = any($1) order by ci.created_at`, [ids])).rows as { id: string; title: string; status: string; url: string | null }[];
  const approvals = (await c.query(
    `select id, summary, action_type from kmc.approvals
      where status = 'pending' and expires_at > now() and (target_id = any($1) or target_id = any($2)) order by created_at`,
    [ids, content.map((x) => x.id)])).rows as { id: string; summary: string; action_type: string }[];
  return { roots, tasks, cost, content, approvals };
}

export async function channelNumbers(c: PoolClient, now: Date): Promise<string[]> {
  const from = ictDate(new Date(now.getTime() - 7 * 24 * H));
  const rows = (await c.query(
    `select channel, metric_name, sum(value) v, max(date) last from kmc.metrics_daily
      where date >= $1 and dimension = '' and (channel, metric_name) in (('ga4','sessions'),('ga4','newUsers'),('gsc','clicks'),('gsc','impressions'),('google_ads','ad_spend_vnd'),('meta_ads','ad_spend_vnd'))
      group by 1,2`, [from])).rows as { channel: string; metric_name: string; v: string; last: Date }[];
  const val = (ch: string, m: string) => rows.find((r) => r.channel === ch && r.metric_name === m);
  const cnt = (ch: string, m: string, label: string) => { const r = val(ch, m); return r ? `${Math.round(Number(r.v)).toLocaleString("vi-VN")} ${label}` : null; };
  const integ = (await c.query("select provider, health, last_sync_at from kmc.integrations where provider in ('ga4','gsc')")).rows as { provider: string; health: string; last_sync_at: Date | null }[];
  // No rows but the source is connected → say "connected, no data yet (last read …)", never imply it is not connected.
  const none = (p: string) => { const i = integ.find((x) => x.provider === p); return i?.health === "ok" ? `đã kết nối, chưa có số liệu về (lần đọc gần nhất ${fmtDateTime(i.last_sync_at)}; đọc lại mỗi 20 giờ)` : "chưa có số liệu (chưa kết nối)"; };
  const line = (name: string, parts: (string | null)[], p: string) => `- ${name}: ${parts.every((x) => x === null) ? none(p) : parts.map((x) => x ?? "N/A").join(", ")}`;
  // Ads integrations that are connected but had no delivery report 0 đ (true), not "no data".
  const adsOn = (await c.query("select provider from kmc.integrations where provider in ('google_ads','meta_ads') and health = 'ok'")).rows.map((r) => r.provider as string);
  const spend = (ch: string) => { const r = val(ch, "ad_spend_vnd"); return r ? fmtVnd(r.v) : adsOn.includes(ch) ? "0 đ" : "chưa kết nối"; };
  const leads = (await c.query("select count(*)::int n from kmc.leads where created_at >= now() - interval '7 days'")).rows[0].n as number;
  const last = rows.reduce<Date | null>((m, r) => (!m || r.last > m ? r.last : m), null);
  return [
    line("Website (GA4)", [cnt("ga4", "sessions", "phiên truy cập"), cnt("ga4", "newUsers", "người dùng mới")], "ga4"),
    line("Google tìm kiếm", [cnt("gsc", "clicks", "lượt bấm vào kavix.vn"), cnt("gsc", "impressions", "lượt hiển thị")], "gsc"),
    `- Lead mới vào CRM: ${leads}`,
    `- Chi quảng cáo: Google ${spend("google_ads")}, Facebook/Meta ${spend("meta_ads")}`,
    `  (7 ngày từ ${from}${last ? `; số liệu mới nhất ngày ${ictDate(new Date(last))}` : ""})`,
  ];
}

/** "Hôm nay làm được gì": việc đội AI đã làm từ 0 giờ ngày giao việc + KPI trong báo cáo CEO ngày. */
export async function activity(c: PoolClient, since: Date): Promise<string[]> {
  const byAgent = (await c.query(
    `select agent_id, count(*) filter (where status = 'succeeded')::int ok, count(*) filter (where status = 'failed')::int bad
       from kmc.tasks where finished_at >= $1 group by 1 order by 1`, [since])).rows as { agent_id: string; ok: number; bad: number }[];
  const one = async (sql: string) => Number((await c.query(sql, [since])).rows[0].n);
  const created = await one("select count(*) n from kmc.content_items where created_at >= $1");
  const pub = (await c.query(
    `select ci.title, p.url from kmc.publications p join kmc.content_items ci on ci.id = p.content_item_id
      where p.status = 'published' and p.published_at >= $1 order by p.published_at`, [since])).rows as { title: string; url: string | null }[];
  const companies = await one("select count(*) n from kmc.companies where created_at >= $1");
  const leads = await one("select count(*) n from kmc.leads where created_at >= $1");
  const ai = await one("select coalesce(sum(cost_vnd),0) n from kmc.agent_runs where started_at >= $1");
  const pending = Number((await c.query("select count(*) n from kmc.approvals where status = 'pending' and expires_at > now()")).rows[0].n);
  const L = [`VIỆC ĐỘI AI ĐÃ LÀM (từ ${fmtDateTime(since)})`];
  L.push(byAgent.length ? `- Việc đã xong theo Agent: ${byAgent.map((x) => `${x.agent_id}${ROLE[x.agent_id] ? ` ${ROLE[x.agent_id]}` : ""}: ${x.ok} việc${x.bad ? ` (${x.bad} lỗi)` : ""}`).join("; ")}` : "- Chưa có việc nào xong trong khoảng này");
  L.push(`- Nội dung: ${created} bài mới; ${pub.length} bài đã đăng lên web`, ...pub.map((x) => `  • ${q(x.title, 100)}${x.url ? ` — ${x.url}` : ""}`));
  L.push(`- Doanh nghiệp/đại lý mới thêm vào CRM: ${companies}; lead mới: ${leads}`);
  L.push(`- Chi phí AI: ${fmtVnd(ai)}; việc đang chờ anh duyệt: ${pending}`);
  const rep = (await c.query("select body from kmc.reports where report_type = 'ceo_daily' and report_date = $1", [ictDate(since)])).rows[0]?.body as
    { kpis?: { label: string; value: number | null; unit: string; note?: string }[] } | undefined;
  if (rep?.kpis?.length) {
    L.push("", "CHỈ TIÊU KINH DOANH (báo cáo CEO ngày)",
      ...rep.kpis.map((k) => `- ${k.label}: ${k.value === null ? `N/A${k.note ? ` — ${q(k.note, 120)}` : ""}` : k.unit === "vnd" ? fmtVnd(k.value) : k.value.toLocaleString("vi-VN")}`));
  }
  return L;
}

/** Kế hoạch tuần đang chạy (kmc.plans, do engine lập theo mục tiêu đã duyệt). */
export async function weekPlan(c: PoolClient): Promise<string[]> {
  const p = (await c.query("select period_start, items from kmc.plans where status = 'active' order by period_start desc limit 1")).rows[0] as
    { period_start: Date | string; items: { task: string; role?: string; agent?: string; due?: string }[] } | undefined;
  if (!p?.items?.length) return ["ĐỊNH HƯỚNG TUẦN NÀY", "- Chưa có kế hoạch tuần (cần mục tiêu tuần được duyệt ở trang Tổng quan)."];
  const start = typeof p.period_start === "string" ? p.period_start.slice(0, 10) : ictDate(p.period_start);
  return [`ĐỊNH HƯỚNG TUẦN NÀY (kế hoạch tuần từ ${start})`,
    ...p.items.map((x) => `- ${q(x.task, 200)}${x.agent ? ` — ${x.agent}` : ""}${x.role ? `, phụ trách: ${x.role}` : ""}${x.due ? `, hạn ${x.due}` : ""}`)];
}

function lastSummary(ts: T[]): string {
  const done = ts.filter((t) => t.summary && t.finished_at).sort((x, y) => new Date(y.finished_at!).getTime() - new Date(x.finished_at!).getTime());
  return done[0]?.summary ?? "";
}

/** Báo cáo tiến độ / tổng hợp cho các việc tới hẹn. Không bao giờ throw. */
export async function assignmentSweep(orgId: string, now = new Date()): Promise<number> {
  const ctx = { orgId, actor: "agent:A01", role: "kmc_worker" as const };
  return withOrg(ctx, async (c) => {
    const due = (await c.query(
      `select a.*, (select count(*)::int from kmc.tasks r where r.parent_id = a.task_id and r.id = r.root_id) runs,
              (a.reports -> -1 ->> 'at') last_at
         from kmc.ceo_assignments a
        where a.status = 'open'
          and (a.next_report_at <= $1
               or (select count(*) from kmc.tasks r where r.parent_id = a.task_id and r.id = r.root_id) > a.known_runs
               -- xong sớm hơn hẹn → báo kết quả ngay, không chờ tới giờ hẹn
               or (a.known_runs > 0
                   and not exists (select 1 from kmc.tasks t join kmc.tasks r on r.id = t.root_id
                                    where r.parent_id = a.task_id and r.id = r.root_id and t.status in ('queued','running','blocked'))
                   and not exists (select 1 from kmc.approvals ap where ap.target_id = a.task_id and ap.action_type = 'run_plan' and ap.status = 'pending' and ap.expires_at > now())))
        order by a.next_report_at limit 10 for update of a skip locked`, [now])).rows as Row[];
    await adoptThreads(c, orgId);
    let sent = await adoptOrphans(c, orgId, now);
    for (const a of due) {
      try { if (await reportOne(c, a, now)) sent++; } catch (e) {
        await c.query("update kmc.ceo_assignments set next_report_at = $2 where task_id = $1", [a.task_id, new Date(now.getTime() + H)]);
        console.error(`[ceo-assignments] ${a.task_id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return sent;
  });
}

/** Việc CEO giao trước khi có mục Trao đổi: tạo cuộc trao đổi, chép yêu cầu + các báo cáo cũ theo đúng thời gian (không tính là tin chưa đọc). */
async function adoptThreads(c: PoolClient, orgId: string) {
  const rows = (await c.query(
    `select a.task_id, a.request, a.created_at, a.reports, t.created_by from kmc.ceo_assignments a join kmc.tasks t on t.id = a.task_id
      where a.thread_id is null order by a.created_at limit 20`)).rows as { task_id: string; request: string; created_at: Date; reports: { kind: string; at: string; title: string; text: string }[]; created_by: string }[];
  for (const a of rows) {
    const author = a.created_by?.startsWith("user:") ? a.created_by : "agent:A01";
    const th = await threadForAssignment(c, orgId, a.task_id, a.request, author);
    await c.query("update kmc.ceo_assignments set thread_id = $2 where task_id = $1", [a.task_id, th]);
    const msgs = [{ author, kind: "text", body: a.request, at: new Date(a.created_at).toISOString() },
      ...a.reports.map((r) => ({ author: "agent:A01", kind: "report", body: `${r.title}\n\n${r.text}`, at: r.at }))];
    for (const m of msgs) {
      await c.query("insert into kmc.thread_messages (org_id, thread_id, author, kind, body, ref_task_id, created_at) values ($1,$2,$3,$4,$5,$6,$7)",
        [orgId, th, m.author, m.kind, m.body.slice(0, 12000), a.task_id, m.at]);
    }
    await c.query("update kmc.threads set last_message_at = $2, created_at = $3 where id = $1", [th, msgs[msgs.length - 1].at, a.created_at]);
  }
}

/** Việc CEO giao trước khi có báo cáo (trước LAUNCH): đưa vào danh sách theo dõi, lập báo cáo nhưng KHÔNG gửi email
 *  (tránh dồn thư cũ). Sau LAUNCH, kế hoạch W10 nào kết thúc mà chưa có báo cáo (A01 lỗi khi lập kế hoạch) → báo CEO ngay. */
const LAUNCH = new Date("2026-12-07T08:00:00Z");
async function adoptOrphans(c: PoolClient, orgId: string, now: Date): Promise<number> {
  const rows = (await c.query(
    `select t.id, t.org_id, coalesce(t.input_json->>'request', t.title) request, t.status, t.last_error, t.output_json->>'summary' summary, t.created_at,
            (select max(x.due_at) from kmc.tasks x where x.root_id in (select r.id from kmc.tasks r where r.parent_id = t.id and r.id = r.root_id)) eta,
            (select count(*)::int from kmc.tasks r where r.parent_id = t.id and r.id = r.root_id) runs
       from kmc.tasks t
      where t.workflow_id = 'W10' and t.step_key = 'plan' and t.status in ('succeeded','needs_review','failed','blocked','cancelled')
        and not exists (select 1 from kmc.ceo_assignments a where a.task_id = t.id)
      order by t.created_at limit 20`)).rows as { id: string; org_id: string; request: string; status: string; last_error: string | null; summary: string | null; created_at: Date; eta: Date | null; runs: number }[];
  let n = 0;
  for (const t of rows) {
    const old = new Date(t.created_at) < LAUNCH;
    await c.query(
      `insert into kmc.ceo_assignments (task_id, org_id, request, eta, next_report_at, known_runs, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`,
      [t.id, t.org_id, t.request.slice(0, 2000), t.eta, now, t.runs, t.created_at]);
    if (["failed", "blocked", "cancelled"].includes(t.status) && !t.runs) {
      const why = q((t.last_error || t.summary || "không rõ lý do").replace(/\s+/g, " "), 400);
      const text = [`BÁO CÁO CỦA GIÁM ĐỐC AI (A01)`, `Việc anh giao lúc ${fmtDateTime(t.created_at)}: "${q(t.request, 300)}"`, "",
        `TÌNH TRẠNG: A01 chưa lập được kế hoạch (${t.status === "cancelled" ? "việc đã bị hủy" : "lỗi khi lập kế hoạch"}).`, `Lý do: ${why}`, "",
        "CẦN ANH", `- Giao lại yêu cầu, hoặc bấm "Chạy lại" ở trang việc: ${appUrl()}/tasks/${t.id}`].join("\n");
      await send(c, t.org_id, t.id, 0, "final", `A01 chưa lập được kế hoạch: ${q(t.request, 50)}`, text, !old);
      await c.query("update kmc.ceo_assignments set status = 'done', closed_at = now() where task_id = $1", [t.id]);
    } else {
      const a = (await c.query(`select a.*, $2::int runs, null last_at from kmc.ceo_assignments a where task_id = $1`, [t.id, t.runs])).rows[0] as Row;
      await reportOne(c, a, now, !old);
    }
    if (!old) n++;
  }
  return n;
}

async function reportOne(c: PoolClient, a: Row, now: Date, notify = true): Promise<boolean> {
  const base = appUrl();
  const g = await gather(c, a);
  const open = g.tasks.filter((t) => !TERMINAL.has(t.status));
  const running = open.filter((t) => t.status !== "blocked");
  const blocked = open.filter((t) => t.status === "blocked");
  const proposals = g.approvals.filter((x) => x.action_type === "run_plan");
  const newRuns = a.runs > a.known_runs;
  const finished = g.tasks.length > 0 && open.length === 0 && proposals.length === 0;
  const nothing = g.tasks.length === 0 && proposals.length === 0;
  const giveUp = a.report_count >= MAX_REPORTS;
  const lastAt = a.last_at ? new Date(a.last_at) : null;

  // Báo tiến độ không dày hơn MIN_GAP_H, trừ khi việc anh duyệt vừa bắt đầu hoặc đã xong.
  if (!finished && !nothing && !newRuns && !giveUp && lastAt && now.getTime() - lastAt.getTime() < MIN_GAP_H * H) {
    await c.query("update kmc.ceo_assignments set next_report_at = $2 where task_id = $1", [a.task_id, new Date(lastAt.getTime() + MIN_GAP_H * H)]);
    return false;
  }

  const openDue = running.length ? new Date(Math.max(...running.map((t) => new Date(t.due_at).getTime()))) : null;
  const newEta = openDue && openDue > now ? openDue : running.length ? new Date(now.getTime() + MIN_GAP_H * H) : null;
  const header = [`Việc anh giao lúc ${fmtDateTime(a.created_at)}: "${q(a.request, 300)}"`];

  // Từng chuỗi việc: trạng thái + kết quả gần nhất.
  const perRun = g.roots.map((r, i) => {
    const ts = g.tasks.filter((t) => t.root_id === r.id);
    const doneN = ts.filter((t) => t.status === "succeeded").length;
    const st = ts.every((t) => TERMINAL.has(t.status)) ? (ts.some((t) => t.status === "failed") ? "có bước lỗi" : ts.some((t) => t.status === "cancelled") ? (doneN ? "xong một phần, có bước bị hủy" : "đã hủy") : ts.some((t) => t.status === "needs_review") ? "xong, chờ anh xem" : "xong") : ts.some((t) => t.status === "blocked") ? "bị chặn" : "đang làm";
    const sum = lastSummary(ts);
    return `${i + 1}. ${runName(r.workflow_id, r.input_json ?? {})} — ${st} (${doneN}/${ts.length} bước). ${sum ? q(sum.replace(/\s+/g, " "), 500) : ""}\n   Xem: ${base}/tasks/${r.id}`;
  });
  const needCeo = [
    ...g.approvals.map((x) => `- Duyệt: ${q(x.summary, 160)} — ${base}/approvals/${x.id}`),
    ...g.tasks.filter((t) => t.status === "needs_review").map((t) => `- Xem kết quả: ${t.agent_id} ${q(t.title, 100)} — ${base}/tasks/${t.root_id}`),
    ...blocked.map((t) => `- Gỡ vướng: ${t.agent_id} ${q(t.title, 90)} bị chặn${t.missing?.length ? ` — cần ${q(t.missing.join("; "), 160)}` : t.last_error ? ` — ${q(t.last_error, 160)}` : ""}`),
  ];

  if (finished || nothing || giveUp) {
    // Báo cáo kết quả do A01 viết bằng kiến thức chuyên gia (việc W14, model mạnh). Việc cũ đưa vào im lặng → dùng bản số liệu, không tốn AI.
    if (notify) {
      const ans = (await c.query(
        "select id, status, created_at from kmc.tasks where workflow_id = 'W14' and idempotency_key = $1", [`ceo-answer:${a.task_id}:answer`])).rows[0] as { id: string; status: string; created_at: Date } | undefined;
      if (!ans) {
        await createWorkflowRun(c, { orgId: a.org_id, workflowId: "W14", params: { assignment_task_id: a.task_id, priority: "ceo" }, createdBy: "agent:A01",
          runKey: `ceo-answer:${a.task_id}`, title: `Trả lời CEO: ${q(a.request, 60)}` });
        await c.query("update kmc.ceo_assignments set next_report_at = $2 where task_id = $1", [a.task_id, new Date(now.getTime() + ANSWER_WAIT_MIN * 60_000)]);
        return false;
      }
      if (ans.status === "succeeded") { await c.query("update kmc.ceo_assignments set status = 'done', closed_at = coalesce(closed_at, now()) where task_id = $1", [a.task_id]); return false; }
      if (["queued", "running"].includes(ans.status) && now.getTime() - new Date(ans.created_at).getTime() < ANSWER_WAIT_MIN * 60_000) return false;
      // A01 không viết được (hết ngân sách, lỗi model, quá lâu) → vẫn gửi bản số liệu để CEO không phải chờ.
    }
    const f = await buildFinal(c, a, g, now);
    await finishAssignment(c, a.org_id, a.task_id, f.title, f.text, notify, f.lack ? "none" : undefined);
    return true;
  }

  // Còn việc dở: báo tiến độ (hoặc báo việc anh vừa duyệt đã bắt đầu) + giờ xong mới.
  const kind = newRuns ? "update" : "progress";
  const okN = g.tasks.filter((t) => TERMINAL.has(t.status)).length;
  const overdue = a.eta && new Date(a.eta) < now;
  const L = [kind === "update" ? "CẬP NHẬT: việc anh duyệt đã bắt đầu chạy" : "BÁO CÁO TIẾN ĐỘ", ...header, "",
    `TÌNH TRẠNG: ${okN}/${g.tasks.length} bước đã xong, ${running.length} đang làm, ${blocked.length} bị chặn${proposals.length ? `, ${proposals.length} đề xuất chờ anh duyệt` : ""}.`];
  if (overdue && kind === "progress") L.push(`Đã quá hẹn ${fmtDateTime(a.eta)}. Lý do: ${blocked.length ? "có bước bị chặn (xem mục Cần anh)" : proposals.length && !running.length ? "đang chờ anh duyệt đề xuất" : "các bước còn đang xử lý"}.`);
  if (perRun.length) L.push("", "CHI TIẾT", ...perRun);
  if (needCeo.length) L.push("", "CẦN ANH", ...needCeo);
  const next = newEta ?? new Date(now.getTime() + WAIT_CEO_H * H);
  L.push("", newEta ? `DỰ KIẾN XONG: ${fmtDateTime(newEta)}. A01 sẽ báo cáo lại lúc đó.` : `Phần còn lại chờ anh xử lý mục "Cần anh". A01 sẽ nhắc lại lúc ${fmtDateTime(next)}.`);
  await send(c, a.org_id, a.task_id, a.report_count, kind, `${kind === "update" ? "Đã bắt đầu" : "Tiến độ"}: ${q(a.request, 60)}`, L.join("\n"), notify);
  await c.query("update kmc.ceo_assignments set next_report_at = $2, eta = coalesce($3, eta), known_runs = $4 where task_id = $1", [a.task_id, next, newEta, a.runs]);
  return true;
}

export interface FinalFacts { title: string; text: string; request: string; state: string; lines: string[]; lack: string | null }
/** Báo cáo kết quả bằng số liệu thật (không AI). Dùng làm phụ lục cho câu trả lời chuyên gia của A01, hoặc gửi thẳng khi A01 không viết được. */
async function buildFinal(c: PoolClient, a: Row, g: Awaited<ReturnType<typeof gather>>, now: Date): Promise<FinalFacts> {
  const base = appUrl();
  const open = g.tasks.filter((t) => !TERMINAL.has(t.status));
  const blocked = open.filter((t) => t.status === "blocked");
  const finished = g.tasks.length > 0 && open.length === 0 && g.approvals.every((x) => x.action_type !== "run_plan");
  const nothing = g.tasks.length === 0 && g.approvals.every((x) => x.action_type !== "run_plan");
  // Có phiếu đề xuất từng tạo cho việc này mà không thành việc chạy (hết hạn/từ chối) → mới được nói "chưa duyệt/hết hạn".
  const lapsed = nothing ? Number((await c.query("select count(*) n from kmc.approvals where target_id = $1 and action_type = 'run_plan' and status <> 'approved'", [a.task_id])).rows[0].n) : 0;
  const giveUp = a.report_count >= MAX_REPORTS;
  const header = [`Việc anh giao lúc ${fmtDateTime(a.created_at)}: "${q(a.request, 300)}"`];
  const perRun = g.roots.map((r, i) => {
    const ts = g.tasks.filter((t) => t.root_id === r.id);
    const doneN = ts.filter((t) => t.status === "succeeded").length;
    const st = ts.every((t) => TERMINAL.has(t.status)) ? (ts.some((t) => t.status === "failed") ? "có bước lỗi" : ts.some((t) => t.status === "cancelled") ? (doneN ? "xong một phần, có bước bị hủy" : "đã hủy") : ts.some((t) => t.status === "needs_review") ? "xong, chờ anh xem" : "xong") : ts.some((t) => t.status === "blocked") ? "bị chặn" : "đang làm";
    const sum = lastSummary(ts);
    return `${i + 1}. ${runName(r.workflow_id, r.input_json ?? {})} — ${st} (${doneN}/${ts.length} bước). ${sum ? q(sum.replace(/\s+/g, " "), 500) : ""}\n   Xem: ${base}/tasks/${r.id}`;
  });
  const needCeo = [
    ...g.approvals.map((x) => `- Duyệt: ${q(x.summary, 160)} — ${base}/approvals/${x.id}`),
    ...g.tasks.filter((t) => t.status === "needs_review").map((t) => `- Xem kết quả: ${t.agent_id} ${q(t.title, 100)} — ${base}/tasks/${t.root_id}`),
    ...blocked.map((t) => `- Gỡ vướng: ${t.agent_id} ${q(t.title, 90)} bị chặn${t.missing?.length ? ` — cần ${q(t.missing.join("; "), 160)}` : t.last_error ? ` — ${q(t.last_error, 160)}` : ""}`),
  ];
    const failed = g.tasks.filter((t) => t.status === "failed").length;
  const review = g.tasks.filter((t) => t.status === "needs_review").length;
  const okN = g.tasks.filter((t) => t.status === "succeeded").length;
  const cancelled = g.tasks.filter((t) => t.status === "cancelled").length;
  const lack = unsupportedDeliverable(a.request);
  const state = lack && !nothing ? `CHƯA CÓ ${lack.toUpperCase()} — các bước hỗ trợ đã chạy, nhưng đội AI chưa tự làm ra được ${lack}`
    // 18/12/2026: câu cũ "đề xuất chưa được duyệt hoặc đã hết hạn" sai khi KHÔNG có phiếu nào (A01 chỉ giao người/không có công cụ) → CEO tưởng mình chặn việc.
    : nothing ? (lapsed ? "Đóng việc — không có việc AI nào chạy: phiếu đề xuất chưa được duyệt hoặc đã hết hạn"
      : "Đóng việc — đội AI chưa chạy việc nào: A01 không giao quy trình AI nào và không có phiếu nào chờ anh duyệt (không phải do anh chưa duyệt)")
    : giveUp && !finished ? `Chưa xong hẳn sau ${a.report_count} lần báo — A01 tổng hợp những gì đã làm, phần còn dở nêu ở mục "Cần anh"`
    : okN === 0 && cancelled ? "Đã hủy — các bước bị hủy trước khi làm"
    : failed || cancelled ? "Hoàn thành một phần" : review ? "Hoàn thành, chờ anh xem kết quả" : "Hoàn thành";
  const lastFinish = g.tasks.reduce<Date | null>((m, t) => (t.finished_at && (!m || new Date(t.finished_at) > m) ? new Date(t.finished_at) : m), null);
  const onTime = a.eta && lastFinish ? (lastFinish <= new Date(a.eta) ? "đúng hẹn" : `trễ ${Math.ceil((lastFinish.getTime() - new Date(a.eta).getTime()) / H)} giờ so với hẹn`) : "";
  const L = [`BÁO CÁO KẾT QUẢ CỦA GIÁM ĐỐC AI (A01)`, ...header, "", `TÌNH TRẠNG: ${state}`];
  if (lastFinish) L.push(`Xong lúc ${fmtDateTime(lastFinish)}${onTime ? ` (${onTime})` : ""}`);
  if (perRun.length) L.push("", "KẾT QUẢ TỪNG VIỆC", ...perRun);
  L.push("", "SỐ LIỆU",
    `- Bước việc: ${okN}/${g.tasks.length} xong${failed ? `, ${failed} lỗi` : ""}${cancelled ? `, ${cancelled} bị hủy` : ""}${review ? `, ${review} chờ anh xem` : ""}${open.length ? `, ${open.length} còn dở` : ""}`);
  if (g.content.length) {
    const pub = g.content.filter((x) => x.url);
    L.push(`- Nội dung: ${g.content.length} bài (${pub.length} đã đăng, ${g.content.length - pub.length} bản nháp/chờ duyệt)`, ...g.content.map((x) => `  • ${q(x.title, 100)} — ${x.url ?? `${base}/content/${x.id}`}`));
  }
  L.push(`- Chi phí AI cho việc này: ${fmtVnd(g.cost)}`);
  // Câu hỏi kiểu "hôm nay làm được gì / báo cáo": trả lời bằng việc thật đã làm trong ngày, không chỉ "đã lập báo cáo".
  if (g.roots.some((r) => r.workflow_id === "W09") || /(làm được gì|đã làm|báo cáo|kết quả)/i.test(a.request)) {
    const since = new Date(`${ictDate(new Date(a.created_at))}T00:00:00+07:00`);
    L.push("", ...(await activity(c, since)));
  }
  if (/(tuần|định hướng|kế hoạch)/i.test(a.request)) L.push("", ...(await weekPlan(c)));
  L.push("", "SỐ LIỆU KÊNH 7 NGÀY GẦN NHẤT", ...(await channelNumbers(c, now)));
  if (needCeo.length) L.push("", "CẦN ANH", ...needCeo);
  return { title: `${lack ? "Chưa có kết quả" : "Kết quả"} việc anh giao: ${q(a.request, 60)}`, text: L.join("\n"), request: a.request, state, lines: L, lack };
}

/** Gửi báo cáo kết quả và đóng việc. */
export async function finishAssignment(c: PoolClient, orgId: string, taskId: string, title: string, text: string, notify = true, outcome?: Outcome) {
  const a = (await c.query("select report_count, (select count(*)::int from kmc.tasks r where r.parent_id = $1 and r.id = r.root_id) runs from kmc.ceo_assignments where task_id = $1 for update", [taskId])).rows[0];
  if (!a) return;
  await send(c, orgId, taskId, a.report_count, "final", title, text, notify, outcome);
  await c.query("update kmc.ceo_assignments set status = 'done', closed_at = now(), known_runs = $2 where task_id = $1", [taskId, a.runs]);
}

/** Dữ liệu cho A01 viết câu trả lời chuyên gia (việc W14): báo cáo số liệu + trạng thái. */
export async function assignmentFacts(c: PoolClient, taskId: string, now = new Date()): Promise<(FinalFacts & { created_at: Date; eta: Date | null; done: boolean }) | null> {
  const a = (await c.query(
    `select a.*, (select count(*)::int from kmc.tasks r where r.parent_id = a.task_id and r.id = r.root_id) runs, (a.reports -> -1 ->> 'at') last_at
       from kmc.ceo_assignments a where a.task_id = $1`, [taskId])).rows[0] as Row | undefined;
  if (!a) return null;
  const g = await gather(c, a);
  const f = await buildFinal(c, a, g, now);
  return { ...f, created_at: a.created_at, eta: a.eta, done: (a as unknown as { status: string }).status === "done" };
}

export type AssignmentRow = {
  task_id: string; thread_id: string | null; request: string; status: "open" | "done"; eta: Date | null; next_report_at: Date; report_count: number; created_at: Date; closed_at: Date | null;
  reports: { kind: string; at: string; title: string; text: string; outcome?: Outcome }[];
  total: number; done: number; failed: number; cancelled: number; review: number; blocked: number; running: number; waiting: number;
};
/** Danh sách cho trang "Việc CEO giao": việc + tiến độ thật của cây việc + số việc chờ CEO duyệt. */
export async function listAssignments(c: PoolClient): Promise<AssignmentRow[]> {
  return (await c.query(`
    with a as (select * from kmc.ceo_assignments order by created_at desc limit 200),
    tree as (
      select a.task_id, t.id, t.status from a
        join kmc.tasks r on r.parent_id = a.task_id and r.id = r.root_id
        join kmc.tasks t on t.root_id = r.id)
    select a.task_id, a.thread_id, a.request, a.status, a.eta, a.next_report_at, a.report_count, a.created_at, a.closed_at, a.reports,
      count(tree.id)::int total,
      count(tree.id) filter (where tree.status = 'succeeded')::int done,
      count(tree.id) filter (where tree.status = 'failed')::int failed,
      count(tree.id) filter (where tree.status = 'cancelled')::int cancelled,
      count(tree.id) filter (where tree.status = 'needs_review')::int review,
      count(tree.id) filter (where tree.status = 'blocked')::int blocked,
      count(tree.id) filter (where tree.status in ('queued','running'))::int running,
      (select count(*)::int from kmc.approvals ap
        where ap.status = 'pending' and ap.expires_at > now()
          and (ap.target_id = a.task_id
               or ap.target_id in (select ci.id from kmc.content_items ci join tree t2 on t2.id = ci.task_id where t2.task_id = a.task_id))) waiting
    from a left join tree on tree.task_id = a.task_id
    group by a.task_id, a.thread_id, a.request, a.status, a.eta, a.next_report_at, a.report_count, a.created_at, a.closed_at, a.reports
    order by a.created_at desc`)).rows as AssignmentRow[];
}
