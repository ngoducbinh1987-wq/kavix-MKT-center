"use server";
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";
import { createWorkflowRun, WORKFLOWS } from "@/core/workflows";
import { VideoParams } from "@/video/a01";
import { enqueueAnalyze } from "@/video/store";
import { runAction, str } from "./run";
import { signUpload } from "@/video/sign";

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

/** Liên kết tải lên có chữ ký cho ô kéo thả (mỗi tệp một liên kết mới, hết hạn 30 phút). Byte tệp đi thẳng trình duyệt → worker, không qua Vercel. */
export async function videoUploadUrlAction(input: { owned: boolean; tags: string; subject: string }): Promise<{ url?: string; error?: string }> {
  const u = await requireAction("content.edit");
  const token = process.env.VIDEO_WORKER_TOKEN ?? "";
  const worker = await db(u, async (c) => (await c.query("select value->>'worker_public_url' url from kmc.org_settings where key = 'video_studio'")).rows[0]?.url as string | null);
  if (!worker || token.length < 32) return { error: "Video Worker chưa mở HTTPS (worker_public_url) — chưa tải lên được" };
  const tags = String(input.tags ?? "").toLowerCase().split(/[,\s]+/).filter((t) => /^[a-z0-9-]{2,30}$/.test(t)).slice(0, 15);
  const subject = ["factory", "product", "test", "project", "people", "event", "brand", "other"].includes(input.subject) ? input.subject : null;
  const rights = input.owned ? "owned" : "needs_review";
  return { url: worker.replace(/\/$/, "") + signUpload(token, { rights, approved: input.owned, subject, tags, product_codes: [], source: "upload", source_ref: "KMC kéo thả", uploaded_by: u.userId }) };
}
