import { NextResponse } from "next/server";
import { bearerOk, defaultOrg } from "@/v3/auth";
import { toolCatalog } from "@/v4/a01_api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Danh mục công cụ của A01 (cho MCP proxy chạy cạnh Claude Code trên VPS). Mã V4_A01_TOKEN; thiếu mã → cửa đóng. */
export async function GET(req: Request) {
  if (!bearerOk(req.headers.get("authorization"), process.env.V4_A01_TOKEN)) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const orgId = await defaultOrg();
  if (!orgId) return NextResponse.json({ error: "UNKNOWN_ORG" }, { status: 404 });
  return NextResponse.json({ tools: toolCatalog(orgId) });
}
