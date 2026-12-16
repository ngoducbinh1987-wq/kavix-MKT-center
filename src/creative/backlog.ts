/* Chủ động phát triển thư viện (§XIII) + sản xuất hàng loạt (§V Mode 08) — dùng hàng đợi kmc.creative_jobs.
   - Backlog: đọc kế hoạch nội dung 7–30 ngày tới (org_settings content_plan:YYYY-MM chưa dùng) + bài nội dung chưa có ảnh + khoảng trống thư viện
     so với mục tiêu (library_targets, mục tiêu dài hạn ~370 ảnh) → ĐỀ XUẤT việc (status proposed). Không tự sinh ảnh; ảnh nhà máy/phòng thí nghiệm/công trình
     phải là ảnh chụp thật (việc "Chụp ảnh thật", không giao AI).
   - Batch: xem trước danh sách + số lượng + chi phí ước tính → người xác nhận → mỗi mục một job (trạng thái riêng, lỗi một mục không làm hỏng mục khác).
   - Giao diện cho Resource Manager tương lai: claimCreativeJob / completeCreativeJob (kmc.creative_claim_job: SKIP LOCKED, dừng khẩn cấp, phụ thuộc). */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { CATEGORY_LABEL, type Category } from "./types";
import type { CreativeSettings } from "./settings";

export interface BacklogProposal { job_type: string; priority: number; reason: string; key: string; params: Record<string, unknown>; required_provider: string; required_skill: string; expected_outputs: { format: string; channel: string }[]; deadline: string | null; estimated_cost_vnd: number | null; estimated_workload: Record<string, number> }
const REAL_ONLY: Category[] = ["factory", "quality", "application"];
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Tính đề xuất (thuần, không ghi DB) — dùng cho xem trước và kiểm thử. */
export function computeBacklog(i: {
  today: Date; horizonDays: number; planItems: { month: string; keyword: string; pillar: string | null; audience: string | null; used_at: string | null }[];
  contentWithoutImage: { id: string; title: string; channel: string }[]; libraryCounts: Partial<Record<Category, number>>; targets: Record<string, number>; aiReady: boolean;
}): BacklogProposal[] {
  const out: BacklogProposal[] = [];
  const end = new Date(i.today.getTime() + i.horizonDays * 86400_000);
  for (const it of i.planItems.filter((x) => !x.used_at).slice(0, 12)) {
    const prio = it.pillar === "f120" ? 2 : it.pillar === "ctrl" ? 4 : 5;   // ưu tiên kinh doanh: F120 trước
    out.push({ job_type: "from_article", priority: prio, key: `plan:${it.month}:${it.keyword}`, reason: `Kế hoạch nội dung ${it.month}: "${it.keyword}" chưa có ảnh minh họa`,
      params: { request: it.keyword, mode: "from_article", pillar: it.pillar, audience: it.audience }, required_provider: "none", required_skill: "creative-canvas-design",
      expected_outputs: [{ format: "1080x1350", channel: "facebook" }, { format: "1200x628", channel: "website" }], deadline: ymd(end), estimated_cost_vnd: 0, estimated_workload: { ai_calls: 0, renders: 2 } });
  }
  for (const ci of i.contentWithoutImage.slice(0, 10)) {
    out.push({ job_type: "from_article", priority: 3, key: `content:${ci.id}`, reason: `Bài "${ci.title}" (${ci.channel}) chưa có ảnh đã duyệt`, params: { request: ci.title, mode: "from_article", content_item_id: ci.id },
      required_provider: "none", required_skill: "creative-canvas-design", expected_outputs: [{ format: ci.channel === "website" ? "1200x628" : "1080x1350", channel: ci.channel }], deadline: ymd(end), estimated_cost_vnd: 0, estimated_workload: { ai_calls: 0, renders: 1 } });
  }
  for (const [cat, target] of Object.entries(i.targets)) {
    const have = i.libraryCounts[cat as Category] ?? 0;
    if (have >= target) continue;
    const gap = target - have;
    const real = REAL_ONLY.includes(cat as Category);
    out.push({ job_type: real ? "backlog_item" : "ad_design", priority: real ? 6 : 7, key: `gap:${cat}`, reason: `Thư viện "${CATEGORY_LABEL[cat as Category] ?? cat}" có ${have}/${target} ảnh đã duyệt (thiếu ${gap})`,
      params: { category: cat, gap, real_photo_required: real, note: real ? "Cần CHỤP ẢNH THẬT (nhà máy/thử nghiệm/công trình) — không dùng AI giả ảnh thật" : "Dựng từ template + ảnh sản phẩm thật; chỉ làm khi có nhu cầu đăng (không sản xuất cho đủ số)" },
      required_provider: real ? "human_photo" : i.aiReady ? "image_ai_optional" : "none", required_skill: real ? "creative-image-processing" : "kavix-product-fidelity",
      expected_outputs: [], deadline: null, estimated_cost_vnd: real ? null : 0, estimated_workload: { items: Math.min(gap, 10) } });
  }
  return out.sort((a, b) => a.priority - b.priority);
}

/** Ghi đề xuất vào hàng đợi (status 'proposed'), bỏ qua đề xuất trùng đang mở. */
export async function proposeBacklog(c: PoolClient, orgId: string, s: CreativeSettings, horizonDays = 30): Promise<{ created: number; skipped: number; proposals: BacklogProposal[] }> {
  const today = new Date();
  const months = [0, 1].map((k) => { const d = new Date(today.getFullYear(), today.getMonth() + k, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; });
  const planItems: { month: string; keyword: string; pillar: string | null; audience: string | null; used_at: string | null }[] = [];
  for (const m of months) {
    const v = (await c.query("select value from kmc.org_settings where key = $1", [`content_plan:${m}`])).rows[0]?.value;
    for (const it of (v?.items ?? []) as { keyword?: string; pillar?: string; audience?: string; used_at?: string }[]) if (it.keyword) planItems.push({ month: m, keyword: it.keyword, pillar: it.pillar ?? null, audience: it.audience ?? null, used_at: it.used_at ?? null });
  }
  const contentWithoutImage = (await c.query(
    `select ci.id, ci.title, ci.channel from kmc.content_items ci where ci.status in ('draft','qa_pass','approved','scheduled') and ci.created_at > now() - interval '30 days'
        and not exists (select 1 from kmc.creative_asset_links l where l.content_item_id = ci.id) order by ci.created_at desc limit 20`)).rows;
  const counts = Object.fromEntries((await c.query("select category, count(*)::int n from kmc.media_assets where kind = 'image' and approved and status <> 'archived' and category is not null group by category")).rows.map((r) => [r.category, r.n]));
  const proposals = computeBacklog({ today, horizonDays, planItems, contentWithoutImage, libraryCounts: counts, targets: s.library_targets, aiReady: false });
  let created = 0, skipped = 0;
  for (const p of proposals) {
    const dup = (await c.query("select 1 from kmc.creative_jobs where params->>'backlog_key' = $1 and status in ('proposed','needs_confirmation','queued','running')", [p.key])).rowCount;
    if (dup) { skipped++; continue; }
    await c.query(
      `insert into kmc.creative_jobs (org_id, job_type, priority, estimated_workload, required_provider, required_skill, expected_outputs, deadline, status, estimated_cost_vnd, params, reason)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'proposed',$9,$10,$11)`,
      [orgId, p.job_type, p.priority, JSON.stringify(p.estimated_workload), p.required_provider, p.required_skill, JSON.stringify(p.expected_outputs), p.deadline, p.estimated_cost_vnd, JSON.stringify({ ...p.params, backlog_key: p.key }), p.reason]);
    created++;
  }
  return { created, skipped, proposals };
}

// ---------------------------------------------------------------- Batch (Mode 08)
export interface BatchItem { request: string; sku?: string | null; format: string; template_id?: string | null; channel?: string | null; mode?: "text_to_image" | "product_studio" | "ad_design" | "infographic" }
export interface BatchPreview { items: (BatchItem & { index: number; ok: boolean; problem: string | null })[]; count: number; estimated_cost_vnd: number | null; ai_calls: number; needs_confirmation: boolean }

/** Xem trước lô: kiểm từng mục, đếm, ước tính chi phí. Thiết kế theo quy tắc = 0 đ; nếu dùng AI mà chưa có giá → chi phí "chưa xác định" (null). */
export function previewBatch(items: BatchItem[], o: { maxItems: number; designerCostVnd: number | null; useAi: boolean }): BatchPreview {
  const rows = items.slice(0, o.maxItems).map((it, index) => {
    const fmt = /^\d{3,4}x\d{3,4}$/.test(it.format);
    const problem = !it.request?.trim() ? "Thiếu yêu cầu" : !fmt ? `Khổ "${it.format}" không hợp lệ (vd 1080x1350)` : null;
    return { ...it, index, ok: !problem, problem };
  });
  const okN = rows.filter((r) => r.ok).length;
  const cost = o.useAi ? (o.designerCostVnd === null ? null : okN * o.designerCostVnd) : 0;
  return { items: rows, count: okN, estimated_cost_vnd: cost, ai_calls: o.useAi ? okN : 0, needs_confirmation: true };
}

/** Xác nhận lô → tạo job từng mục (queued). Có chi phí → bắt buộc người xác nhận (ràng buộc DB). */
export async function confirmBatch(c: PoolClient, orgId: string, actor: string, items: BatchItem[], preview: BatchPreview): Promise<{ batch_id: string; jobs: number }> {
  if (!preview.items.some((x) => x.ok)) throw new AppError("BATCH_EMPTY", "Lô không có mục hợp lệ");
  if (preview.estimated_cost_vnd === null) throw new AppError("BATCH_COST_UNKNOWN", "Chi phí chưa xác định — không chạy lô có gọi AI khi chưa có giá đã xác minh");
  const batchId = (await c.query("select gen_random_uuid() id")).rows[0].id as string;
  let n = 0;
  for (const it of preview.items.filter((x) => x.ok)) {
    const per = preview.count ? (preview.estimated_cost_vnd ?? 0) / preview.count : 0;
    await c.query(
      `insert into kmc.creative_jobs (org_id, job_type, priority, required_provider, required_skill, expected_outputs, status, estimated_cost_vnd, params, batch_id, confirmed_by, reason)
       values ($1,'batch_item',5,$2,'creative-canvas-design',$3,'queued',$4,$5,$6,$7,$8)`,
      [orgId, per > 0 ? "anthropic" : "none", JSON.stringify([{ format: it.format, channel: it.channel ?? null }]), per, JSON.stringify({ ...items[it.index], index: it.index }), batchId, actor, `Lô ${batchId.slice(0, 8)} mục ${it.index + 1}`]);
    n++;
  }
  return { batch_id: batchId, jobs: n };
}

/** Bước 1 của lô trên giao diện: lưu các mục hợp lệ ở trạng thái 'needs_confirmation' (chưa chạy) để người dùng xem lại số lượng + chi phí. */
export async function stageBatch(c: PoolClient, orgId: string, items: BatchItem[], preview: BatchPreview): Promise<string> {
  if (!preview.items.some((x) => x.ok)) throw new AppError("BATCH_EMPTY", "Lô không có mục hợp lệ");
  const batchId = (await c.query("select gen_random_uuid() id")).rows[0].id as string;
  for (const it of preview.items.filter((x) => x.ok)) {
    const per = preview.estimated_cost_vnd === null ? null : preview.count ? preview.estimated_cost_vnd / preview.count : 0;
    await c.query(
      `insert into kmc.creative_jobs (org_id, job_type, priority, required_provider, required_skill, expected_outputs, status, estimated_cost_vnd, params, batch_id, reason)
       values ($1,'batch_item',5,$2,'creative-canvas-design',$3,'needs_confirmation',$4,$5,$6,$7)`,
      [orgId, preview.ai_calls ? "anthropic" : "none", JSON.stringify([{ format: it.format, channel: it.channel ?? null }]), per, JSON.stringify({ ...items[it.index], index: it.index }), batchId, `Lô ${batchId.slice(0, 8)} mục ${it.index + 1}`]);
  }
  return batchId;
}
/** Bước 2: người xác nhận → 'queued'. Chi phí chưa xác định → không cho chạy. */
export async function confirmStagedBatch(c: PoolClient, batchId: string, actor: string): Promise<number> {
  if (actor.startsWith("agent:")) throw new AppError("FORBIDDEN", "AI không tự xác nhận lô");
  const unknown = (await c.query("select count(*)::int n from kmc.creative_jobs where batch_id = $1 and status = 'needs_confirmation' and estimated_cost_vnd is null", [batchId])).rows[0].n;
  if (unknown) throw new AppError("BATCH_COST_UNKNOWN", "Chi phí chưa xác định — không chạy lô có gọi AI khi chưa có giá đã xác minh");
  const r = await c.query("update kmc.creative_jobs set status = 'queued', confirmed_by = $2 where batch_id = $1 and status = 'needs_confirmation'", [batchId, actor]);
  return r.rowCount ?? 0;
}

/** Giao diện cho Resource Manager tương lai: nhận 1 việc (khóa SKIP LOCKED, tôn trọng dừng khẩn cấp + phụ thuộc). */
export async function claimCreativeJob(c: PoolClient, worker: string, types: string[], leaseSeconds = 300) {
  return (await c.query("select * from kmc.creative_claim_job($1, $2, $3)", [worker, leaseSeconds, types])).rows[0] ?? null;
}
export async function completeCreativeJob(c: PoolClient, jobId: string, worker: string, ok: boolean, result: Record<string, unknown>, costVnd = 0, error?: string) {
  const r = await c.query(
    `update kmc.creative_jobs set status = case when $3 then 'succeeded' when attempts >= max_attempts then 'failed' else 'queued' end,
        result = $4, actual_cost_vnd = actual_cost_vnd + $5, error = $6, lease_owner = null, lease_expires_at = null
      where id = $1 and lease_owner = $2 and status = 'running'`, [jobId, worker, ok, JSON.stringify(result), costVnd, error ?? null]);
  if (!r.rowCount) throw new AppError("JOB_LEASE", "Việc không thuộc worker này hoặc đã hết hạn giữ chỗ");
}
