/* Kế hoạch sáng tạo tuần (CEO 18/12/2026 "Làm cả hai"): A01 chọn 2–3 chủ đề theo 3 trụ → mỗi chủ đề ra 1 ảnh (A13 + A14) và 1 video
   (lịch Video Studio); bài viết A01 giao qua giao_viec W03 như cũ. CEO duyệt kế hoạch trước khi làm. Không thêm agent, không đổi cổng:
   ảnh vẫn qua A14 ≥ 90, video vẫn qua QA + CEO duyệt trước khi đăng; chi phí trừ trần ngày A13/A14 hiện có.
   Kèm vòng Học Creative tự chạy hằng tuần: đồng bộ hiệu quả bài đăng → đề xuất Playbook (chỉ người duyệt mới áp dụng). */
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { AppError } from "@/lib/util";
import { creativeSettings } from "./settings";
import { startDesign } from "./flow";
import { submitForReview } from "./store";
import type { GptReviewT } from "./review";
import type { CheckResult } from "./checks";
import { syncPerformance, proposePlaybook } from "./learning";
import { addBrief, vnClock } from "@/video/auto";
import { TEMPLATES, type TemplateId } from "@/video/templates";

export const PILLARS = {
  an_toan: "An toàn sinh mạng và thử lửa",
  nha_may: "Nhà máy và con người KAVIX",
  cong_trinh: "Công trình thực tế và khách hàng",
} as const;
export type Pillar = keyof typeof PILLARS;

export interface PlanTopic {
  id: string; tru: Pillar; chu_de: string; goc: string; ma_san_pham: string | null; ngay: string; video_template: TemplateId | null;
  image: { status: "cho" | "dang" | "xong" | "loi" | "bo_qua"; doc_id?: string; a14?: string; diem?: number | null; note?: string; cost_vnd?: number };
  video: { brief_id?: string; note?: string } | null;
}
export interface CreativePlan {
  week: string; status: "proposal" | "approved" | "rejected"; topics: PlanTopic[]; by: string; at: string; decided_by?: string; decided_at?: string; note?: string;
}

/** Tuần ISO theo giờ VN (vd. 2026-W51) + ngày thứ Hai/Chủ nhật của tuần. */
export function isoWeek(now: Date) {
  const t = new Date(now.getTime() + 7 * 3600_000);
  const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
  const dow = d.getUTCDay() || 7;
  const monday = new Date(d.getTime() - (dow - 1) * 86400_000);
  const thu = new Date(monday.getTime() + 3 * 86400_000);
  const y = thu.getUTCFullYear();
  const wk = Math.floor((thu.getTime() - Date.UTC(y, 0, 1)) / (7 * 86400_000)) + 1;
  return { week: `${y}-W${String(wk).padStart(2, "0")}`, monday: monday.toISOString().slice(0, 10), sunday: new Date(monday.getTime() + 6 * 86400_000).toISOString().slice(0, 10) };
}

export async function loadPlans(c: PoolClient): Promise<CreativePlan[]> {
  return ((await c.query("select value from kmc.org_settings where key = 'creative_plan'")).rows[0]?.value?.plans ?? []) as CreativePlan[];
}
async function savePlans(c: PoolClient, orgId: string, plans: CreativePlan[], actor: string) {
  await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'creative_plan',$2,'approved',$3)
    on conflict (org_id, key) do update set value = excluded.value, updated_by = excluded.updated_by`, [orgId, JSON.stringify({ plans: plans.slice(-12) }), actor]);
}
const notifyCeo = (c: PoolClient, orgId: string, title: string, body: string, key: string) => c.query(
  `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
   select $1, u.id, 'a01_assigned', $2, $3, '/creative?tab=overview', $4 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = 'ceo' on conflict do nothing`,
  [orgId, title.slice(0, 200), body.slice(0, 1000), key]);

export interface TopicInput { tru: string; chu_de: string; goc: string; ma_san_pham?: string | null; ngay: string; video_template?: string | null }

/** A01 đề xuất kế hoạch tuần (1–3 chủ đề). Thay bản đề xuất cũ cùng tuần; tuần đã duyệt thì không sửa được. */
export async function proposePlan(c: PoolClient, orgId: string, actor: string, topics: TopicInput[], now = new Date()): Promise<CreativePlan> {
  const s = await creativeSettings(c);
  if (!s.enabled) throw new AppError("CREATIVE_OFF", "Creative Studio đang tắt");
  const w = isoWeek(now);
  if (!topics.length || topics.length > 3) throw new AppError("PLAN_SIZE", "Kế hoạch tuần cần 1–3 chủ đề (khuyến nghị 2–3)");
  const clean: PlanTopic[] = topics.map((t, i) => {
    if (!(t.tru in PILLARS)) throw new AppError("PLAN_PILLAR", `Chủ đề ${i + 1}: trụ phải là ${Object.keys(PILLARS).join(" | ")}`);
    if (!t.chu_de || t.chu_de.trim().length < 5) throw new AppError("PLAN_TOPIC", `Chủ đề ${i + 1}: thiếu tên chủ đề`);
    if (!t.goc || t.goc.trim().length < 10) throw new AppError("PLAN_ANGLE", `Chủ đề ${i + 1}: thiếu góc kể chuyện/thông điệp`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.ngay) || t.ngay < w.monday || t.ngay > w.sunday) throw new AppError("PLAN_DATE", `Chủ đề ${i + 1}: ngày phải trong tuần ${w.monday} → ${w.sunday}`);
    const vt = t.video_template ? String(t.video_template) : null;
    if (vt && !(vt in TEMPLATES)) throw new AppError("PLAN_VIDEO", `Chủ đề ${i + 1}: template video ${vt} không có`);
    if (vt === "product" && !t.ma_san_pham) throw new AppError("PLAN_VIDEO", `Chủ đề ${i + 1}: template product cần mã sản phẩm`);
    return { id: randomUUID(), tru: t.tru as Pillar, chu_de: t.chu_de.trim().slice(0, 160), goc: t.goc.trim().slice(0, 400), ma_san_pham: t.ma_san_pham?.trim() || null, ngay: t.ngay,
      video_template: vt as TemplateId | null, image: { status: "cho" }, video: vt ? {} : null };
  });
  const plans = await loadPlans(c);
  const cur = plans.find((p) => p.week === w.week && p.status !== "rejected");
  if (cur?.status === "approved") throw new AppError("PLAN_APPROVED", `Kế hoạch ${w.week} đã được duyệt — không sửa`);
  const plan: CreativePlan = { week: w.week, status: "proposal", topics: clean, by: actor, at: now.toISOString() };
  await savePlans(c, orgId, [...plans.filter((p) => !(p.week === w.week && p.status === "proposal")), plan], actor);
  await notifyCeo(c, orgId, `Kế hoạch sáng tạo ${w.week} chờ duyệt`, clean.map((t) => `• ${PILLARS[t.tru]}: ${t.chu_de} (${t.ngay})`).join("\n"), `creative-plan:${w.week}:${plan.at}`);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'creative.plan_propose','creative_plan',$3,$4)",
    [orgId, actor, w.week, JSON.stringify({ topics: clean.map((t) => ({ tru: t.tru, chu_de: t.chu_de, ngay: t.ngay, video: t.video_template })) })]);
  return plan;
}

/** Người duyệt (không phải AI). Duyệt → thêm đề bài video vào lịch Video Studio; ảnh do tick làm dần theo ngày. */
export async function decidePlan(c: PoolClient, orgId: string, actor: string, week: string, approve: boolean, note?: string): Promise<CreativePlan> {
  if (actor.startsWith("agent:")) throw new AppError("FORBIDDEN", "AI không được duyệt kế hoạch sáng tạo");
  const plans = await loadPlans(c);
  const p = plans.find((x) => x.week === week && x.status === "proposal");
  if (!p) throw new AppError("PLAN_STATE", "Không có kế hoạch chờ duyệt cho tuần này");
  p.status = approve ? "approved" : "rejected"; p.decided_by = actor; p.decided_at = new Date().toISOString(); if (note) p.note = note.slice(0, 400);
  if (approve) for (const t of p.topics) {
    if (!t.video_template) continue;
    try {
      const b = await addBrief(c, orgId, "agent:A01", { template_id: t.video_template, topic: `${t.chu_de}. ${t.goc}`.slice(0, 400), product_code: t.ma_san_pham, goal: PILLARS[t.tru], date: t.ngay });
      t.video = { brief_id: b.id };
    } catch (e) { t.video = { note: (e as Error).message.slice(0, 200) }; }
  }
  await savePlans(c, orgId, plans, actor);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'creative.plan_decide','creative_plan',$3,$4)",
    [orgId, actor, week, JSON.stringify({ approve, note: note ?? null, videos: p.topics.map((t) => t.video) })]);
  return p;
}

/** Tick: làm ảnh cho 1 chủ đề đã duyệt (đến ngày, hoặc trước 1 ngày). Thiết kế chạy ngoài giao dịch; 1 chủ đề/lần để giữ thời gian tick. */
export async function creativePlanTick(orgId: string, now = new Date(), o: { mock?: (checks: CheckResult) => GptReviewT } = {}): Promise<number> {
  const ctx = { orgId, actor: "agent:A01", role: "kmc_worker" as const };
  const { date } = vnClock(new Date(now.getTime() + 86400_000));
  const pick = await withOrg(ctx, async (c) => {
    const s = await creativeSettings(c);
    if (!s.enabled) return null;
    const plans = await loadPlans(c);
    for (const p of plans) if (p.status === "approved") for (const t of p.topics) if (t.image.status === "cho" && t.ngay <= date) {
      t.image = { status: "dang" };
      await savePlans(c, orgId, plans, "agent:A01");
      return { week: p.week, t };
    }
    return null;
  });
  if (!pick) return 0;
  const { t } = pick;
  let image: PlanTopic["image"];
  try {
    const d = await startDesign(ctx, { request: `${PILLARS[t.tru]} — ${t.chu_de}. ${t.goc}`.slice(0, 400), mode: t.ma_san_pham ? "product_studio" : "ad_design", sku: t.ma_san_pham,
      noProduct: !t.ma_san_pham, channel: "facebook", format: "1080x1350" });
    const first = d.designs.find((x) => !x.blocking);
    if (d.status !== "created" || !first) image = { status: "loi", note: d.status === "needs_input" ? "Mã sản phẩm mơ hồ" : `Kiểm tra tự động chưa đạt: ${d.problems.slice(0, 2).join("; ")}`.slice(0, 300), cost_vnd: d.cost_vnd };
    else {
      const rv = await submitForReview(orgId, "agent:A01", first.doc_id, { mock: o.mock });
      image = { status: rv.decision === "APPROVED" ? "xong" : "loi", doc_id: first.doc_id, a14: rv.decision, diem: rv.total, cost_vnd: Math.round(d.cost_vnd + rv.cost_vnd),
        note: rv.decision === "APPROVED" ? undefined : rv.notes.slice(0, 2).join("; ").slice(0, 300) };
    }
  } catch (e) { image = { status: "loi", note: (e as Error).message.slice(0, 300) }; }
  await withOrg(ctx, async (c) => {
    const plans = await loadPlans(c);
    const tt = plans.find((p) => p.week === pick.week)?.topics.find((x) => x.id === t.id);
    if (tt) { tt.image = image; await savePlans(c, orgId, plans, "agent:A01"); }
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'agent:A01','creative.plan_image','creative_plan',$2,$3)",
      [orgId, pick.week, JSON.stringify({ topic: t.chu_de, ...image })]);
  });
  return 1;
}

/** Học Creative hằng tuần (cờ learning): thứ Hai ≥ 07:00 VN, 1 lần/tuần — đồng bộ hiệu quả, đề xuất Playbook nếu đủ bằng chứng, báo CEO duyệt. */
export async function creativeLearningTick(c: PoolClient, orgId: string, now = new Date()): Promise<number> {
  const s = await creativeSettings(c);
  if (!s.enabled || !s.learning) return 0;
  const { dow, hour } = vnClock(now);
  if (dow !== 1 || hour < 7) return 0;
  const w = isoWeek(now).week;
  if ((await c.query("select 1 from kmc.audit_logs where action = 'creative.learning_week' and target_id = $1 limit 1", [w])).rowCount) return 0;
  const synced = await syncPerformance(c, orgId);
  const pending = (await c.query("select 1 from kmc.creative_playbook where status = 'proposal' limit 1")).rowCount;
  const r = pending ? { version: null, rules: [], reason: "Còn bản đề xuất chờ duyệt" } : await proposePlaybook(c, orgId);
  if (r.version) await notifyCeo(c, orgId, `Creative Playbook v${r.version} chờ duyệt`, `${r.rules.length} quy tắc rút từ phản hồi A14 và hiệu quả bài đăng`, `creative-playbook:${r.version}`);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'agent:A13','creative.learning_week','creative_playbook',$2,$3)",
    [orgId, w, JSON.stringify({ synced, version: r.version, rules: r.rules.length, reason: r.reason ?? null })]);
  return 1;
}

/** Có cần đánh thức A01 lập kế hoạch tuần không (thứ Hai ≥ 08:00 VN, chưa có kế hoạch tuần này, Studio bật). */
export async function needsWeeklyPlan(c: PoolClient, now = new Date()): Promise<string | null> {
  const s = await creativeSettings(c);
  if (!s.enabled) return null;
  const { dow, hour } = vnClock(now);
  if (dow !== 1 || hour < 8) return null;
  const w = isoWeek(now).week;
  return (await loadPlans(c)).some((p) => p.week === w && p.status !== "rejected") ? null : w;
}
