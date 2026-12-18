/* CEO Executive Dashboard V2 (route "/", 17/12/2026) — số liệu bổ sung + quy tắc hiển thị. Chỉ SQL/code, KHÔNG gọi AI, không ghi dữ liệu.
   - CRM: đếm bằng một câu SQL tổng hợp, ĐÚNG định nghĩa của CRM V2 (src/crm/screen.ts: isOpen, matchQuick late/waiting) và đúng phạm vi quyền
     (crmScope/leadVisibleSql) → số trên Tổng quan = số trên /crm/leads. Không tải toàn bộ khách để đếm.
   - Hàng đợi "Việc cần điều hành": chỉ đọc + điều hướng, quy tắc cố định (không LLM). Duyệt/giao việc vẫn qua trang gốc và guard cũ.
   - Không có dữ liệu → null (hiện "Chưa xác định"/N/A), không thay bằng 0. */
import type { PoolClient } from "pg";
import { crmScope, leadVisibleSql, type Viewer } from "@/crm/access";
import { STAGE_GROUPS } from "@/crm/screen";
import type { KpiRow } from "./ceo";
import { positionCapUsage } from "./value";
import { POSITIONS } from "./positions";
import { creativeSettings, providerDailyMax } from "@/creative/settings";
import { imageUsageToday } from "@/creative/providers";
import { EXTRA_MONTH_SCOPE } from "@/core/ai/budget";

/** Các giai đoạn "cơ hội đang mở" — lấy từ CRM V2 (Mới/Tư vấn/Báo giá/Đàm phán), không tự định nghĩa lại. */
export const OPEN_STAGES = STAGE_GROUPS.filter((g) => ["moi", "tu_van", "bao_gia", "dam_phan"].includes(g.key)).flatMap((g) => g.stages);

export interface CrmCare { total: number; open: number; late: number; waiting: number }
/** Số khách trong phạm vi quyền (không gồm lead thử, hồ sơ đã gộp) — cùng tập với /crm/leads.
   late = hạn chăm sóc trước hôm nay (giờ VN), không tạm dừng, không từ chối liên hệ; waiting = khách nhắn sau lần liên hệ cuối, cơ hội đang mở. */
export async function crmCareCounts(c: PoolClient, v: Viewer): Promise<CrmCare> {
  const scope = await crmScope(c, v);
  const r = (await c.query(
    `select count(*)::int total,
            count(*) filter (where l.stage = any($3::text[]))::int open,
            count(*) filter (where l.next_care_at is not null and l.care_mode <> 'paused' and l.stage <> 'opted_out'
                               and (l.next_care_at at time zone 'Asia/Ho_Chi_Minh')::date < (now() at time zone 'Asia/Ho_Chi_Minh')::date)::int late,
            count(*) filter (where l.stage = any($3::text[]) and l.last_customer_reply_at is not null
                               and (l.last_contact_at is null or l.last_contact_at < l.last_customer_reply_at))::int waiting
       from kmc.leads l
      where l.merged_into is null and not l.is_test and ${leadVisibleSql("l", "$1", "$2")}`,
    [scope.salesOnly, v.userId, OPEN_STAGES],
  )).rows[0];
  return { total: r.total, open: r.open, late: r.late, waiting: r.waiting };
}

export interface NoticeGroup { kind: string; n: number; title: string; link: string | null; at: Date }
/** Thông báo CHƯA ĐỌC của chính người xem, gom theo loại (chỉ đọc — không đánh dấu đã đọc khi hiển thị). */
export async function unreadNoticeGroups(c: PoolClient, userId: string): Promise<{ total: number; groups: NoticeGroup[] }> {
  const groups = (await c.query(
    `select kind, count(*)::int n, (array_agg(title order by created_at desc))[1] title, (array_agg(link order by created_at desc))[1] link, max(created_at) at
       from kmc.notifications where user_id = $1 and read_at is null group by kind order by max(created_at) desc`, [userId],
  )).rows as NoticeGroup[];
  return { total: groups.reduce((s, g) => s + g.n, 0), groups };
}

/* ---------------- Mục tiêu tuần ---------------- */
export type GoalState = "done" | "behind" | "unset";
export interface GoalView extends KpiRow { pct: number | null; state: GoalState }
/** % thật (có thể > 100%, VD 5/2 = 250%); mục tiêu 0/không đặt → null, không chia 0, không tự hiện 100%.
   Thứ tự: chưa đạt (% thấp nhất trước) → chưa đặt mục tiêu → đã đạt. Không xếp mục đạt cao lên đầu. */
export function goalView(rows: KpiRow[]): GoalView[] {
  const out = rows.map((k): GoalView => {
    const pct = k.target > 0 ? Math.round((k.actual / k.target) * 100) : null;
    return { ...k, pct, state: pct === null ? "unset" : k.actual >= k.target ? "done" : "behind" };
  });
  const rank: Record<GoalState, number> = { behind: 0, unset: 1, done: 2 };
  return out.map((g, i) => ({ g, i })).sort((a, b) => rank[a.g.state] - rank[b.g.state] || (a.g.state === "behind" ? (a.g.pct ?? 0) - (b.g.pct ?? 0) : 0) || a.i - b.i).map((x) => x.g);
}

/* ---------------- Chi phí AI: trong gói cố định vs có thể phát sinh tiền (CEO 18/12/2026) ----------------
   - Claude (Anthropic API) chỉ dùng trong credits cố định của gói Max, auto-reload đã tắt → không phát sinh tiền; hết credits thì dừng.
     Trần vị trí vẫn CHẶN thật (cổng giá trị V3) nhưng là chia credits, không phải tiền. Số vị trí = đúng số cổng chặn dùng (không tính việc tự đánh giá).
   - Mọi nhà cung cấp khác (OpenAI API, Gemini/API ảnh) mới có thể phát sinh tiền → cảnh báo theo trần ngày từng tác tử + trần tháng ai:extra:month. */
export interface ExtraLine { key: string; label: string; month: number; today: number; calls_today: number; day_cap: number | null; img_today: number | null; img_max: number | null }
export interface AiCost {
  claude: { month: number; credit_usd: number | null; usd_vnd: number | null; credit_vnd: number | null; locked: boolean };
  positions: { position_id: string; name: string; used: number; cap: number }[];
  extra: { month: number; today: number; month_cap: number | null; lines: ExtraLine[] };
}
const EXTRA_LABEL: Record<string, string> = { A12: "Kiểm soát độc lập GPT (A02)", A14: "Art Director GPT (A14)", A13: "Tạo ảnh AI (Gemini/GPT)" };
export async function aiCostView(c: PoolClient): Promise<AiCost> {
  const MONTH = "date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'";
  const TODAY = "date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'";
  const claudeMonth = Number((await c.query(`select coalesce(sum(cost_vnd),0)::float v from kmc.llm_calls where provider = 'anthropic' and created_at >= ${MONTH}`)).rows[0].v);
  const cr = (await c.query("select value->'credits'->'anthropic_api' v from kmc.org_settings where key = 'resource_manager'")).rows[0]?.v ?? null;
  const fx = (await c.query("select usd_vnd::float v from kmc.model_prices where provider = 'anthropic' and usd_vnd > 0 order by updated_at desc limit 1")).rows[0]?.v ?? null;
  const creditUsd = cr?.linked_max_credits && Number(cr?.monthly_credit_usd) > 0 ? Number(cr.monthly_credit_usd) : null;
  const rows = (await c.query(
    `select agent_id, coalesce(sum(cost_vnd),0)::float as month, coalesce(sum(cost_vnd) filter (where created_at >= ${TODAY}),0)::float as today,
            (count(*) filter (where created_at >= ${TODAY} and mode <> 'blocked'))::int calls_today
       from kmc.llm_calls where provider <> 'anthropic' and created_at >= ${MONTH} group by agent_id`)).rows as { agent_id: string; month: number; today: number; calls_today: number }[];
  // trần ngày còn hiệu lực = dòng CEO duyệt gần nhất (reserve_budget_v2 tự chép sang ngày mới)
  const caps = Object.fromEntries((await c.query(
    `select distinct on (scope) scope, limit_amount::float lim from kmc.budgets where scope = any($1) and approved_by is not null order by scope, period_start desc`,
    [["A12", "A13", "A14", ...rows.map((r) => r.agent_id)].map((a) => `ai:agent:${a}:day`)])).rows.map((r) => [r.scope, Number(r.lim)]));
  const monthCap = (await c.query(`select limit_amount::float lim from kmc.budgets where scope = $1 and approved_by is not null order by period_start desc limit 1`, [EXTRA_MONTH_SCOPE])).rows[0]?.lim ?? null;
  const cs = await creativeSettings(c);
  const imgOn = cs.enabled && cs.ai_generation ? cs.image_providers.filter((p) => p.enabled && p.model && p.price_vnd_per_image) : [];
  const imgUsed = imgOn.length ? await imageUsageToday(c) : {};
  const imgMaxes = imgOn.map((p) => providerDailyMax(p));
  const keys = [...new Set(["A12", "A14", ...(imgOn.length ? ["A13"] : []), ...rows.map((r) => r.agent_id)])];
  const lines: ExtraLine[] = keys.map((k) => {
    const r = rows.find((x) => x.agent_id === k);
    const isImg = k === "A13";
    return { key: k, label: EXTRA_LABEL[k] ?? `${k} (ngoài gói)`, month: r?.month ?? 0, today: r?.today ?? 0, calls_today: r?.calls_today ?? 0,
      // A13 dùng chung trần ngày với Claude Designer → với ảnh, giới hạn thật là số lượt/ngày
      day_cap: isImg ? null : caps[`ai:agent:${k}:day`] ?? null,
      img_today: isImg ? imgOn.reduce((n, p) => n + (imgUsed[p.id] ?? 0), 0) : null,
      img_max: isImg && imgMaxes.length && imgMaxes.every((m) => m !== null) ? imgMaxes.reduce<number>((a, m) => a + (m ?? 0), 0) : null };
  });
  const posUsed = await positionCapUsage(c);
  return {
    claude: { month: claudeMonth, credit_usd: creditUsd, usd_vnd: fx, credit_vnd: creditUsd && fx ? creditUsd * fx : null, locked: !!cr?.credits_only_verified },
    positions: POSITIONS.map((p) => { const u = posUsed.find((x) => x.position_id === p.id); return { position_id: p.id, name: p.name, used: u?.used ?? 0, cap: u?.cap ?? 0 }; }),
    extra: { month: lines.reduce((s, l) => s + l.month, 0), today: lines.reduce((s, l) => s + l.today, 0), month_cap: monthCap === null ? null : Number(monthCap), lines },
  };
}

/* ---------------- Hàng đợi việc cần điều hành ---------------- */
export type ActionGroup = "ceo" | "sales" | "ai" | "notice";
export type ActionLevel = "critical" | "warning" | "info";
export interface ActionItem { id: string; group: ActionGroup; level: ActionLevel; title: string; detail: string; owner: string | null; due: string | null; href: string; badge: string }

export interface ActionInput {
  decisions: { id: string; summary: string; action_type: string; expires_at: Date | string; owner: string | null; typeLabel: string }[];
  crm: CrmCare | null;
  leadsMonth: number | null; qualifiedMonth: number | null;
  money: { month: number; month_cap: number | null; day: number; day_cap: number | null };
  team: { position_id: string; name: string; stuck_30d: number }[];
  ai: AiCost | null;
  wastePct: number | null;
  notices: { total: number; groups: NoticeGroup[] } | null;
  now?: Date;
}

const pctOf = (a: number, b: number | null) => (b && b > 0 ? Math.round((a / b) * 100) : null);
const vi = (n: number) => n.toLocaleString("vi-VN");

/** Quy tắc cố định, xếp: mức độ (nghiêm trọng → chú ý → thông tin) → nhóm (CEO duyệt → kinh doanh → AI → thông báo) → hạn gần nhất. */
export function buildActions(x: ActionInput): ActionItem[] {
  const now = (x.now ?? new Date()).getTime();
  const out: ActionItem[] = [];
  for (const a of x.decisions) {
    const left = new Date(a.expires_at).getTime() - now;
    out.push({ id: `ap-${a.id}`, group: "ceo", level: left < 24 * 3600_000 ? "critical" : "warning", title: a.summary, detail: a.typeLabel,
      owner: a.owner, due: new Date(a.expires_at).toISOString(), href: `/approvals/${a.id}`, badge: left < 24 * 3600_000 ? "Sắp hết hạn" : "CEO duyệt" });
  }
  if (x.crm) {
    const { late, waiting, total } = x.crm;
    if (late > 0) out.push({ id: "crm-late", group: "sales", level: "critical", title: `${vi(late)} khách CRM quá hạn chăm sóc`,
      detail: `${pctOf(late, total)}% trong ${vi(total)} hồ sơ CRM trong quyền xem · hạn chăm sóc trước hôm nay`, owner: "Sales", due: null, href: "/crm/leads?quick=late", badge: "Quá hạn" });
    if (waiting > 0) out.push({ id: "crm-waiting", group: "sales", level: "warning", title: `${vi(waiting)} khách đang chờ trả lời`,
      detail: "Khách nhắn sau lần liên hệ cuối của Sales · cơ hội đang mở", owner: "Sales", due: null, href: "/crm/leads?quick=waiting", badge: "Chờ trả lời" });
  }
  if ((x.leadsMonth ?? 0) > 0 && x.qualifiedMonth === 0) out.push({ id: "qualified-zero", group: "sales", level: "warning",
    title: `${vi(x.leadsMonth!)} lead thật trong tháng, chưa có lead đủ điều kiện`, detail: "Đối chiếu điều kiện phân loại, tiến độ chăm sóc và yêu cầu báo giá trên Phễu khách hàng",
    owner: "Sales · CMO AI", due: null, href: "/pipeline", badge: "Rà soát" });
  const mp = pctOf(x.money.month, x.money.month_cap);
  if (mp !== null && mp >= 80) out.push({ id: "ai-month", group: "ai", level: mp >= 100 ? "critical" : "warning", title: `Chi phí AI tháng đã dùng ${mp}% ngân sách`,
    detail: `${vi(Math.round(x.money.month))} đ / ${vi(Math.round(x.money.month_cap!))} đ ngân sách CEO duyệt`, owner: "CMO AI", due: null, href: "/analytics/cost", badge: mp >= 100 ? "Hết ngân sách" : "Gần trần" });
  const dp = pctOf(x.money.day, x.money.day_cap);
  if (dp !== null && dp >= 80) out.push({ id: "ai-day", group: "ai", level: dp >= 100 ? "critical" : "warning", title: `Chi phí AI hôm nay đã dùng ${dp}% trần ngày`,
    detail: `${vi(Math.round(x.money.day))} đ / ${vi(Math.round(x.money.day_cap!))} đ`, owner: "CMO AI", due: null, href: "/analytics/cost", badge: dp >= 100 ? "Chạm trần" : "Gần trần" });
  if (x.ai) {
    const { claude, positions, extra } = x.ai;
    // Phần có thể phát sinh tiền: trần tháng chung + trần ngày từng tác tử + lượt ảnh/ngày.
    const ep = pctOf(extra.month, extra.month_cap);
    if (extra.month_cap === null) out.push({ id: "ai-extra-nocap", group: "ai", level: "info", title: "Chưa có trần tháng cho chi phí AI ngoài gói",
      detail: `GPT API, Gemini ảnh: đã dùng ${vi(Math.round(extra.month))} đ tháng này · hiện chỉ có trần ngày từng tác tử`, owner: "CEO", due: null, href: "/analytics/cost", badge: "Cần CEO" });
    else if (ep !== null && ep >= 80) out.push({ id: "ai-extra-month", group: "ai", level: ep >= 100 ? "critical" : "warning", title: `Chi phí AI ngoài gói đã dùng ${ep}% trần tháng`,
      detail: `${vi(Math.round(extra.month))} đ / ${vi(Math.round(extra.month_cap))} đ · hết trần thì GPT API và tạo ảnh tự dừng tới tháng sau`, owner: "CEO · CMO AI", due: null, href: "/analytics/cost", badge: ep >= 100 ? "Đã dừng" : "Gần trần" });
    for (const l of extra.lines) {
      const p = pctOf(l.today, l.day_cap);
      if (p !== null && p >= 80) out.push({ id: `ai-extra-${l.key}`, group: "ai", level: p >= 100 ? "critical" : "warning", title: `${l.label}: đã dùng ${p}% trần ngày`,
        detail: `${vi(Math.round(l.today))} đ / ${vi(Math.round(l.day_cap!))} đ hôm nay · có thể phát sinh tiền`, owner: "CMO AI", due: null, href: "/analytics/cost", badge: p >= 100 ? "Dừng hôm nay" : "Gần trần" });
      if (l.img_max !== null && l.img_today !== null && l.img_max > 0 && l.img_today >= l.img_max) out.push({ id: `ai-extra-${l.key}-img`, group: "ai", level: "info", title: `${l.label}: hết ${vi(l.img_max)} lượt hôm nay`,
        detail: "Ảnh mới dùng nền thật/nền phẳng tới 0 giờ", owner: "CMO AI", due: null, href: "/creative", badge: "Hết lượt" });
    }
    // Trong gói Claude: không phát sinh tiền, nhưng hết credits hoặc chạm trần vị trí thì việc bị dừng.
    const cp = pctOf(claude.month, claude.credit_vnd);
    if (cp !== null && cp >= 80) out.push({ id: "ai-credits", group: "ai", level: cp >= 100 ? "critical" : "warning", title: `Credits Claude trong gói đã dùng ~${cp}%`,
      detail: `${vi(Math.round(claude.month))} đ ≈ ${claude.usd_vnd ? Math.round(claude.month / claude.usd_vnd) : "?"} / ${claude.credit_usd} USD · hết credits thì AI Claude dừng, không phát sinh tiền`, owner: "CMO AI", due: null, href: "/ai-resources", badge: "Trong gói" });
    if (claude.credit_vnd !== null && !claude.locked) out.push({ id: "ai-credits-unlocked", group: "ai", level: "warning", title: "Chưa xác nhận tắt tự nạp tiền Anthropic API",
      detail: "Khi tự nạp còn bật, dùng quá credits gói Max có thể phát sinh tiền", owner: "CEO", due: null, href: "/ai-resources", badge: "Cần CEO" });
    const near = positions.map((t) => ({ ...t, p: pctOf(t.used, t.cap) })).filter((t) => t.p !== null && t.p >= 80);
    if (near.length) out.push({ id: "ai-positions", group: "ai", level: near.some((t) => t.p! >= 100) ? "critical" : "warning",
      title: `${near.map((t) => t.name).join(", ")} ${near.some((t) => t.p! >= 100) ? "chạm" : "gần"} trần vị trí tháng`,
      detail: near.map((t) => `${t.name} ${t.p}%`).join(" · ") + " · chạm trần thì việc của vị trí bị chặn (credits Claude trong gói, không phát sinh tiền)",
      owner: "CEO · CMO AI", due: null, href: "/team", badge: "Trần vị trí" });
  }
  if (x.wastePct !== null && x.wastePct > 20) out.push({ id: "ai-waste", group: "ai", level: "warning", title: `${x.wastePct}% chi phí AI 30 ngày không ra kết quả`,
    detail: "Lượt lỗi + lượt tự kiểm tra trên tổng chi AI 30 ngày", owner: "Performance & QA", due: null, href: "/quality", badge: "Lãng phí" });
  const stuck = x.team.reduce((s, t) => s + t.stuck_30d, 0);
  if (stuck > 0) out.push({ id: "ai-stuck", group: "ai", level: "info", title: `${vi(stuck)} việc AI thất bại hoặc bị chặn (30 ngày)`,
    detail: x.team.filter((t) => t.stuck_30d > 0).map((t) => `${t.name} ${t.stuck_30d}`).join(" · "), owner: "CMO AI", due: null, href: "/tasks", badge: "Đang vướng" });
  for (const g of x.notices?.groups ?? []) out.push({ id: `nt-${g.kind}`, group: "notice", level: "info", title: g.n > 1 ? `${g.title} (+${vi(g.n - 1)} cùng loại)` : g.title,
    detail: `${vi(g.n)} thông báo chưa đọc`, owner: null, due: null, href: g.link?.startsWith("/") ? g.link : "/notifications", badge: "Thông báo" });
  const L: Record<ActionLevel, number> = { critical: 0, warning: 1, info: 2 }, G: Record<ActionGroup, number> = { ceo: 0, sales: 1, ai: 2, notice: 3 };
  const due = (a: ActionItem) => (a.due ? new Date(a.due).getTime() : Infinity);
  return out.sort((a, b) => L[a.level] - L[b.level] || G[a.group] - G[b.group] || due(a) - due(b));
}

/** Số tiền gọn cho ô KPI: ≥ 1 triệu → "1,18 tr đ"; nhỏ hơn → đủ số. null → null (hiển thị "Chưa xác định"). */
export function fmtVndShort(n: number | null): string | null {
  if (n === null || !Number.isFinite(n)) return null;
  if (Math.abs(n) >= 1_000_000_000) return `${(n / 1e9).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tỷ đ`;
  if (Math.abs(n) >= 1_000_000) return `${(n / 1e6).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tr đ`;
  return `${Math.round(n).toLocaleString("vi-VN")} đ`;
}

