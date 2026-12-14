"use server";
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";
import { createWorkflowRun, WORKFLOWS } from "@/core/workflows";
import { VideoParams } from "@/video/a01";
import { enqueueAnalyze } from "@/video/store";
import { runAction, str } from "./run";

/** Giao A01 làm video (Auto Mode, W30). Kịch bản do A01 viết; video chỉ đăng sau khi CEO duyệt. */
export async function createVideoAction(f: FormData) {
  const u = await requireAction("content.edit");
  return runAction("/content/video", async () => {
    const aspects = f.getAll("aspects").map(String).filter((a) => ["9:16", "16:9", "1:1"].includes(a));
    const params = VideoParams.parse({
      template_id: str(f, "template_id", 20), topic: str(f, "topic", 400), audience: str(f, "audience", 200) || undefined, goal: str(f, "goal", 200) || undefined,
      product_code: str(f, "product_code", 40) || null, aspects: aspects.length ? aspects : undefined, variants: Number(str(f, "variants", 1) || 1),
      channel: str(f, "channel", 20) || "facebook", quality: "standard",
    });
    const run = await db(u, (c) => createWorkflowRun(c, { orgId: u.orgId, workflowId: "W30", params, createdBy: `user:${u.userId}`, ownerUserId: u.userId, title: `Video: ${params.topic.slice(0, 80)}` }));
    return { msg: `Đã giao A01: ${WORKFLOWS.W30.name}`, to: `/tasks/${run.rootId}` };
  }, u);
}

/** Duyệt quyền dùng tư liệu (chỉ CEO/Marketing): owned/licensed + được dùng trong video. */
export async function reviewAssetAction(f: FormData) {
  const u = await requireAction("content.edit");
  return runAction("/content/video", async () => {
    const id = str(f, "id", 40);
    const rights = str(f, "rights", 20);
    if (!["owned", "licensed", "needs_review", "forbidden"].includes(rights)) throw new AppError("RIGHTS", "Quyền không hợp lệ");
    const tags = str(f, "tags", 400).split(/[,\s]+/).filter((t) => /^[a-z0-9-]{2,30}$/.test(t)).slice(0, 15);
    const codes = str(f, "product_codes", 200).split(/[,\s]+/).filter((t) => /^[A-Z0-9-]{3,40}$/.test(t)).slice(0, 10);
    await db(u, async (c) => {
      await c.query(`update kmc.media_assets set rights = $2, approved = $3, rights_note = $4, tags = case when cardinality($5::text[]) > 0 then $5 else tags end,
        product_codes = case when cardinality($6::text[]) > 0 then $6 else product_codes end where id = $1`,
        [id, rights, rights === "owned" || rights === "licensed" ? f.get("approved") === "on" : false, str(f, "note", 300) || null, tags, codes]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'media.review','media_asset',$3,$4)",
        [u.orgId, `user:${u.userId}`, id, JSON.stringify({ rights, tags, codes })]);
    });
    return "Đã cập nhật tư liệu";
  }, u);
}

export async function reanalyzeAssetAction(f: FormData) {
  const u = await requireAction("content.edit");
  return runAction("/content/video", async () => {
    const j = await db(u, (c) => enqueueAnalyze(c, u.orgId, `user:${u.userId}`, str(f, "id", 40), true));
    return j ? "Đã xếp phân tích lại" : "Tư liệu đang được phân tích";
  }, u);
}
