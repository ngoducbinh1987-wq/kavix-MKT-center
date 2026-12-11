import { NextResponse } from "next/server";
import { requireAction } from "@/lib/session";
import { providerHeaders, providerUrl } from "@/core/ai/gateway";

/** GET /api/admin/models — model mà khóa API trên máy chủ thực sự được dùng (xác minh trước khi cấu hình định tuyến model). Chỉ trả tên model, không trả khóa. */
export async function GET() {
  try { await requireAction("integration.manage"); } catch { return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 }); }
  const out: Record<string, unknown> = {};
  for (const p of ["anthropic", "openai"] as const) {
    if (!(p === "anthropic" ? process.env.ANTHROPIC_API_KEY : process.env.OPENAI_API_KEY)) { out[p] = { error: "chưa có khóa" }; continue; }
    try {
      const r = await fetch(providerUrl(p, "/v1/models?limit=100"), { headers: providerHeaders(p), cache: "no-store" });
      const j = (await r.json()) as { data?: { id: string; display_name?: string; created_at?: string }[]; error?: unknown };
      out[p] = r.ok ? (j.data ?? []).map((m) => ({ id: m.id, name: m.display_name ?? null, created: m.created_at ?? null })) : { status: r.status, error: j.error ?? null };
    } catch (e) { out[p] = { error: (e as Error).message.slice(0, 200) }; }
  }
  return NextResponse.json({ checked_at: new Date().toISOString(), ...out }, { headers: { "cache-control": "no-store" } });
}
