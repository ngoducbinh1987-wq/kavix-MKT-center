import { NextResponse } from "next/server";
import { requireAction, db } from "@/lib/session";
import { errorResponse, auditDenied } from "@/lib/api";
import { AppError } from "@/lib/util";
import { assertIntel, comparisonRows, comparisonWeeks, toCsv } from "@/pricing/store";

/** GET /api/pricing/f120/export?week=YYYY-MM-DD — xuất CSV bảng so sánh. Chỉ tài khoản 'intel' theo ID; ghi nhật ký. */
export async function GET(req: Request) {
  let u: Awaited<ReturnType<typeof requireAction>>;
  try { u = await requireAction(); } catch (e) { return errorResponse(e); }
  try {
    const w = new URL(req.url).searchParams.get("week");
    if (w && !/^\d{4}-\d{2}-\d{2}$/.test(w)) throw new AppError("BAD_WEEK", "Tuần không hợp lệ", 400);
    const { csv, week } = await db(u, async (c) => {
      await assertIntel(c, { userId: u.userId, orgId: u.orgId, role: u.role });
      const week = w ?? (await comparisonWeeks(c))[0];
      if (!week) throw new AppError("NO_DATA", "Chưa có kết quả so sánh", 404);
      const rows = await comparisonRows(c, week);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'pricing_f120.export','price_comparison',null,$3)",
        [u.orgId, `user:${u.userId}`, JSON.stringify({ week, rows: rows.length })]);
      return { csv: toCsv(rows.map((r) => ({ ...r, kavix_price: r.kavix_price, week }))), week };
    });
    return new NextResponse(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="so-sanh-f120-${week}.csv"`, "cache-control": "private, no-store" } });
  } catch (e) {
    await auditDenied(u, e);
    return errorResponse(e);
  }
}
