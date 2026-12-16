/* Trình chỉnh sửa Creative Studio: GET = tài liệu lớp + lịch sử phiên bản + kiểm duyệt; POST = lưu bản sửa (thao tác/lệnh tiếng Việt) hoặc khôi phục → luôn là PHIÊN BẢN MỚI. */
import { z } from "zod";
import { apiHandler } from "@/lib/api";
import { requireAction, db, assertSameOrigin } from "@/lib/session";
import { AppError } from "@/lib/util";
import { editDesign, restoreVersion } from "@/creative/store";
import { EditOp } from "@/creative/edit";

export const maxDuration = 60;
const Sel = z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() }).nullable().optional();
const Restore = z.object({ restore: z.number().int().min(1) });
const Edit = z.object({ ops: z.array(EditOp).max(60).optional(), command: z.string().max(600).optional(), selection: Sel, note: z.string().max(120).optional() });

const idOk = (id: string) => { if (!/^[0-9a-f-]{36}$/.test(id)) throw new AppError("BAD_ID", "ID không hợp lệ", 400); };

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(async () => {
    const { id } = await ctx.params; idOk(id);
    const want = Number(new URL(req.url).searchParams.get("v") ?? 0) || null;
    const u = await requireAction("content.read");
    return db(u, async (c) => {
      const d = (await c.query("select id, title, template_id, style_id, sku, channel, width, height, current_version, status, auto_revisions, brief_id from kmc.creative_docs where id = $1", [id])).rows[0];
      if (!d) throw new AppError("NOT_FOUND", "Không tìm thấy thiết kế", 404);
      const v = (await c.query("select version, doc, render_asset_id, sha256, checks, fidelity, note, created_by, created_at from kmc.creative_versions where doc_id = $1 and version = $2", [id, want ?? d.current_version])).rows[0];
      const versions = (await c.query("select version, note, render_asset_id, created_by, created_at from kmc.creative_versions where doc_id = $1 order by version desc limit 100", [id])).rows;
      const reviews = (await c.query(
        `select r.reviewer, r.model, r.round, r.total_score, r.decision, r.scores, r.result, r.hard_fail, r.created_by, r.created_at, v.version
           from kmc.creative_reviews r join kmc.creative_versions v on v.id = r.version_id where r.doc_id = $1 order by r.created_at desc limit 20`, [id])).rows;
      return { doc: d, version: v, versions, reviews };
    });
  })();
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(async () => {
    await assertSameOrigin();
    const { id } = await ctx.params; idOk(id);
    const u = await requireAction("content.edit");
    const raw = await req.json();
    return db(u, async (c) => {
      if (raw && typeof raw === "object" && "restore" in raw) { const r = Restore.parse(raw); const v = await restoreVersion(c, u.orgId, id, r.restore); return { ok: true, version: v.version, asset_id: v.asset_id, checks: v.checks, applied: [`Khôi phục v${r.restore}`], refused: [] }; }
      const b = Edit.parse(raw);
      if (!b.ops?.length && !b.command?.trim()) throw new AppError("BAD_INPUT", "Không có thay đổi", 400);
      const r = await editDesign(c, u.orgId, id, { ops: b.ops, command: b.command, selection: b.selection ?? null, actorNote: b.note ?? (b.command ? "Lệnh" : "Chỉnh tay") });
      if (!r.ok) return { ok: false, reason: r.reason, refused: r.refused ?? [], unknown: r.parsed.unknown };
      return { ok: true, version: r.version, asset_id: r.asset_id, checks: r.checks, applied: r.applied, refused: r.refused, warnings: r.warnings };
    });
  })();
}
