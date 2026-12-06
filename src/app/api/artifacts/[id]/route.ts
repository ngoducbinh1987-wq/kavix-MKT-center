import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/api";
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const fmt = new URL(req.url).searchParams.get("format");
  return apiHandler(async () => {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new AppError("BAD_ID", "ID không hợp lệ", 400);
    const u = await requireAction("task.read");
    const a = await db(u, async (c) => (await c.query("select * from kmc.artifacts where id = $1", [id])).rows[0]);
    if (!a) throw new AppError("NOT_FOUND", "Không tìm thấy", 404);
    if (fmt === "csv" && typeof a.body?.csv === "string") {
      if (!["ceo", "admin", "sales", "marketing"].includes(u.role)) throw new AppError("FORBIDDEN", "Không có quyền tải", 403);
      return { __csv: a.body.csv, name: `kavix-${a.kind}-${String(a.created_at.toISOString()).slice(0, 10)}.csv` };
    }
    return a;
  })().then(async (res) => {
    const j = await res.clone().json().catch(() => null);
    if (j && j.__csv) return new NextResponse(j.__csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${j.name}"` } });
    return res;
  });
}
