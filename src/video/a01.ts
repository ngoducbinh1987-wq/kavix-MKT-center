/* A01 làm video (không thêm agent): Skill "Video" của A01.
   - Auto Mode: W30 — A01 viết kịch bản qua AI Gateway (trần chi phí của bước, model rẻ trước), code kiểm + ghép cảnh quay + xếp render.
   - Creative Mode: Claude Code (gói Max, trên VPS) dùng công cụ video_* qua cổng công cụ A01: tự viết kịch bản/storyboard, cùng bộ kiểm. */
import type { PoolClient } from "pg";
import { z } from "zod";
import type { AgentTool } from "@/core/ai/agent_loop";
import type { Evidence } from "@/v32/tools";
import { out, type Handler } from "@/agents/ctx";
import { TEMPLATES, SHOT_TAGS, type TemplateId } from "./templates";
import { VideoScriptSchema, scriptInstructions, checkScript, completeCta, FIELD_MAX, type VideoScript } from "./planner";
import { createVideo, loadFacts, loadShotPool, videoSettings, type CreateVideoInput } from "./store";
import { addBrief, loadPlan } from "./auto";
import { AspectSchema } from "./storyboard";

const TEMPLATE_IDS = Object.keys(TEMPLATES) as [TemplateId, ...TemplateId[]];
export const VideoParams = z.object({
  template_id: z.enum(TEMPLATE_IDS),
  topic: z.string().min(5).max(400),
  audience: z.string().max(200).optional(),
  goal: z.string().max(200).optional(),
  product_code: z.string().max(40).nullish(),
  aspects: z.array(AspectSchema).max(3).optional(),
  variants: z.number().int().min(1).max(3).default(1),
  channel: z.enum(["facebook", "tiktok", "youtube"]).default("facebook"),
  quality: z.enum(["draft", "standard", "high"]).default("standard"),
});

/** Kho cảnh quay tóm tắt (thẻ → số cảnh) để kịch bản không đòi cảnh chưa có. */
async function shotSummary(c: PoolClient) {
  const pool = await loadShotPool(c);
  const by: Record<string, number> = {};
  for (const s of pool) if (s.approved && ["owned", "licensed"].includes(s.rights)) for (const t of s.tags) by[t] = (by[t] ?? 0) + 1;
  return by;
}

/** Video đã đăng Fanpage gần đây + số liệu xem mới nhất (Graph API, đồng bộ bởi content-perf) để A01 rút kinh nghiệm hook/độ dài. */
export async function recentVideoStats(c: PoolClient) {
  const r = await c.query(
    `select u.title, u.published_at::date d, m.metrics from kmc.content_units u
       left join lateral (select jsonb_object_agg(metric, value) metrics from kmc.content_metrics x
                           where x.unit_id = u.id and x.date = (select max(date) from kmc.content_metrics y where y.unit_id = u.id)) m on true
      where u.channel = 'facebook' and (u.features->>'has_video')::boolean order by u.published_at desc limit 8`);
  return r.rows.map((x) => ({ tieu_de: x.title, ngay: x.d, so_lieu: x.metrics ?? "chưa có" }));
}

/** W30:video — Auto Mode. */
export const a01Video: Handler = async (h) => {
  const p = VideoParams.safeParse(h.task.input_json);
  if (!p.success) return out({ status: "blocked", summary: "Thiếu thông tin video", missing_inputs: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
  const prm = p.data;
  const t = TEMPLATES[prm.template_id];
  const prep = await h.db(async (c) => ({ ...(await loadFacts(c, prm.product_code)), shots: await shotSummary(c), past: await recentVideoStats(c).catch(() => []) }));
  // Kịch bản sai cấu trúc/số liệu → viết lại MỘT lần kèm danh sách lỗi (như W24), rồi mới chặn (video tự động 17/12/2026 bị chặn vì không có vòng sửa).
  let problems: string[] = [];
  let gen: Awaited<ReturnType<typeof h.llm<VideoScript>>> | null = null;
  for (let round = 0; round < 2; round++) {
    gen = await h.llm<VideoScript>({
      instructions: scriptInstructions(t, { template_id: t.id, topic: prm.topic, audience: prm.audience, goal: prm.goal, product_code: prm.product_code }, prep.facts, !!prep.specs),
      data: { approved_facts: prep.facts.map((f) => ({ code: f.code, statement: f.statement })), mes_specs: prep.specs?.rows ?? null, cta_contact: prep.contact, available_shots_by_tag: prep.shots, video_da_dang: prep.past,
        ...(problems.length ? { loi_lan_truoc_phai_sua: problems, chi_dung_role: t.slots.map((x) => x.role) } : {}) },
      schema: VideoScriptSchema, toolName: "video_script",
      quality: (s) => s.beats.length < 3 ? ["kịch bản quá ngắn"] : [],
    });
    if (gen.mode === "unavailable" || gen.mode === "mock") break;   // cache_hit cũng phải qua kiểm (kết quả cũ có thể sai)
    const draft = completeCta(t, gen.output, { contact: prep.contact }).script;
    problems = checkScript(t, draft, prep.facts, { contact: prep.contact, specText: prep.specText }).problems;
    if (!problems.length) break;
  }
  if (!gen || gen.mode === "unavailable") return out({ status: "blocked", summary: `Không viết được kịch bản tự động: ${gen?.mode === "unavailable" ? gen.reason : "không rõ"}. Dùng Creative Mode (Claude Code) hoặc bật model cho A01.`, missing_inputs: gen?.mode === "unavailable" ? [gen.reason] : [] });
  const res = await h.db((c) => createVideo(c, h.orgId, h.actor, {
    template_id: t.id, title: gen.output.title, channel: prm.channel, product_code: prm.product_code ?? null, aspects: prm.aspects, variants: prm.variants,
    mode: "auto", quality: prm.quality, script: gen.output, task_id: h.task.id, campaign_id: h.task.campaign_id,
  }));
  if (res.status !== "queued") return out({ status: "blocked", summary: `Video chưa dựng: ${res.problems.slice(0, 4).join("; ")}`, missing_inputs: res.problems });
  return out({
    status: "succeeded",
    summary: `Video "${gen.output.title}" (${t.name}): ${res.jobs!.length} bản đang render trên worker; QA video ≥ 90 rồi trình CEO duyệt.`,
    artifacts: [{ kind: "content_item", title: gen.output.title, ref: res.item_id! }],
  });
};

const S = (props: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties: props, required, additionalProperties: false });

/** Công cụ video cho A01 qua cổng công cụ (Claude Code / Creative Mode). */
export function videoTools(orgId: string, db: <T>(fn: (c: PoolClient) => Promise<T>) => Promise<T>, ev: Evidence[]): AgentTool[] {
  return [
    { name: "video_template", description: `Danh sách 6 template video KAVIX (cảnh, ô chữ, thời lượng, thẻ cảnh quay cần) + giới hạn ký tự từng ô (${Object.entries(FIELD_MAX).map(([k, v]) => `${k}≤${v}`).join(", ")}) + dữ kiện được phép nêu (claim đã duyệt, bảng MES nếu có mã sản phẩm).`,
      input_schema: S({ template_id: { type: "string", enum: TEMPLATE_IDS }, product_code: { type: "string" } }),
      run: (i) => db(async (c) => {
        const f = await loadFacts(c, (i.product_code as string) ?? null);
        return { templates: i.template_id ? [TEMPLATES[i.template_id as TemplateId]] : Object.values(TEMPLATES), approved_facts: f.facts, mes_specs: f.specs, cta_contact: f.contact };
      }) },
    { name: "video_tu_lieu", description: `Kho cảnh quay thật (đã phân tích, có quyền) trong Thư viện tư liệu: thẻ, chất lượng, số lần đã dùng. Thẻ chuẩn: ${SHOT_TAGS.join(", ")}.`,
      input_schema: S({ the: { type: "string", description: "lọc theo một thẻ" } }),
      run: (i) => db(async (c) => (await loadShotPool(c)).filter((s) => !i.the || s.tags.includes(String(i.the))).slice(0, 80)
        .map(({ shot_id, asset_id, kind, t_start, t_end, tags, quality, used_count, rights, approved }) => ({ shot_id, asset_id, kind, t_start, t_end, tags, quality, used_count, rights, approved }))) },
    { name: "video_tao", description: "Tạo video: truyền 'script' (kịch bản theo template — hệ thống tự ghép cảnh quay thật, A/B, nhiều tỷ lệ) HOẶC 'storyboards' (Creative Mode, storyboard đầy đủ). Code kiểm số liệu (chỉ claim/MES), quyền tư liệu, tối thiểu cảnh quay thật; QA chữ; xếp render trên worker. Video chỉ đăng sau khi CEO duyệt.",
      input_schema: S({ template_id: { type: "string", enum: TEMPLATE_IDS }, title: { type: "string" }, product_code: { type: "string" }, channel: { type: "string", enum: ["facebook", "tiktok", "youtube"] },
        aspects: { type: "array", items: { type: "string", enum: ["16:9", "9:16", "1:1"] } }, variants: { type: "number" }, quality: { type: "string", enum: ["draft", "standard", "high"] },
        script: { type: "object" }, storyboards: { type: "array", items: { type: "object" } } }, ["template_id"]),
      run: async (i) => {
        const script = i.script ? VideoScriptSchema.safeParse(i.script) : null;
        if (script && !script.success) return { loi: "Kịch bản sai cấu trúc", chi_tiet: script.error.issues.slice(0, 5).map((x) => `${x.path.join(".")}: ${x.message}`) };
        const res = await db((c) => createVideo(c, orgId, "agent:A01", { ...(i as Partial<CreateVideoInput>), template_id: i.template_id as TemplateId, mode: i.storyboards ? "creative" : "auto", script: script?.data } as CreateVideoInput));
        ev.push({ tool: "video_tao", status: res.status === "queued" ? "done" : "refused", detail: res.status === "queued" ? `Video ${res.item_id}: ${res.jobs?.length} bản render` : res.problems.slice(0, 3).join("; ") });
        return res;
      } },
    { name: "video_len_lich", description: "Kế hoạch video của CMO: thêm đề bài (template, chủ đề, mã SP, ngày YYYY-MM-DD tùy chọn) để KMC tự làm theo lịch tự động (mỗi ngày lịch 1 video), hoặc xem kế hoạch (bỏ trống template_id). Video vẫn qua QA và CEO duyệt trước khi đăng Fanpage.",
      input_schema: S({ template_id: { type: "string", enum: TEMPLATE_IDS }, topic: { type: "string" }, product_code: { type: "string" }, audience: { type: "string" }, goal: { type: "string" }, date: { type: "string" } }),
      run: (i) => db(async (c) => {
        if (!i.template_id) return { ke_hoach: (await loadPlan(c)).slice(-30), cai_dat: await videoSettings(c) };
        if (!i.topic || String(i.topic).length < 5) return { loi: "Thiếu chủ đề" };
        try {
          const b = await addBrief(c, orgId, "agent:A01", { template_id: i.template_id as TemplateId, topic: String(i.topic), product_code: (i.product_code as string) || null,
            audience: i.audience as string | undefined, goal: i.goal as string | undefined, date: (i.date as string) || null });
          ev.push({ tool: "video_len_lich", status: "done", detail: `${b.template_id}: ${b.topic.slice(0, 80)}` });
          return b;
        } catch (e) { return { loi: (e as Error).message }; }
      }) },
    { name: "video_xem", description: "Trạng thái video: việc render, điểm QA từng bản, lỗi, chi phí, phiếu duyệt.",
      input_schema: S({ item_id: { type: "string" } }),
      run: (i) => db(async (c) => (await c.query(
        `select j.id, j.content_item_id, i.title, i.status item_status, j.aspect, j.variant, j.status, j.qa_score, j.qa->'blockers' blockers, j.error, j.cost_vnd, j.render_ms, j.created_at
           from kmc.video_jobs j join kmc.content_items i on i.id = j.content_item_id where j.kind = 'render' and ($1::uuid is null or j.content_item_id = $1) order by j.created_at desc limit 30`,
        [i.item_id ?? null])).rows) },
  ];
}
