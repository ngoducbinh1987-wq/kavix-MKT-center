import { NextResponse } from "next/server";
import { requireAction, db } from "@/lib/session";
import { toCsv } from "@/core/dealer/import";
import { periodOf, loadAdsReport, reportCsvRows } from "@/v31/ads/report";

/** GET /api/ads/report?ky=7-ngay | ?tu=YYYY-MM-DD&den=YYYY-MM-DD — báo cáo quảng cáo tổng hợp dạng CSV (mở bằng Excel). */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  let u;
  try { u = await requireAction("report.read"); } catch { return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 }); }
  const period = periodOf(q.get("ky") ?? undefined, new Date(), { from: q.get("tu") ?? undefined, to: q.get("den") ?? undefined });
  const rep = await db(u, (c) => loadAdsReport(c, period));
  const { columns, rows } = reportCsvRows(rep);
  return new NextResponse(toCsv(rows, columns), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="kavix-bao-cao-quang-cao-${period.from}_${period.to}.csv"`, "cache-control": "no-store" },
  });
}
