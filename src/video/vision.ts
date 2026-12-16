/* Gắn thẻ cảnh quay bằng AI nhìn ảnh (tùy chọn, TẮT mặc định: org_settings video_studio.vision_tagging).
   Một lần cho mỗi tư liệu (cache theo sha256 + phiên bản bộ phân tích), tối đa 8 ảnh thu nhỏ, đi qua AI Gateway (trần ngân sách A01).
   AI chỉ được chọn thẻ trong danh mục và mô tả cái thấy được; không suy ra thông số/tiêu chuẩn từ hình. */
import { z } from "zod";
import { withOrg } from "@/lib/db";
import { generateStructured, type AgentConfigRow } from "@/core/ai/gateway";
import { SHOT_TAGS } from "./templates";

export const VisionTags = z.object({
  summary: z.string().max(300),
  subject: z.enum(["factory", "product", "test", "project", "people", "event", "brand", "other"]),
  shots: z.array(z.object({ idx: z.number().int(), tags: z.array(z.enum(SHOT_TAGS)).max(6), description: z.string().max(200), has_burned_text: z.boolean().default(false) })),
});

export async function tagWithVision(orgId: string, assetId: string, thumbs: { idx: number; jpeg_b64: string }[]): Promise<{ ok: boolean; reason?: string; cost_vnd?: number }> {
  const ctx = { orgId, actor: "agent:A01", role: "kmc_worker" as const };
  const pre = await withOrg(ctx, async (c) => ({
    on: (await c.query("select value->>'vision_tagging' v from kmc.org_settings where key = 'video_studio'")).rows[0]?.v === "true",
    config: (await c.query("select * from kmc.agent_configs where is_current and agent_id = 'A01'")).rows[0] as AgentConfigRow | undefined,
    asset: (await c.query("select title, source_ref, tags from kmc.media_assets where id = $1", [assetId])).rows[0],
  }));
  if (!pre.on) return { ok: false, reason: "vision_tagging tắt" };
  if (!pre.config || !thumbs.length) return { ok: false, reason: "thiếu cấu hình A01 hoặc ảnh" };
  const g = await generateStructured({
    orgId, taskId: null, maxCostVnd: 800, config: pre.config, tier: "cheap",
    instructions: `Gắn thẻ ${thumbs.length} cảnh quay của tư liệu marketing cáp điện KAVIX (nhà máy BMT). Mỗi ảnh theo thứ tự là cảnh idx ${thumbs.map((t) => t.idx).join(", ")}. Chỉ chọn thẻ trong danh mục, chỉ mô tả cái nhìn thấy; không đoán thông số, tiêu chuẩn, nhãn hiệu không đọc được. has_burned_text = ảnh có chữ/logo in sẵn lớn.`,
    data: { asset_title: pre.asset?.title, source: pre.asset?.source_ref, uploader_tags: pre.asset?.tags },
    images: thumbs.slice(0, 8).map((t) => ({ media_type: "image/jpeg" as const, data: t.jpeg_b64 })),
    schema: VisionTags, toolName: "tag_shots",
  });
  if (g.mode === "unavailable") return { ok: false, reason: g.reason };
  const out = g.output;
  await withOrg(ctx, async (c) => {
    for (const s of out.shots) await c.query(
      `update kmc.media_shots set tags = (select array(select distinct unnest(tags || $3::text[]))), description = $4,
         metrics = metrics || jsonb_build_object('burned_text', $5::boolean), quality = case when $5 then greatest(0, quality - 15) else quality end
        where asset_id = $1 and idx = $2 and analysis_version = (select analysis_version from kmc.media_assets where id = $1)`, [assetId, s.idx, s.tags, s.description, s.has_burned_text]);
    await c.query("update kmc.media_assets set summary = $2, subject = coalesce(subject, $3) where id = $1", [assetId, out.summary, out.subject]);
  });
  return { ok: true, cost_vnd: g.mode === "mock" ? 0 : g.costVnd };
}
