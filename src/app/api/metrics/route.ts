import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/api";
import { requireAction, db } from "@/lib/session";
import { buildKpiSnapshot } from "@/core/reports";
import { toCsv } from "@/core/dealer/import";

/** GET /api/metrics — KPI snapshot with sources, coverage, last sync. ?format=csv for export. */
export async function GET(req: Request) {
  const fmt = new URL(req.url).searchParams.get("format");
  if (fmt === "csv") {
    try {
      const u = await requireAction("metrics.read");
      const snap = await db(u, (c) => buildKpiSnapshot(c));
      const csv = toCsv(snap.kpis.map((k) => ({ ...k, value: k.value === null ? "N/A" : k.value, data_as_of: snap.data_as_of })), ["key", "label", "value", "unit", "source", "note", "data_as_of"]);
      return new NextResponse(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="kavix-kpi-${snap.data_as_of.slice(0, 10)}.csv"` } });
    } catch {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    }
  }
  return apiHandler(async () => {
    const u = await requireAction("metrics.read");
    return db(u, (c) => buildKpiSnapshot(c));
  })();
}
