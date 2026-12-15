/* Tự làm video theo kế hoạch của CMO (A01) — CEO 15/12/2026.
   Khi video_studio.auto_mode bật: vào các ngày auto_days (giờ VN) từ auto_hour, mỗi ngày tối đa 1 video tự động.
   Đề bài lấy từ kế hoạch video A01 lập (org_settings 'video_plan'); hết đề bài thì A01 xoay vòng template có đủ cảnh quay thật trong Thư viện.
   Chỉ tạo việc W30 (A01 viết kịch bản qua Gateway, trần chi phí sẵn có); video vẫn qua QA ≥ ngưỡng + CEO duyệt trước khi đăng. Không gọi AI ở đây. */
import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { createWorkflowRun } from "@/core/workflows";
import { killSwitchActive } from "@/core/control";
import { TEMPLATES, type TemplateId } from "./templates";
import { loadShotPool, videoSettings } from "./store";
import { USABLE_RIGHTS, type ShotCandidate } from "./matcher";

export interface VideoBrief { id: string; template_id: TemplateId; topic: string; product_code?: string | null; audience?: string; goal?: string; date?: string | null;
  status: "planned" | "created" | "skipped"; run_id?: string; note?: string; by: string; at: string }

const ROTATION: TemplateId[] = ["sales_ad", "factory", "product", "brand", "knowledge"];
const DEFAULT_TOPIC: Record<TemplateId, (code?: string | null) => string> = {
  sales_ad: () => "Cáp tín hiệu chống cháy KAVIX F120 cho nhà thầu PCCC: sản xuất tại nhà máy Việt Nam, nhắn tin để nhận báo giá",
  factory: () => "Quy trình sản xuất cáp tín hiệu chống cháy KAVIX tại nhà máy BMT",
  product: (code) => `Giới thiệu mã ${code}: cấu tạo, thông số theo MES, ứng dụng trong hệ thống báo cháy`,
  brand: () => "KAVIX – năng lực sản xuất cáp chống cháy tại nhà máy BMT",
  knowledge: () => "Chọn cáp tín hiệu cho hệ thống báo cháy: những điểm nhà thầu cần kiểm tra",
  testing: () => "Kiểm định chất lượng cáp KAVIX F120",
};

/** Giờ Việt Nam: ngày (YYYY-MM-DD), thứ (0=CN), giờ. */
export function vnClock(now: Date) {
  const t = new Date(now.getTime() + 7 * 3600_000);
  return { date: t.toISOString().slice(0, 10), dow: t.getUTCDay(), hour: t.getUTCHours() };
}

/** Template đủ cảnh quay thật (có quyền, đã duyệt) để dựng: đếm cảnh khớp thẻ của các cảnh bắt buộc. */
export function eligibleTemplates(pool: ShotCandidate[]): TemplateId[] {
  const ok = pool.filter((s) => s.approved && USABLE_RIGHTS.has(s.rights));
  return (Object.keys(TEMPLATES) as TemplateId[]).filter((id) => {
    const t = TEMPLATES[id];
    const tags = new Set(t.slots.filter((s) => !s.optional).flatMap((s) => s.shot_tags));
    return ok.filter((s) => s.tags.some((x) => tags.has(x))).length >= t.min_real_shots;
  });
}

export async function loadPlan(c: PoolClient): Promise<VideoBrief[]> {
  return ((await c.query("select value from kmc.org_settings where key = 'video_plan'")).rows[0]?.value?.briefs ?? []) as VideoBrief[];
}
async function savePlan(c: PoolClient, orgId: string, briefs: VideoBrief[], actor: string) {
  await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'video_plan',$2,'approved',$3)
    on conflict (org_id, key) do update set value = excluded.value, updated_by = excluded.updated_by`, [orgId, JSON.stringify({ briefs: briefs.slice(-60) }), actor]);
}

/** A01 thêm đề bài vào kế hoạch video (công cụ video_len_lich). Không tạo video ngay: lịch tự động sẽ làm theo thứ tự. */
export async function addBrief(c: PoolClient, orgId: string, actor: string, b: Omit<VideoBrief, "id" | "status" | "by" | "at">): Promise<VideoBrief> {
  if (!TEMPLATES[b.template_id]) throw new Error(`Template ${b.template_id} không tồn tại`);
  if (b.template_id === "product" && !b.product_code) throw new Error("Template product cần mã sản phẩm");
  if (b.date && !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) throw new Error("date dạng YYYY-MM-DD");
  const plan = await loadPlan(c);
  if (plan.filter((x) => x.status === "planned").length >= 20) throw new Error("Kế hoạch đã có 20 đề bài chờ làm");
  const brief: VideoBrief = { ...b, topic: b.topic.slice(0, 400), id: randomUUID(), status: "planned", by: actor, at: new Date().toISOString() };
  await savePlan(c, orgId, [...plan, brief], actor);
  return brief;
}

async function releasedProducts(c: PoolClient): Promise<string[]> {
  return (await c.query("select code from kmc.mes_products where spec_status = 'RELEASED' and code like 'F120-%' order by code")).rows.map((r) => r.code);
}

/** Một lần mỗi ngày đủ điều kiện: tạo việc W30 cho A01. Trả số video đã giao (0/1). */
export async function videoAutoTick(c: PoolClient, orgId: string, now = new Date()): Promise<number> {
  const s = await videoSettings(c);
  if (!s.auto_mode || !s.hotline) return 0;
  const { date, dow, hour } = vnClock(now);
  if (!s.auto_days.includes(dow) || hour < s.auto_hour) return 0;
  if ((await killSwitchActive(c, "video")).active) return 0;
  const runKey = `video-auto:${date}`;
  if ((await c.query("select 1 from kmc.tasks where org_id = $1 and idempotency_key like $2 limit 1", [orgId, `${runKey}:%`])).rowCount) return 0;

  const plan = await loadPlan(c);
  const pool = await loadShotPool(c);
  const ok = new Set(eligibleTemplates(pool));
  const codes = await releasedProducts(c);
  let brief = plan.find((b) => b.status === "planned" && (!b.date || b.date <= date) && ok.has(b.template_id));
  let source = "kế hoạch A01";
  if (!brief) {
    const done = Number((await c.query("select count(*) n from kmc.tasks where org_id = $1 and idempotency_key like 'video-auto:%' and parent_id is null", [orgId])).rows[0].n);
    const order = ROTATION.filter((t) => ok.has(t) && (t !== "product" || codes.length));
    if (!order.length) return 0;
    const template_id = order[done % order.length];
    const product_code = template_id === "product" ? codes[done % codes.length] : codes[0] ?? null;
    brief = { id: randomUUID(), template_id, topic: DEFAULT_TOPIC[template_id](product_code), product_code, status: "planned", by: "agent:A01", at: now.toISOString(), note: "xoay vòng tự động" };
    source = "xoay vòng template";
  }
  const run = await createWorkflowRun(c, {
    orgId, workflowId: "W30", createdBy: "agent:A01", runKey, title: `Video tự động: ${brief.topic.slice(0, 70)}`,
    params: { template_id: brief.template_id, topic: brief.topic, product_code: brief.product_code ?? null, audience: brief.audience, goal: brief.goal,
      aspects: s.default_aspects, variants: 2, channel: "facebook", quality: "standard" },
  });
  if (plan.some((b) => b.id === brief!.id)) await savePlan(c, orgId, plan.map((b) => (b.id === brief!.id ? { ...b, status: "created", run_id: run.rootId } : b)), "agent:A01");
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'agent:A01','video.auto_create','task',$2,$3)",
    [orgId, run.rootId, JSON.stringify({ date, template: brief.template_id, source })]);
  return 1;
}
