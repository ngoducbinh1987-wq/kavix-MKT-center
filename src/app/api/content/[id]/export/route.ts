import { NextResponse } from "next/server";
import { requireAction, db } from "@/lib/session";
import { latestVersion, renderMarkdownToHtml } from "@/core/content";
import { errorResponse } from "@/lib/api";

/** Manual export pack (fallback when the WordPress API is not available). Marks approval state in the file. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const u = await requireAction("content.read");
    const fmt = new URL(req.url).searchParams.get("format") === "md" ? "md" : "html";
    const { v, approved } = await db(u, async (c) => {
      const v = await latestVersion(c, id);
      const approved = v ? !!(await c.query("select 1 from kmc.approvals where target_id = $1 and artifact_hash = $2 and status = 'approved'", [id, v.hash])).rowCount : false;
      return { v, approved };
    });
    if (!v) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    const state = approved ? `ĐÃ DUYỆT (hash ${v.hash})` : `CHƯA DUYỆT — KHÔNG ĐĂNG (hash ${v.hash})`;
    const slug = (v.meta?.slug as string) || "kavix-bai-viet";
    const body = fmt === "md"
      ? `---\ntitle: "${v.title.replace(/"/g, "'")}"\nmeta_title: "${String(v.meta?.meta_title ?? "").replace(/"/g, "'")}"\nmeta_description: "${String(v.meta?.meta_description ?? "").replace(/"/g, "'")}"\nslug: ${slug}\nstatus: ${state}\n---\n\n${v.body}\n`
      : `<!-- ${state} | phiên bản v${v.version} -->\n<!-- meta_title: ${String(v.meta?.meta_title ?? "").replace(/--/g, "-")} -->\n<!-- meta_description: ${String(v.meta?.meta_description ?? "").replace(/--/g, "-")} -->\n<h1>${v.title.replace(/</g, "&lt;")}</h1>\n${renderMarkdownToHtml(v.body)}\n`;
    return new NextResponse(body, { headers: { "content-type": fmt === "md" ? "text/markdown; charset=utf-8" : "text/html; charset=utf-8", "content-disposition": `attachment; filename="${slug}-v${v.version}.${fmt}"`, "x-content-type-options": "nosniff" } });
  } catch (e) {
    return errorResponse(e);
  }
}
