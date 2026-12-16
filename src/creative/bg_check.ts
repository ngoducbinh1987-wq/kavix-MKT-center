/* Kiểm ảnh nền thật trước khi dùng (V4.3 P10, CEO 16/12): ảnh có chữ in sẵn (catalog, tờ rơi, ảnh chụp màn hình, banner cũ)
   KHÔNG được làm nền — chữ của thiết kế sẽ đè lên chữ cũ. A13 (Claude, bậc rẻ) nhìn ảnh thu nhỏ MỘT LẦN cho mỗi tư liệu,
   kết quả lưu ở media_assets.analysis.creative_bg (khóa theo sha256 + phiên bản bộ kiểm). Chưa kiểm/không kiểm được → không dùng làm nền. */
import sharp from "sharp";
import { z } from "zod";
import { withOrg } from "@/lib/db";
import { generateStructured, type AgentConfigRow } from "@/core/ai/gateway";
import type { CreativeSettings } from "./settings";
import { getBytes } from "./storage";

export const BG_CHECK_VERSION = "bg-1";
/** Điều kiện SQL: tư liệu đã qua kiểm nền (đúng phiên bản, đúng tệp) và đạt. */
export const BG_OK_SQL = `(analysis->'creative_bg'->>'ok') = 'true' and analysis->'creative_bg'->>'v' = '${BG_CHECK_VERSION}' and analysis->'creative_bg'->>'sha256' = sha256`;
/** Ứng viên nền: ảnh thật đã duyệt, có quyền dùng, nhóm nhà máy/ứng dụng/nền. */
export const BG_CANDIDATE_SQL = `kind = 'image' and approved and status <> 'archived' and rights in ('owned','licensed')
  and (category in ('factory','application','background') or subject in ('factory','project'))`;

const MAX_PER_RUN = 6;

export const BgVerdict = z.object({
  items: z.array(z.object({
    idx: z.number().int(),
    has_printed_text: z.boolean(),   // chữ/số/logo in sẵn đọc được, chiếm phần đáng kể (catalog, tờ rơi, bảng hiệu lớn, ảnh chụp màn hình)
    is_document: z.boolean(),        // trang giấy/tài liệu/ảnh ghép đồ họa, không phải ảnh chụp cảnh thật
    clean_scene: z.boolean(),        // cảnh thật (nhà máy, công trình, kho) đủ thoáng để đặt chữ + sản phẩm lên
    note: z.string().max(160),
  })).max(MAX_PER_RUN),
});
export type BgItem = z.infer<typeof BgVerdict>["items"][number];

/** Quy tắc đạt (tất định, không để AI tự quyết "ok"). */
export function bgOk(v: Pick<BgItem, "has_printed_text" | "is_document" | "clean_scene">): boolean {
  return !v.has_printed_text && !v.is_document && v.clean_scene;
}

/** Kiểm các ứng viên nền chưa kiểm (tối đa 6 ảnh / 1 lượt Claude). Chỉ chạy khi Studio + AI Designer bật và A13 bật.
    Lỗi/không khả dụng → không ghi gì (ảnh vẫn "chưa kiểm" nên không được dùng làm nền). */
export async function ensureBackgroundsChecked(orgId: string, s: CreativeSettings, o: { taskId?: string | null; f?: typeof fetch } = {}): Promise<{ checked: number; ok: number; cost_vnd: number; reason?: string }> {
  if (!s.enabled || !s.ai_editing) return { checked: 0, ok: 0, cost_vnd: 0, reason: "AI Designer tắt" };
  const ctx = { orgId, actor: "agent:A13", role: "kmc_worker" as const };
  const pre = await withOrg(ctx, async (c) => {
    const ready = Number((await c.query(`select count(*) n from kmc.media_assets where ${BG_CANDIDATE_SQL} and ${BG_OK_SQL}`)).rows[0].n);
    if (ready > 0) return { ready, cfg: null, items: [] as { id: string; jpeg: string }[] };
    const cfg = (await c.query("select * from kmc.agent_configs where agent_id = 'A13' and is_current")).rows[0] as AgentConfigRow | undefined;
    const rows = (await c.query(
      `select id, storage, storage_path, sha256, mime_type from kmc.media_assets
        where ${BG_CANDIDATE_SQL}
          and (analysis->'creative_bg' is null or analysis->'creative_bg'->>'v' <> '${BG_CHECK_VERSION}' or analysis->'creative_bg'->>'sha256' <> sha256)
        order by usage_count, last_used_at nulls first, created_at desc limit ${MAX_PER_RUN}`)).rows;
    const items: { id: string; jpeg: string }[] = [];
    for (const r of rows) {
      try {
        const b = await getBytes(c, r, o.f);
        items.push({ id: r.id, jpeg: (await sharp(b, { limitInputPixels: 40_000_000 }).rotate().resize({ width: 512, height: 512, fit: "inside" }).flatten({ background: "#ffffff" }).jpeg({ quality: 80 }).toBuffer()).toString("base64") });
      } catch { /* tệp không đọc được: bỏ qua, lần sau thử lại */ }
    }
    return { ready, cfg, items };
  });
  if (pre.ready > 0) return { checked: 0, ok: pre.ready, cost_vnd: 0 };
  if (!pre.cfg?.enabled) return { checked: 0, ok: 0, cost_vnd: 0, reason: "A13 chưa bật" };
  if (!pre.items.length) return { checked: 0, ok: 0, cost_vnd: 0, reason: "Không có ảnh nền thật cần kiểm" };
  const g = await generateStructured({
    orgId, taskId: o.taskId ?? null, maxCostVnd: Math.min(600, s.designer_max_cost_vnd), config: pre.cfg, tier: "cheap", maxInputTokens: 12_000, toolName: "creative_bg_check", schema: BgVerdict,
    instructions: `Kiểm ${pre.items.length} ảnh (idx 0..${pre.items.length - 1} theo thứ tự) xem có dùng làm ẢNH NỀN cho thiết kế quảng cáo được không (sẽ phủ tiêu đề + ảnh sản phẩm lên trên).
has_printed_text = ảnh có chữ/số/logo in sẵn đọc được chiếm phần đáng kể (trang catalog, tờ rơi, banner, bảng thông số, ảnh chụp màn hình). Nhãn nhỏ trên máy móc ở xa không tính.
is_document = trang giấy, tài liệu, ảnh ghép đồ họa, không phải ảnh chụp cảnh thật.
clean_scene = ảnh chụp cảnh thật (nhà máy, dây chuyền, kho, công trình) đủ thoáng, không rối, để đặt chữ lên.
Chỉ mô tả cái nhìn thấy, không đoán thông số.`,
    data: { so_anh: pre.items.length },
    images: pre.items.map((it) => ({ media_type: "image/jpeg" as const, data: it.jpeg })),
    mock: () => ({ items: pre.items.map((_, idx) => ({ idx, has_printed_text: false, is_document: false, clean_scene: true, note: "mock" })) }),
  });
  if (g.mode === "unavailable") return { checked: 0, ok: 0, cost_vnd: 0, reason: g.reason };
  let ok = 0;
  await withOrg(ctx, async (c) => {
    for (const v of g.output.items) {
      const it = pre.items[v.idx];
      if (!it) continue;
      const pass = bgOk(v); if (pass) ok++;
      await c.query(
        `update kmc.media_assets set analysis = coalesce(analysis, '{}'::jsonb) || jsonb_build_object('creative_bg', jsonb_build_object(
            'v', $2::text, 'sha256', sha256, 'ok', $3::boolean, 'has_printed_text', $4::boolean, 'is_document', $5::boolean, 'clean_scene', $6::boolean, 'note', $7::text, 'at', now()))
          where id = $1`, [it.id, BG_CHECK_VERSION, pass, v.has_printed_text, v.is_document, v.clean_scene, v.note]);
    }
  });
  return { checked: g.output.items.length, ok, cost_vnd: g.mode === "mock" ? 0 : g.costVnd };
}
